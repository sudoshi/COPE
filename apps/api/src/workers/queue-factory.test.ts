// =============================================================================
// COPE API — Queue factory tests
// Correlation-id propagation onto job data and DLQ decision logic (attempts
// exhausted vs retry pending) with mocks — no live Redis.
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { queueAddMock, queueAddBulkMock } = vi.hoisted(() => ({
  queueAddMock: vi.fn(),
  queueAddBulkMock: vi.fn(),
}));

vi.mock('bullmq', () => {
  class FakeQueue {
    name: string;
    opts: unknown;
    add = queueAddMock;
    addBulk = queueAddBulkMock;
    getJob = vi.fn();
    close = vi.fn();
    constructor(name: string, opts: unknown) {
      this.name = name;
      this.opts = opts;
    }
  }
  class FakeQueueEvents {
    name: string;
    handlers = new Map<string, (arg: unknown) => void>();
    close = vi.fn();
    constructor(name: string) {
      this.name = name;
    }
    on(event: string, handler: (arg: unknown) => void): this {
      this.handlers.set(event, handler);
      return this;
    }
  }
  return { Queue: FakeQueue, QueueEvents: FakeQueueEvents };
});

import {
  createQueue,
  attachCorrelationId,
  isJobExhausted,
  classifyFailure,
  evaluateFailedJob,
  handleFailedEvent,
  getDlqStats,
  resetDlqStats,
  monitorQueueDlq,
  type MonitorableQueue,
  type DlqJobInfo,
} from './queue-factory.js';
import { correlationStorage } from '../plugins/request-id.js';
import type { QueueOptions } from 'bullmq';

const CONNECTION = { connection: { host: 'localhost', port: 6379 } } as unknown as QueueOptions;

function fakeQueue(job: DlqJobInfo | undefined): MonitorableQueue {
  return {
    name: 'cope-test',
    opts: CONNECTION,
    getJob: vi.fn(() => Promise.resolve(job)),
  };
}

