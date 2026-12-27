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
const decrypt = vi.hoisted(() => vi.fn());
vi.mock('../../services/field-encryption.js', () => ({ decryptField: decrypt }));

import errorHandlerPlugin from '../../plugins/error-handler.js';
import assessmentRoutes from './index.js';

const PATIENT_ID = 'a2f6a2a2-9d2b-4a51-9e6c-0d3a5f1a2b3c';
const ASSESSMENT_ID = 'b3e7b3b3-0e3c-4b62-af7d-1e4b6a2b3c4d';
const ORG_ID = 'ca83992d-523d-4c94-936a-55414be13deb';
const REQUEST_ID = '63861008-9154-4947-ad65-f21d334ac73e';
const REPLACEMENT_ID = '14012d85-ca7d-488d-a9ad-e9939d4e95ca';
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
  const auditAccess = vi.fn();
  const auditMutation = vi.fn();

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);
    app.decorate('authenticate', async (request: FastifyRequest) => {
      request.user = {
        ...currentUser,
        role: currentUser.role as 'patient' | 'clinician',
        org_id: ORG_ID,
        email: 'user@example.com',
      };
      request.auditAccess = auditAccess;
      request.auditMutation = auditMutation;
    });
    await app.register(assessmentRoutes, { prefix: '/assessments' });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    currentUser = { sub: PATIENT_ID, role: 'patient' };
    vi.clearAllMocks();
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

  it.each(['/assessments', '/assessments/PHQ-9/responses'])(
    'fulfils only the matching request the patient saw via %s',
    async (url) => {
      sqlMock.mockResolvedValueOnce([
        { id: ASSESSMENT_ID, completed_at: COMPLETED_AT, request_id: REQUEST_ID },
      ]);
      const result = await app.inject({
        method: 'POST',
        url,
        payload: {
          ...(url.endsWith('responses') ? {} : { scale: 'PHQ-9' }),
          request_id: REQUEST_ID,
          score: 11,
          item_responses: PHQ9_MODERATE_ITEMS,
        },
      });
      expect(result.statusCode).toBe(201);
      expect(result.json().data).toMatchObject({
        scale: 'PHQ-9',
        score: 11,
        score_verified: true,
        request_fulfilled: true,
      });
      expect(result.body).not.toContain(REQUEST_ID);
      expect(sqlMock).toHaveBeenCalledTimes(1);
      const [segments, ...values] = sqlMock.mock.calls[0]!;
      const query = (segments as string[]).join('$').replace(/\s+/g, ' ');
      expect(query).toContain('pending AS MATERIALIZED');
      expect(query).toContain(
        'WHERE patient_id = $ AND organisation_id = $ AND scale = $ AND id = $::uuid',
      );
      expect(query).toContain('INSERT INTO validated_assessments');
      expect(query).toContain('DELETE FROM assessment_requests r USING completed, pending');
      expect(query).toContain(
        'r.id = pending.id AND r.patient_id = completed.patient_id AND r.scale = completed.scale',
      );
      expect(values.slice(0, 4)).toEqual([PATIENT_ID, ORG_ID, 'PHQ-9', REQUEST_ID]);
      expect(auditMutation).toHaveBeenCalledWith(
        'update',
        PATIENT_ID,
        'assessment_request',
        REQUEST_ID,
      );
    },
  );

  it.each(['/assessments', '/assessments/PHQ-9/responses'])(
    'accepts legacy and partial submissions via %s without a request eligible for deletion',
    async (url) => {
      const scale = url.endsWith('responses') ? {} : { scale: 'PHQ-9' };
      for (const body of [
        { score: 11, item_responses: PHQ9_MODERATE_ITEMS },
        { request_id: REQUEST_ID, score: 4, item_responses: { q1: 3, q2: 1 } },
      ]) {
        const result = await app.inject({ method: 'POST', url, payload: { ...scale, ...body } });
        expect(result.statusCode).toBe(201);
        expect(result.json().data.score_verified).toBe(body.score === 11);
        const [, ...values] = sqlMock.mock.calls.at(-1)!;
        expect(values.slice(0, 4)).toEqual([PATIENT_ID, ORG_ID, 'PHQ-9', null]);
        expect(values).not.toContain(REQUEST_ID);
      }
      expect(auditMutation).not.toHaveBeenCalled();
    },
  );

  it('keeps the new request when the old one was already replaced before submission', async () => {
    const requested = new Date().toISOString();
    const pending = (id: string) => [{ scale: 'PHQ-9', request_id: id, requested_at: requested }];
    sqlMock.mockResolvedValueOnce(pending(REQUEST_ID));
    const shown = await app.inject({ method: 'GET', url: '/assessments/pending' });
    const seen = shown.json().data.find((row: { scale: string }) => row.scale === 'PHQ-9');
    expect(seen.request_id).toBe(REQUEST_ID);

    // No matched row in the DELETE. Saving the answers still succeeds.
    sqlMock.mockResolvedValueOnce([{ id: ASSESSMENT_ID, completed_at: COMPLETED_AT, request_id: null }]);
    const result = await app.inject({
      method: 'POST',
      url: '/assessments',
      payload: { scale: 'PHQ-9', request_id: seen.request_id, score: 11, item_responses: PHQ9_MODERATE_ITEMS },
    });
    expect(result.statusCode).toBe(201);
    expect(result.json().data.request_fulfilled).toBe(false);
    expect(sqlMock.mock.calls[1]!.slice(1, 5)).toEqual([PATIENT_ID, ORG_ID, 'PHQ-9', REQUEST_ID]);
    expect(auditMutation).not.toHaveBeenCalled();
    sqlMock.mockResolvedValueOnce(pending(REPLACEMENT_ID));
    const refreshed = await app.inject({ method: 'GET', url: '/assessments/pending' });
    expect(refreshed.json().data).toContainEqual(
      expect.objectContaining({ scale: 'PHQ-9', request_id: REPLACEMENT_ID }),
    );
  });

  it.each(['/assessments', '/assessments/PHQ-9/responses'])(
    'rejects an invalid request UUID before persisting via %s',
    async (url) => {
      const result = await app.inject({
        method: 'POST',
        url,
        payload: {
          ...(url.endsWith('responses') ? {} : { scale: 'PHQ-9' }),
          request_id: 'not-a-uuid',
          score: 11,
          item_responses: PHQ9_MODERATE_ITEMS,
        },
      });
      expect(result.statusCode).toBe(400);
      expect(sqlMock).not.toHaveBeenCalled();
      expect(auditMutation).not.toHaveBeenCalled();
    },
  );

  it('leaves early, unrequested and non-core scales out and surfaces explicit requests once', async () => {
    const requested = new Date().toISOString();
    const today = new Date().toISOString();
    const overdue = new Date(Date.now() - 10 * 86_400_000).toISOString();
    decrypt.mockResolvedValueOnce('A question for your next visit.');
    sqlMock.mockResolvedValueOnce([
      {
        scale: 'PHQ-9',
        completed_at: today,
        request_id: REQUEST_ID,
        requested_at: requested,
        requested_by_display: 'Dr. A',
      },
      { scale: 'GAD-7', completed_at: today },
      {
        scale: 'ASRM',
        completed_at: overdue,
        requested_at: requested,
        requested_by_display: 'Dr. B',
      },
      {
        scale: 'ISI',
        completed_at: null,
        requested_at: requested,
        requested_by_display: 'Dr. A',
        clinician_note_encrypted: 'encrypted',
      },
      { scale: 'WHODAS', completed_at: overdue },
    ]);
    const res = await app.inject({ method: 'GET', url: '/assessments/pending' });
    expect(res.statusCode).toBe(200);
    const due = res.json().data;
    expect(due).toHaveLength(4);
    expect(due).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scale: 'PHQ-9',
          request_id: REQUEST_ID,
          requested_at: requested,
          requested_by_display: 'Dr. A',
          clinician_note: null,
          days_overdue: 0,
        }),
        expect.objectContaining({ scale: 'ASRM', requested_at: requested, days_overdue: 3 }),
        expect.objectContaining({
          scale: 'ISI',
          requested_at: requested,
          clinician_note: 'A question for your next visit.',
        }),
        expect.objectContaining({
          scale: 'C-SSRS',
          request_id: null,
          requested_at: null,
          requested_by_display: null,
          clinician_note: null,
        }),
      ]),
    );
    expect(res.body).not.toContain('encrypted');
    expect(decrypt).toHaveBeenCalledWith(ORG_ID, 'encrypted');
    expect(auditAccess).toHaveBeenCalledWith(PATIENT_ID, 'assessment_request');
    expect(sqlMock).toHaveBeenCalledTimes(1);
    expect(sqlMock.mock.calls[0]![0].join(' ')).toContain('r.id AS request_id');
    expect(sqlMock.mock.calls[0]!.slice(1)).toEqual([
      PATIENT_ID,
      PATIENT_ID,
      ORG_ID,
      PATIENT_ID,
      ORG_ID,
    ]);
  });

  it('keeps the default four scheduled scales without request metadata for a new active patient', async () => {
    sqlMock.mockResolvedValueOnce([{ scale: null }]);
    const res = await app.inject({ method: 'GET', url: '/assessments/pending' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(4);
    for (const item of res.json().data) {
      expect(item).toMatchObject({
        request_id: null,
        requested_at: null,
        requested_by_display: null,
        clinician_note: null,
      });
    }
    expect(decrypt).not.toHaveBeenCalled();
    expect(auditAccess).not.toHaveBeenCalled();
  });

  it('rejects access to an inactive or out-of-organization patient before any fulfillment audit', async () => {
    sqlMock.mockResolvedValue([]);
    expect((await app.inject({ method: 'GET', url: '/assessments/pending' })).statusCode).toBe(403);
    const submission = await app.inject({
      method: 'POST',
      url: '/assessments',
      payload: { scale: 'PHQ-9', score: 11, item_responses: PHQ9_MODERATE_ITEMS },
    });
    expect(submission.statusCode).toBe(403);
    expect(auditMutation).not.toHaveBeenCalled();
    expect(auditAccess).not.toHaveBeenCalled();
  });

  it.each(['/assessments', '/assessments/' + ASSESSMENT_ID + '/fhir'])(
    'limits %s to the active patient in the authenticated organization',
    async (url) => {
      currentUser = { sub: PATIENT_ID, role: 'clinician' };
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
      expect(sqlMock).not.toHaveBeenCalled();

      currentUser = { sub: PATIENT_ID, role: 'patient' };
      sqlMock.mockResolvedValueOnce([]);
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
      const [segments, ...values] = sqlMock.mock.calls[0]!;
      const query = (segments as string[]).join('$').replace(/\s+/g, ' ');
      expect(query).toContain('LEFT JOIN validated_assessments a ON a.patient_id = p.id');
      expect(query).toContain('WHERE p.id = $ AND p.organisation_id = $ AND p.is_active');
      if (url.endsWith('fhir')) {
        expect(query).toContain('a.patient_id = p.id AND a.id = $');
        expect(values).toEqual([ASSESSMENT_ID, PATIENT_ID, ORG_ID]);
      } else {
        expect(values).toEqual([PATIENT_ID, ORG_ID]);
      }
    },
  );

  it('preserves empty history and a missing FHIR record for a patient with access', async () => {
    sqlMock.mockResolvedValue([{ id: null }]);
    const history = await app.inject({ method: 'GET', url: '/assessments' });
    expect(history.statusCode).toBe(200);
    expect(history.json()).toEqual({ success: true, data: [] });
    const missing = await app.inject({ method: 'GET', url: '/assessments/' + ASSESSMENT_ID + '/fhir' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
  });

  it('preserves the history and FHIR response shapes for an authorized patient', async () => {
    const row = {
      id: ASSESSMENT_ID,
      scale: 'PHQ-9',
      score: 11,
      completed_at: COMPLETED_AT,
      loinc_code: '44249-1',
    };
    sqlMock.mockResolvedValueOnce([{ ...row, notes: null }]);
    const history = await app.inject({ method: 'GET', url: '/assessments' });
    expect(history.statusCode).toBe(200);
    expect(history.json().data).toEqual([{ ...row, notes: null }]);
    sqlMock.mockResolvedValueOnce([{ ...row, item_responses: PHQ9_MODERATE_ITEMS }]);
    const fhir = await app.inject({ method: 'GET', url: '/assessments/' + ASSESSMENT_ID + '/fhir' });
    expect(fhir.statusCode).toBe(200);
    expect(fhir.headers['content-type']).toContain('application/fhir+json');
    expect(fhir.json()).toMatchObject({
      id: ASSESSMENT_ID,
      resourceType: 'QuestionnaireResponse',
      questionnaire: 'http://loinc.org/q/44249-1',
    });
  });
});
