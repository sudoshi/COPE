// =============================================================================
// COPE API - BullMQ queue factory
// Every queue in the app is created through createQueue() so cross-cutting
// concerns live in one place:
//   * OpenAPI-export stub — no Redis connection during spec generation
//   * Correlation-id propagation — enqueues made while serving an HTTP request
//     automatically stamp the request id onto job data (data.correlationId);
//     both add() and addBulk() are wrapped with identical semantics
//   * DLQ monitoring — monitorQueueDlq() watches a queue for jobs that have
//     exhausted their retry attempts, keeps in-process counters
//     (getDlqStats()), and fires an optional PHI-free webhook alert
//     (OPS_ALERT_WEBHOOK_URL). Payloads carry queue name, job id, and error
//     class ONLY — never job.data.
// =============================================================================

import { Queue, QueueEvents, type QueueOptions } from 'bullmq';
import { getCorrelationId } from '../plugins/request-id.js';

function isOpenApiExport(): boolean {
  return process.env['OPENAPI_EXPORT'] === 'true';
}

// ---------------------------------------------------------------------------
// Correlation-id propagation
// ---------------------------------------------------------------------------

/**
 * Return job data with `correlationId` attached when one is active in the
 * current async context (i.e. the enqueue happened while serving an HTTP
 * request). Additive and non-breaking: an explicit correlationId passed by
 * the caller is never overwritten, and non-object payloads pass through.
 */
export function attachCorrelationId<T>(data: T, correlationId = getCorrelationId()): T {
  if (!correlationId) return data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return data;
  if ('correlationId' in (data as Record<string, unknown>)) return data;
  return { ...(data as Record<string, unknown>), correlationId } as T;
}

function correlationIdOf(data: unknown): string | undefined {
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    const value = (data as Record<string, unknown>)['correlationId'];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Queue factory
// ---------------------------------------------------------------------------

export function createQueue<
  DataTypeOrJob = unknown,
  DefaultResultType = unknown,
  DefaultNameType extends string = string,
>(
  name: string,
  options: QueueOptions,
): Queue<DataTypeOrJob, DefaultResultType, DefaultNameType> {
  if (isOpenApiExport()) {
    return {
      name,
      add: async () => {
        throw new Error(`Queue ${name} is unavailable during OpenAPI export`);
      },
      addBulk: async () => {
        throw new Error(`Queue ${name} is unavailable during OpenAPI export`);
      },
      close: async () => undefined,
    } as unknown as Queue<DataTypeOrJob, DefaultResultType, DefaultNameType>;
  }

  const queue = new Queue<DataTypeOrJob, DefaultResultType, DefaultNameType>(name, options);

  // Wrap add() so every enqueue picks up the active correlation id.
  const originalAdd = queue.add.bind(queue);
  type AddFn = typeof originalAdd;
  queue.add = ((jobName: Parameters<AddFn>[0], data: Parameters<AddFn>[1], opts?: Parameters<AddFn>[2]) =>
    originalAdd(jobName, attachCorrelationId(data), opts)) as AddFn;

  // Wrap addBulk() with the same stamping semantics — bulk enqueues must not
  // silently bypass correlation-id propagation (an explicit correlationId in
  // a job's data still wins, per attachCorrelationId).
  const originalAddBulk = queue.addBulk.bind(queue);
  type AddBulkFn = typeof originalAddBulk;
  queue.addBulk = ((jobs: Parameters<AddBulkFn>[0]) =>
    originalAddBulk(jobs.map((job) => ({ ...job, data: attachCorrelationId(job.data) })))) as AddBulkFn;

  return queue;
}

// ---------------------------------------------------------------------------
// DLQ monitoring (Phase 1.4)
// ---------------------------------------------------------------------------

/** Minimal structural view of a BullMQ job — keeps the logic mock-testable. */
export interface DlqJobInfo {
  id?: string;
  attemptsMade: number;
  opts: { attempts?: number };
  data?: unknown;
}

/** Minimal structural view of a BullMQ queue accepted by monitorQueueDlq(). */
export interface MonitorableQueue {
  name: string;
  opts: QueueOptions;
  getJob(jobId: string): Promise<DlqJobInfo | undefined | null>;
}

export interface DlqDecision {
  deadLettered: boolean;
  correlationId?: string | undefined;
  errorClass: string;
}

const dlqCounts = new Map<string, number>();

/** Dead-lettered job counts per queue since process start. */
export function getDlqStats(): Record<string, number> {
  return Object.fromEntries(dlqCounts);
}

/** Test hook — reset the in-process counters. */
export function resetDlqStats(): void {
  dlqCounts.clear();
}

/**
 * A job is dead-lettered once it has burned through every configured attempt.
 * BullMQ treats a missing/zero `attempts` option as a single attempt.
 */
export function isJobExhausted(attemptsMade: number, configuredAttempts: number | undefined): boolean {
  return attemptsMade >= Math.max(1, configuredAttempts ?? 1);
}

/**
 * Extract a PHI-free error classification. Only a leading `SomethingError` /
 * `SomethingException` token is kept — never the message tail, which may
 * embed identifiers.
 */
export function classifyFailure(failedReason: string | undefined): string {
  const match = /^([A-Za-z_$][A-Za-z0-9_$]*(?:Error|Exception))\b/.exec(failedReason ?? '');
  return match?.[1] ?? 'Error';
}

/**
 * Decide how to treat a failed job. A job we can no longer fetch (e.g.
 * removeOnFail already pruned it) is treated as dead-lettered so ops still
 * hears about it rather than the failure vanishing silently.
 */
export function evaluateFailedJob(
  job: DlqJobInfo | undefined | null,
  failedReason: string,
): DlqDecision {
  const errorClass = classifyFailure(failedReason);
  if (!job) return { deadLettered: true, errorClass };
  return {
    deadLettered: isJobExhausted(job.attemptsMade, job.opts.attempts),
    correlationId: correlationIdOf(job.data),
    errorClass,
  };
}

/** Fire-and-forget ops alert. NEVER include job.data — PHI must not leave. */
function postOpsAlert(payload: Record<string, unknown>): void {
  const url = process.env['OPS_ALERT_WEBHOOK_URL'];
  if (!url) return;
  void fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5_000),
  }).catch((err: unknown) => {
    console.error('[dlq] ops webhook post failed:', err instanceof Error ? err.message : err);
  });
}