beforeEach(() => {
  resetDlqStats();
  queueAddMock.mockClear();
  queueAddMock.mockResolvedValue({ id: 'job-1' });
  queueAddBulkMock.mockClear();
  queueAddBulkMock.mockResolvedValue([{ id: 'job-1' }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Correlation-id propagation
// ---------------------------------------------------------------------------

describe('attachCorrelationId', () => {
  it('attaches the active correlation id to object payloads', () => {
    expect(attachCorrelationId({ patientId: 'p1' }, 'req-42')).toEqual({
      patientId: 'p1',
      correlationId: 'req-42',
    });
  });

  it('never overwrites an explicit correlationId', () => {
    expect(attachCorrelationId({ correlationId: 'explicit' }, 'req-42')).toEqual({
      correlationId: 'explicit',
    });
  });

  it('passes data through untouched when no correlation id is active', () => {
    const data = { patientId: 'p1' };
    expect(attachCorrelationId(data, undefined)).toBe(data);
  });

  it('leaves non-object payloads alone', () => {
    expect(attachCorrelationId('scalar', 'req-42')).toBe('scalar');
    expect(attachCorrelationId(null, 'req-42')).toBeNull();
    expect(attachCorrelationId([1, 2], 'req-42')).toEqual([1, 2]);
  });
});

describe('createQueue', () => {
  it('stamps enqueues made inside a request context with the request id', async () => {
    const queue = createQueue<{ patientId: string }>('cope-test', CONNECTION);
    await correlationStorage.run('req-77', () => queue.add('evaluate', { patientId: 'p1' }));

    expect(queueAddMock).toHaveBeenCalledWith(
      'evaluate',
      { patientId: 'p1', correlationId: 'req-77' },
      undefined,
    );
  });

  it('enqueues unchanged data outside any request context', async () => {
    const queue = createQueue<{ patientId: string }>('cope-test', CONNECTION);
    await queue.add('evaluate', { patientId: 'p1' }, { jobId: 'j1' });

    expect(queueAddMock).toHaveBeenCalledWith('evaluate', { patientId: 'p1' }, { jobId: 'j1' });
  });

  it('stamps addBulk() jobs with the request id (parity with add())', async () => {
    // addBulk() used to bypass the add() wrapper silently — bulk-enqueued jobs
    // lost their correlation id. Explicit ids in job data still win.
    const queue = createQueue('cope-test', CONNECTION);
    await correlationStorage.run('req-88', () =>
      queue.addBulk([
        { name: 'evaluate', data: { patientId: 'p1' } },
        { name: 'evaluate', data: { patientId: 'p2', correlationId: 'explicit' } },
        { name: 'evaluate', data: { patientId: 'p3' }, opts: { jobId: 'j3' } },
      ]),
    );

    expect(queueAddBulkMock).toHaveBeenCalledWith([
      { name: 'evaluate', data: { patientId: 'p1', correlationId: 'req-88' } },
      { name: 'evaluate', data: { patientId: 'p2', correlationId: 'explicit' } },
      { name: 'evaluate', data: { patientId: 'p3', correlationId: 'req-88' }, opts: { jobId: 'j3' } },
    ]);
  });

  it('addBulk() passes job data through untouched outside any request context', async () => {
    const queue = createQueue('cope-test', CONNECTION);
    await queue.addBulk([{ name: 'evaluate', data: { patientId: 'p1' } }]);

    expect(queueAddBulkMock).toHaveBeenCalledWith([
      { name: 'evaluate', data: { patientId: 'p1' } },
    ]);
  });

  it('returns a throwing stub during OpenAPI export (add and addBulk)', async () => {
    vi.stubEnv('OPENAPI_EXPORT', 'true');
    const queue = createQueue('cope-test', CONNECTION);
    await expect(queue.add('x' as never, {} as never)).rejects.toThrow(
      'unavailable during OpenAPI export',
    );
    await expect(queue.addBulk([])).rejects.toThrow('unavailable during OpenAPI export');
  });
});

// ---------------------------------------------------------------------------
// DLQ decision logic
// ---------------------------------------------------------------------------

describe('isJobExhausted', () => {
  it('is exhausted when attemptsMade reaches the configured attempts', () => {
    expect(isJobExhausted(3, 3)).toBe(true);
    expect(isJobExhausted(4, 3)).toBe(true);
  });

  it('is retry-pending while attempts remain', () => {
    expect(isJobExhausted(1, 3)).toBe(false);
    expect(isJobExhausted(2, 3)).toBe(false);
  });

  it('treats missing attempts config as a single attempt', () => {
    expect(isJobExhausted(1, undefined)).toBe(true);
    expect(isJobExhausted(0, undefined)).toBe(false);
    expect(isJobExhausted(1, 0)).toBe(true);
  });
});

describe('classifyFailure', () => {
  it('keeps only a leading error-class token', () => {
    expect(classifyFailure('TypeError: x is not a function')).toBe('TypeError');
    expect(classifyFailure('ValidationException at row 3')).toBe('ValidationException');
  });

  it('falls back to Error for free-text reasons (no PHI leakage)', () => {
    expect(classifyFailure('patient 123 not found')).toBe('Error');
    expect(classifyFailure(undefined)).toBe('Error');
  });
});

describe('evaluateFailedJob', () => {
  it('dead-letters a job that exhausted its attempts and surfaces its correlation id', () => {
    const decision = evaluateFailedJob(
      { attemptsMade: 3, opts: { attempts: 3 }, data: { correlationId: 'req-9' } },
      'TypeError: boom',
    );
    expect(decision).toEqual({ deadLettered: true, correlationId: 'req-9', errorClass: 'TypeError' });
  });

  it('does not dead-letter a job with retries remaining', () => {
    const decision = evaluateFailedJob(
      { attemptsMade: 1, opts: { attempts: 3 }, data: {} },
      'boom',
    );
    expect(decision.deadLettered).toBe(false);
  });

  it('treats an unfetchable (pruned) job as dead-lettered', () => {
    expect(evaluateFailedJob(undefined, 'boom').deadLettered).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// DLQ event handling: counters + webhook
// ---------------------------------------------------------------------------

describe('handleFailedEvent', () => {
  it('increments the DLQ counter and logs when attempts are exhausted', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const queue = fakeQueue({ attemptsMade: 3, opts: { attempts: 3 }, data: { correlationId: 'req-5' } });

    await handleFailedEvent(queue, { jobId: 'j1', failedReason: 'boom' });

    expect(getDlqStats()).toEqual({ 'cope-test': 1 });
    expect(errorSpy).toHaveBeenCalledWith(
      '[dlq] queue=cope-test job=j1 errorClass=Error correlationId=req-5',
    );
  });

  it('logs only the classified error class, never the raw failure reason (PHI safety)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const queue = fakeQueue({ attemptsMade: 3, opts: { attempts: 3 }, data: {} });

    await handleFailedEvent(queue, {
      jobId: 'j1',
      failedReason: 'TypeError: patient p-secret (MRN 12345) not found',
    });

    const logged = errorSpy.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(logged).toContain('errorClass=TypeError');
    expect(logged).not.toContain('p-secret');
    expect(logged).not.toContain('12345');
  });

  it('does not count a failure that will still be retried', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const queue = fakeQueue({ attemptsMade: 1, opts: { attempts: 3 } });

    await handleFailedEvent(queue, { jobId: 'j1', failedReason: 'boom' });

    expect(getDlqStats()).toEqual({});
  });

  it('POSTs a PHI-free alert when OPS_ALERT_WEBHOOK_URL is set', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('OPS_ALERT_WEBHOOK_URL', 'https://ops.example.com/hook');
    const fetchMock = vi.fn(() => Promise.resolve(new Response('ok')));
    vi.stubGlobal('fetch', fetchMock);

    const queue = fakeQueue({
      attemptsMade: 1,
      opts: {},
      data: { correlationId: 'req-5', patientId: 'p-secret', notes: 'phi' },
    });
    await handleFailedEvent(queue, { jobId: 'j1', failedReason: 'TypeError: boom' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://ops.example.com/hook');
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(payload).toEqual({
      event: 'job_dead_lettered',
      queue: 'cope-test',
      jobId: 'j1',
      errorClass: 'TypeError',
      correlationId: 'req-5',
      occurredAt: expect.any(String) as unknown,
    });
    // PHI must never leave: no job data fields beyond the correlation id.
    expect(JSON.stringify(payload)).not.toContain('p-secret');
    expect(JSON.stringify(payload)).not.toContain('phi');
  });

  it('does not POST anywhere when no webhook is configured', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await handleFailedEvent(fakeQueue(undefined), { jobId: 'j1', failedReason: 'boom' });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getDlqStats()).toEqual({ 'cope-test': 1 }); // pruned job still counted
  });
});

describe('monitorQueueDlq', () => {
  it('subscribes to failed/error queue events ONLY (no completed listener)', () => {
    // The old 'completed' listener cost an awaited queue.getJob() Redis
    // round-trip per completed job purely for an info log — DLQ monitoring is
    // failed-path only.
    const events = monitorQueueDlq(fakeQueue(undefined));
    expect(events).not.toBeNull();
    const handlers = (events as unknown as { handlers: Map<string, unknown> }).handlers;
    expect([...handlers.keys()].sort()).toEqual(['error', 'failed']);
  });

  it('is a no-op during OpenAPI export', () => {
    vi.stubEnv('OPENAPI_EXPORT', 'true');
    expect(monitorQueueDlq(fakeQueue(undefined))).toBeNull();
  });
});
