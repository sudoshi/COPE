import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const mockSql = vi.fn();

vi.mock('@cope/db', () => ({
  sql: (...args: unknown[]) => mockSql(...args),
}));

vi.mock('../../middleware/audit.js', () => ({
  auditLog: vi.fn().mockResolvedValue(undefined),
}));

const publisher = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('../../plugins/websocket.js', () => ({
  getPublisher: () => publisher.current,
}));

const { default: clinicianRoutes, computeReliableChange } = await import('./index.js');

const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const PATIENT_NOT_ON_TRACK = '33333333-3333-4333-8333-333333333333';
const PATIENT_IMPROVED = '44444444-4444-4444-8444-444444444444';

const ORG_ID = '00000000-0000-0000-0000-000000000001';

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(errorHandlerPlugin);
  const attach = async (request: { user?: unknown }) => {
    request.user = {
      sub: CLINICIAN_ID,
      role: 'clinician',
      org_id: ORG_ID,
    };
  };
  app.decorate('authenticate', attach);
  app.decorate('requireRole', () => attach);
  app.register(clinicianRoutes, { prefix: '/api/v1/clinicians' });
  return app;
}

describe('Wave 5.3 Reliable Change Index / Not-On-Track', () => {
  beforeEach(() => {
    mockSql.mockReset();
  });

  it('classifies PHQ-9 +5 worsening as not_on_track and prioritizes it over other scales', () => {
    const result = computeReliableChange([
      { scale: 'GAD-7', score: 6, completed_at: '2026-12-24T12:00:00Z' },
      { scale: 'GAD-7', score: 11, completed_at: '2026-12-10T12:00:00Z' },
      { scale: 'PHQ-9', score: 16, completed_at: '2026-12-25T12:00:00Z' },
      { scale: 'PHQ-9', score: 11, completed_at: '2026-12-11T12:00:00Z' },
    ]);
    expect(result).toEqual({
      status: 'not_on_track',
      scale: 'PHQ-9',
      latest_score: 16,
      delta: 5,
      severe: false,
      completed_at: '2026-12-25T12:00:00Z',
    });
  });

  it('classifies GAD-7 drop >= 4 below 5 as remission and ASRM >= 6 as not_on_track', () => {
    const remission = computeReliableChange([
      { scale: 'GAD-7', score: 4, completed_at: '2026-12-25T12:00:00Z' },
      { scale: 'GAD-7', score: 10, completed_at: '2026-12-11T12:00:00Z' },
    ]);
    expect(remission?.status).toBe('remission');
    expect(remission?.delta).toBe(-6);

    const elevated = computeReliableChange([
      { scale: 'ASRM', score: 7, completed_at: '2026-12-25T12:00:00Z' },
    ]);
    expect(elevated?.status).toBe('not_on_track');
  });

  it('never calls a single low score remission: one score has no trend', () => {
    const first = computeReliableChange([
      { scale: 'GAD-7', score: 2, completed_at: '2026-12-25T12:00:00Z' },
    ]);
    expect(first).toMatchObject({ status: 'stable', delta: null, severe: false });
  });

  it('flags an unchanged severe score and never hides it behind a milder scale', () => {
    const result = computeReliableChange([
      { scale: 'GAD-7', score: 3, completed_at: '2026-12-25T12:00:00Z' },
      { scale: 'GAD-7', score: 3, completed_at: '2026-12-11T12:00:00Z' },
      { scale: 'PHQ-9', score: 27, completed_at: '2026-12-25T12:00:00Z' },
      { scale: 'PHQ-9', score: 27, completed_at: '2026-12-11T12:00:00Z' },
    ]);
    expect(result).toMatchObject({ scale: 'PHQ-9', latest_score: 27, status: 'stable', severe: true });
  });

  it('enriches GET /api/v1/clinicians/caseload with reliable_change summaries', async () => {
    mockSql
      .mockResolvedValueOnce([{ role: 'clinician' }])
      .mockResolvedValueOnce([
        { patient_id: PATIENT_NOT_ON_TRACK, first_name: 'Maya', last_name: 'Lin' },
        { patient_id: PATIENT_IMPROVED, first_name: 'Sam', last_name: 'Patel' },
      ])
      .mockResolvedValueOnce([
        {
          patient_id: PATIENT_NOT_ON_TRACK,
          scale: 'PHQ-9',
          score: 18,
          completed_at: '2026-12-25T10:00:00Z',
          rn: 1,
        },
        {
          patient_id: PATIENT_NOT_ON_TRACK,
          scale: 'PHQ-9',
          score: 12,
          completed_at: '2026-12-11T10:00:00Z',
          rn: 2,
        },
        {
          patient_id: PATIENT_IMPROVED,
          scale: 'PHQ-9',
          score: 8,
          completed_at: '2026-12-25T10:00:00Z',
          rn: 1,
        },
        {
          patient_id: PATIENT_IMPROVED,
          scale: 'PHQ-9',
          score: 14,
          completed_at: '2026-12-11T10:00:00Z',
          rn: 2,
        },
      ]);

    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/clinicians/caseload' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toHaveLength(2);
    expect(body.data[0].reliable_change.status).toBe('not_on_track');
    expect(body.data[0].reliable_change.delta).toBe(6);
    expect(body.data[1].reliable_change.status).toBe('improved');
    expect(body.data[1].reliable_change.delta).toBe(-6);
  });
});