/** Handle a QueueEvents 'failed' event. Exported for unit tests. */
export async function handleFailedEvent(
  queue: MonitorableQueue,
  event: { jobId: string; failedReason: string },
): Promise<void> {
  try {
    const job = await queue.getJob(event.jobId);
    const decision = evaluateFailedJob(job, event.failedReason);

    if (!decision.deadLettered) {
      console.warn(
        `[queue] retry pending queue=${queue.name} job=${event.jobId} ` +
          `correlationId=${decision.correlationId ?? '-'}`,
      );
      return;
    }

    dlqCounts.set(queue.name, (dlqCounts.get(queue.name) ?? 0) + 1);
    // PHI safety: log only the classified error class, never the raw
    // failedReason — message tails can embed identifiers (that is exactly why
    // classifyFailure exists; the same rule the webhook payload follows).
    console.error(
      `[dlq] queue=${queue.name} job=${event.jobId} errorClass=${decision.errorClass} ` +
        `correlationId=${decision.correlationId ?? '-'}`,
    );
    postOpsAlert({
      event: 'job_dead_lettered',
      queue: queue.name,
      jobId: event.jobId,
      errorClass: decision.errorClass,
      correlationId: decision.correlationId ?? null,
      occurredAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error(`[dlq] failed-event handling error queue=${queue.name}:`, err);
  }
}

/**
 * Attach DLQ monitoring to a queue. Failed-path only by design: a 'completed'
 * listener would cost an awaited queue.getJob() Redis round-trip per completed
 * job purely for an info log — dead weight at throughput. Returns the
 * QueueEvents instance (close it on shutdown), or null during OpenAPI export
 * where Redis is unavailable.
 */
export function monitorQueueDlq(queue: MonitorableQueue): QueueEvents | null {
  if (isOpenApiExport()) return null;

  const events = new QueueEvents(queue.name, { connection: queue.opts.connection });
  events.on('failed', (event) => void handleFailedEvent(queue, event));
  events.on('error', (err) => {
    console.error(`[dlq] queue-events error queue=${queue.name}:`, err.message);
  });
  return events;
}
