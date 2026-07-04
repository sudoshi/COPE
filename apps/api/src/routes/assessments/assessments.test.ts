// =============================================================================
// COPE API — Assessment submission route tests
// Server-side score verification (Phase 0.2 / DG-1): well-formed
// item_responses are recomputed server-side and a divergent client score is
// rejected with 422 SCORE_MISMATCH before anything is persisted. Legacy or
// partial payloads are accepted unverified. These tests go through
// fastify.inject so they also prove the response schema does not strip the
// new severity_band / flags / score_verified fields during serialization.
// =============================================================================

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

const sqlMock = vi.hoisted(() => {
  const fn = vi.fn() as ReturnType<typeof vi.fn> & { json: (v: unknown) => unknown };
  fn.json = (v: unknown) => v;
  return fn;
});
vi.mock('@cope/db', () => ({ sql: sqlMock }));

import assessmentRoutes from './index.js';

const PATIENT_ID = 'a2f6a2a2-9d2b-4a51-9e6c-0d3a5f1a2b3c';
const ASSESSMENT_ID = 'b3e7b3b3-0e3c-4b62-af7d-1e4b6a2b3c4d';
const COMPLETED_AT = '2026-07-03T12:00:00.000Z';

const PHQ9_MODERATE_ITEMS = {
  q1: 3,
  q2: 3,
  q3: 3,
  q4: 1,
  q5: 0,
  q6: 0,
  q7: 0,
  q8: 0,
  q9: 1,
} as const;

describe('POST /assessments — server-side score verification', () => {
  let app: FastifyInstance;
  let currentUser: { sub: string; role: string };

  beforeAll(async () => {
    app = Fastify({ logger: false });
    app.decorate('authenticate', async (request: FastifyRequest) => {
      (request as unknown as { user: typeof currentUser }).user = currentUser;
    });
    await app.register(assessmentRoutes, { prefix: '/assessments' });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    currentUser = { sub: PATIENT_ID, role: 'patient' };
    sqlMock.mockClear();
    sqlMock.mockImplementation(() =>
      Promise.resolve([{ id: ASSESSMENT_ID, completed_at: COMPLETED_AT }]),
    );
  });

  it('accepts a matching client score and returns server-computed band + flags', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/assessments',
      payload: { scale: 'PHQ-9', score: 11, item_responses: PHQ9_MODERATE_ITEMS },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.score).toBe(11);
    expect(body.data.score_verified).toBe(true);
    expect(body.data.severity_band).toBe('moderate');
    expect(body.data.flags).toEqual({ suicidal_ideation_item_positive: true });
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a divergent client score with 422 SCORE_MISMATCH and does not persist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/assessments',
      payload: { scale: 'PHQ-9', score: 5, item_responses: PHQ9_MODERATE_ITEMS },
    });

    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('SCORE_MISMATCH');
    expect(sqlMock).not.toHaveBeenCalled();
  });

  it('accepts non-conformant item_responses unverified (legacy payloads)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/assessments',
      // Only 2 of 9 PHQ-9 items — cannot recompute, must not break old clients.
      payload: { scale: 'PHQ-9', score: 4, item_responses: { q1: 3, q2: 1 } },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.score).toBe(4);
    expect(body.data.score_verified).toBe(false);
    expect(body.data.severity_band).toBeNull();
    expect(body.data.flags).toBeNull();
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });

  it('verifies scores on the /:scale/responses compatibility alias too', async () => {
    const mismatch = await app.inject({
      method: 'POST',
      url: '/assessments/GAD-7/responses',
      payload: { score: 3, item_responses: { q1: 3, q2: 3, q3: 3, q4: 1, q5: 0, q6: 0, q7: 0 } },
    });
    expect(mismatch.statusCode).toBe(422);
    expect(mismatch.json().error.code).toBe('SCORE_MISMATCH');

    const ok = await app.inject({
      method: 'POST',
      url: '/assessments/GAD-7/responses',
      payload: { score: 10, item_responses: { q1: 3, q2: 3, q3: 3, q4: 1, q5: 0, q6: 0, q7: 0 } },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.severity_band).toBe('moderate');
    expect(ok.json().data.score_verified).toBe(true);
  });

  it('still returns 403 for non-patient roles', async () => {
    currentUser = { sub: PATIENT_ID, role: 'clinician' };
    const res = await app.inject({
      method: 'POST',
      url: '/assessments',
      payload: { scale: 'PHQ-9', score: 11, item_responses: PHQ9_MODERATE_ITEMS },
    });
    expect(res.statusCode).toBe(403);
    expect(sqlMock).not.toHaveBeenCalled();
  });
});
