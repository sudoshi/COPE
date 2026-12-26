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

vi.mock('../../plugins/websocket.js', () => ({
  getPublisher: () => null,
}));

const { default: clinicianRoutes, computeReliableChange } = await import('./index.js');

const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const PATIENT_NOT_ON_TRACK = '33333333-3333-4333-8333-333333333333';
const PATIENT_IMPROVED = '44444444-4444-4444-8444-444444444444';

function buildApp() {
  const app = Fastify({ logger: false });
  app.register(errorHandlerPlugin);
  const attach = async (request: { user?: unknown }) => {
    request.user = {
      sub: CLINICIAN_ID,
      role: 'clinician',
      org_id: '00000000-0000-0000-0000-000000000001',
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