// P0-W5-01 (audit H-01): the adherence query named a column that does not
// exist (`log_date`), so every Trends load got a 500 and three panels vanished.
describe('GET /clinicians/population-breakdown', () => {
  interface Fragment { fragment: string; values: unknown[] }
  const isFragment = (v: unknown): v is Fragment =>
    typeof v === 'object' && v !== null && 'fragment' in v;

  /** Flattens a tagged-template call, inlining nested sql`` fragments. */
  const render = (strings: readonly string[], values: unknown[]): Fragment => {
    let text = '';
    const flat: unknown[] = [];
    strings.forEach((part, i) => {
      text += part;
      if (i >= values.length) return;
      const v = values[i];
      if (isFragment(v)) {
        text += v.fragment;
        flat.push(...v.values);
      } else {
        text += '$';
        flat.push(v);
      }
    });
    return { fragment: text.replace(/\s+/g, ' ').trim(), values: flat };
  };

  const run = async (dbRole: string) => {
    const queries: Fragment[] = [];
    mockSql.mockImplementation((strings: readonly string[], ...values: unknown[]) => {
      const q = render(strings, values);
      if (!/^SELECT/i.test(q.fragment)) return q; // nested fragment
      queries.push(q);
      let rows: unknown[] = [];
      if (q.fragment.includes('FROM clinicians')) rows = [{ role: dbRole }];
      else if (q.fragment.includes('medication_adherence_logs')) rows = [{ taken: '84', total: '100' }];
      else if (q.fragment.includes('validated_assessments')) rows = [{ completed: '3', total: '4' }];
      return Object.assign(Promise.resolve(rows), q);
    });
    publisher.current = {
      get: () => Promise.resolve(null),
      setex: () => Promise.resolve('OK'),
    };
    const app = buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/clinicians/population-breakdown?days=30',
    });
    return { res, queries };
  };

  beforeEach(() => {
    mockSql.mockReset();
    publisher.current = null;
  });

  it('reads adherence by entry_date, the column the table actually has', async () => {
    const { res, queries } = await run('psychiatrist');
    expect(res.statusCode).toBe(200);
    expect(res.json().data.adherenceRate).toEqual({ taken: 84, total: 100, pct: 84 });
    expect(res.json().data.assessmentCompletion).toEqual({ completed: 3, total: 4, pct: 75 });

    const adherence = queries.find((q) => q.fragment.includes('medication_adherence_logs'));
    expect(adherence?.fragment).toContain('mal.entry_date >=');
    expect(queries.some((q) => q.fragment.includes('log_date'))).toBe(false);
  });

  it('scopes an admin to their own organisation in every population query', async () => {
    const { res, queries } = await run('admin');
    expect(res.statusCode).toBe(200);
    const population = queries.filter((q) => !q.fragment.includes('FROM clinicians'));
    expect(population).toHaveLength(4);
    for (const q of population) {
      expect(q.fragment).toContain('p.organisation_id = $');
      expect(q.values).toContain(ORG_ID);
      expect(q.fragment).not.toContain('care_team_members'); // admins see the whole org
    }
  });

  it('scopes a non-admin to their care team and organisation', async () => {
    const { queries } = await run('psychiatrist');
    const population = queries.filter((q) => !q.fragment.includes('FROM clinicians'));
    for (const q of population) {
      expect(q.fragment).toContain('care_team_members');
      expect(q.fragment).toContain('p.organisation_id = $');
    }
  });
});
