import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';
import notificationRoutes from './index.js';

const services = vi.hoisted(() => {
  const events: string[] = [];
  const sql = vi.fn();
  const begin = async (run: (tx: typeof sql) => Promise<unknown>) => {
    const value = await run(sql);
    events.push('commit');
    return value;
  };
  return {
    sql: Object.assign(sql, { begin }),
    encrypt: vi.fn(),
    decrypt: vi.fn(),
    dispatch: vi.fn(),
    events,
  };
});
vi.mock('@cope/db', () => ({ sql: services.sql }));
vi.mock('../../services/field-encryption.js', () => ({
  encryptField: services.encrypt,
  decryptField: services.decrypt,
}));
vi.mock('../../services/push-delivery.js', () => ({
  dispatchPushToPatient: services.dispatch,
  classifyPushToken: vi.fn(),
}));

const ORG = '479a28b8-53c5-4221-a60d-05c33a123d69';
const PATIENT = '0f3e1c2d-7835-4403-bec8-cd9026349dc2';
const CLINICIAN = '1288d722-68dd-4bfe-9b1b-da33de91631b';
const REQUEST = '185eaabc-024c-42aa-927f-d6aa83337b9f';
const payload = { patient_id: PATIENT, scale: 'ISI', message: 'Could we review your sleep?' };
const url = '/api/v1/notifications/send-assessment-request';
const access = vi.fn();
const mutation = vi.fn();
const queries: { text: string; values: unknown[] }[] = [];

describe('clinician assessment requests', () => {
  let app: FastifyInstance;
  let user: JwtPayload;
  let current:
    | { id: string; requested_by: string; clinician_note_encrypted: string | null }
    | undefined;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);
    app.decorate(
      'requireRole',
      (roles: JwtPayload['role'][]) => async (r: FastifyRequest, reply) => {
        r.user = user;
        r.auditAccess = access;
        r.auditMutation = mutation;
        if (!roles.includes(user.role)) return reply.status(403).send({ success: false });
      },
    );
    await app.register(notificationRoutes, { prefix: '/api/v1/notifications' });
    await app.ready();
  });

  afterAll(() => app.close());

  beforeEach(() => {
    vi.clearAllMocks();
    services.events.length = 0;
    queries.length = 0;
    user = { sub: CLINICIAN, role: 'clinician', org_id: ORG, email: 'team@example.com' };
    current = undefined;
    services.sql.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('$').replace(/\s+/g, ' ').trim();
      queries.push({ text, values });
      if (text.includes('SELECT 1 WHERE witness_care_team_member')) return [{ ok: true }];
      if (text.includes('FROM assessment_requests')) return current ? [current] : [];
      if (text.includes('INSERT INTO assessment_requests')) {
        services.events.push('persist');
        return [{ id: REQUEST }];
      }
      return [];
    });
    services.encrypt.mockResolvedValue('sealed-field');
    services.decrypt.mockResolvedValue(payload.message);
    services.dispatch.mockImplementation(async () => {
      services.events.push('dispatch');
      return { hadTokens: true, delivered: true, suppressedReason: null };
    });
  });

  it('commits one private request, audits only IDs, and dispatches the existing neutral payload', async () => {
    const res = await app.inject({ method: 'POST', url, payload });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      success: true,
      data: {
        sent: true,
        scale: 'ISI',
        suppressed_reason: null,
        patient_title: expect.any(String),
        clinician_label: expect.any(String),
      },
    });
    expect(services.events).toEqual(['persist', 'commit', 'dispatch']);
    expect(queries[0]!.values).toEqual([PATIENT, ORG, CLINICIAN]);
    expect(queries[1]!.text).toContain('pg_advisory_xact_lock');
    expect(queries[2]!.text).toContain('FOR UPDATE');
    expect(queries[3]!.text).toContain('ON CONFLICT (patient_id, scale) DO UPDATE');
    expect(queries[3]!.text).toContain('id = EXCLUDED.id');
    expect(queries[3]!.text).toContain('WHERE witness_care_team_member');
    expect(queries[3]!.values).toContain('sealed-field');
    expect(JSON.stringify(queries)).not.toContain(payload.message);
    expect(services.encrypt).toHaveBeenCalledWith(ORG, payload.message);
    expect(mutation).toHaveBeenCalledWith('create', PATIENT, 'assessment_request', REQUEST);
    expect(services.dispatch).toHaveBeenCalledWith(PATIENT, {
      title: 'COPE',
      body: 'Open COPE when you have a quiet moment.',
      data: { type: 'assessment_request', screen: '/(tabs)' },
    });
  });

  it.each([
    [false, null, 'no_push_token'],
    [true, 'reminders_paused', 'reminders_paused'],
    [true, 'quiet_hours', 'quiet_hours'],
    [true, null, 'delivery_failed'],
  ] as const)(
    'retains the request when push is suppressed (%s, %s)',
    async (hadTokens, suppressedReason, expected) => {
      services.dispatch.mockResolvedValueOnce({ delivered: false, hadTokens, suppressedReason });
      const res = await app.inject({ method: 'POST', url, payload });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        success: true,
        data: { sent: false, suppressed_reason: expected },
      });
      expect(services.events).toEqual(['persist', 'commit']);
      expect(mutation).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the in-app request even if the provider throws', async () => {
    services.dispatch.mockRejectedValueOnce(new Error('private provider detail'));
    const res = await app.inject({ method: 'POST', url, payload: { ...payload, message: '  ' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ sent: false, suppressed_reason: 'delivery_failed' });
    expect(res.body).not.toContain('private provider detail');
    expect(services.encrypt).not.toHaveBeenCalled();
    expect(queries[3]!.values).toContain(null);
  });

  it('deduplicates a matching pending request without timestamp churn, duplicate mutation audit or push', async () => {
    current = {
      id: REQUEST,
      requested_by: CLINICIAN,
      clinician_note_encrypted: 'earlier-envelope',
    };
    const res = await app.inject({ method: 'POST', url, payload });
    expect(res.json().data).toMatchObject({ sent: false, suppressed_reason: 'already_requested' });
    expect(services.decrypt).toHaveBeenCalledWith(ORG, 'earlier-envelope');
    expect(services.events).toEqual(['commit']);
    expect(mutation).not.toHaveBeenCalled();
    expect(access).toHaveBeenCalledWith(PATIENT, 'assessment_request', REQUEST);
    expect(services.dispatch).not.toHaveBeenCalled();
  });

  it('deduplicates a request without a note and lets an updated note replace it', async () => {
    current = { id: REQUEST, requested_by: CLINICIAN, clinician_note_encrypted: null };
    const retry = await app.inject({
      method: 'POST',
      url,
      payload: { patient_id: PATIENT, scale: 'ISI' },
    });
    expect(retry.json().data.suppressed_reason).toBe('already_requested');
    const update = await app.inject({ method: 'POST', url, payload });
    expect(update.json().data.sent).toBe(true);
    expect(services.dispatch).toHaveBeenCalledTimes(1);
    expect(services.decrypt).not.toHaveBeenCalled();
    expect(services.events).toEqual(['commit', 'persist', 'commit', 'dispatch']);
  });

  it('rejects malformed requests and non-clinicians, then denies a non-team admin before encryption', async () => {
    for (const invalid of [
      { ...payload, message: 'a'.repeat(201) },
      { ...payload, scale: 'unknown' },
    ]) {
      expect((await app.inject({ method: 'POST', url, payload: invalid })).statusCode).toBe(422);
    }
    user.role = 'patient';
    expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
    expect(services.sql).not.toHaveBeenCalled();
    user.role = 'admin';
    services.sql.mockResolvedValueOnce([]);
    expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
    expect(services.encrypt).not.toHaveBeenCalled();
    expect(services.events).toEqual([]);
    expect(services.dispatch).not.toHaveBeenCalled();
  });
});
