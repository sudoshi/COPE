// =============================================================================
// COPE API — Pre-Visit Story & Shared Agenda Route Tests (Wave 3.1)
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const handlers: { match: RegExp; result: (values: unknown[]) => unknown[] }[] = [];
  const calls: { text: string; values: unknown[] }[] = [];

  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        for (const h of handlers) {
          if (h.match.test(text)) return Promise.resolve(h.result(values)).then(resolve, reject);
        }
        return Promise.resolve([]).then(resolve, reject);
      },
    };
  };
  (sqlFake as unknown as { begin: unknown }).begin = (cb: (tx: typeof sqlFake) => Promise<unknown>) =>
    Promise.resolve(cb(sqlFake));

  return { handlers, calls, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
// Import the real timezone helper without starting its unrelated queue worker.
vi.mock('../../workers/rules-engine.js', () => ({ rulesQueue: { add: vi.fn() } }));
const services = vi.hoisted(() => ({
  dispatch: vi.fn(), encrypt: vi.fn(), decrypt: vi.fn(),
}));
vi.mock('../../services/push-delivery.js', () => ({ dispatchPushToPatient: services.dispatch }));
vi.mock('../../services/field-encryption.js', () => ({
  encryptField: services.encrypt,
  decryptField: services.decrypt,
}));

import preVisitRoutes, { buildPreVisitDigest } from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const AGENDA_ID = '77777777-7777-4777-8777-777777777777';

const auditAccessSpy = vi.fn(async () => {});
const auditMutationSpy = vi.fn(async () => {});

async function buildApp(user: JwtPayload): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = user;
    req.auditAccess = auditAccessSpy;
    req.auditMutation = auditMutationSpy;
  });
  app.decorate('requireRole', (roles: JwtPayload['role'][]) => async (req, reply) => {
    await app.authenticate(req, reply);
    if (!roles.includes(req.user.role)) return reply.code(403).send({ success: false });
  });
  await app.register(preVisitRoutes, { prefix: '/api/v1/pre-visit' });
  await app.ready();
  return app;
}

const patientUser: JwtPayload = { sub: PATIENT_ID, role: 'patient', org_id: ORG_ID, email: 'maya@example.com' };
const clinicianUser: JwtPayload = { sub: CLINICIAN_ID, role: 'clinician', org_id: ORG_ID, email: 'dr@example.com' };

describe('preVisitRoutes (Wave 3.1)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
    auditAccessSpy.mockClear();
    auditMutationSpy.mockClear();
  });

  it('builds a calm 14-day digest without fabricating scores from Heavy Days', () => {
    const digest = buildPreVisitDigest([
      { entry_date: '2026-12-26', check_in_mode: 'heavy_day', mood: null, anxiety_score: null, mania_score: null, sleep_total_minutes: null },
      { entry_date: '2026-12-25', check_in_mode: 'quick', mood: 6, anxiety_score: 4, mania_score: null, sleep_total_minutes: 450 },
      { entry_date: '2026-12-24', check_in_mode: 'full', mood: 4, anxiety_score: 8, mania_score: null, sleep_total_minutes: 270 },
    ]);

    expect(digest.days_present).toBe(3);
    expect(digest.heavy_day_count).toBe(1);
    expect(digest.avg_mood).toBe(5);
    expect(digest.mood_min).toBe(4);
    expect(digest.mood_max).toBe(6);
    expect(digest.avg_sleep_hours).toBe(6);
    expect(digest.sleep_drop_nights).toBe(1);
    expect(digest.notable_shifts.join(' ')).toContain('3 of the last 14 days');
  });

  it('returns 14-day summary and starter agenda on GET /current', async () => {
    db.handlers.push({ match: /SELECT timezone FROM patients/, result: () => [{ timezone: 'UTC' }] });
    db.handlers.push({
      match: /FROM daily_entries de/,
      result: () => [
        { entry_date: '2026-12-25', check_in_mode: 'quick', mood: 7, anxiety_score: 3, mania_score: null, sleep_total_minutes: 420 },
      ],
    });
    db.handlers.push({
      match: /FROM medication_adherence_logs/,
      result: () => [{ total: '10', taken: '9' }],
    });

    const app = await buildApp(patientUser);
    const res = await app.inject({ method: 'GET', url: '/api/v1/pre-visit/current' });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.summary.medication_adherence_pct).toBe(90);
    expect(data.agenda.shared_with_care_team).toBe(false);
    expect(data.agenda.acknowledged_at).toBeNull();
    expect(data.agenda.acknowledged_by_display).toBeNull();
    expect(data.agenda.items.length).toBeGreaterThan(0);

    // Verify bounded patient-local window + submitted_at filter
    const entryQuery = db.calls.find((c) => /FROM daily_entries de/.test(c.text));
    expect(entryQuery?.text).toContain('de.submitted_at IS NOT NULL');
    expect(entryQuery?.text).toContain('de.entry_date <= $?');
  });

  it('allows base_revision=0 for first agenda create with advisory lock serialization', async () => {
    db.handlers.push({
      match: /INSERT INTO pre_visit_agendas/,
      result: () => [{
        id: AGENDA_ID,
        window_days: 14,
        agenda_items: [{ id: '1', text: 'First topic', included: true, source: 'patient' }],
        shared_with_care_team: false,
        shared_at: null,
        revision: 1,
        updated_at: '2026-12-26T09:30:00.000Z',
      }],
    });

    const app = await buildApp(patientUser);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/v1/pre-visit/current/agenda',
      payload: {
        items: [{ id: '1', text: 'First topic', included: true, source: 'patient' }],
        base_revision: 0,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.revision).toBe(1);
    expect(db.calls.some((c) => /pg_advisory_xact_lock/.test(c.text))).toBe(true);
  });

  it('saves editable agenda, handles 409 revision conflict, and logs zero-PHI share telemetry', async () => {
    db.handlers.push({
      match: /SELECT id, window_days, agenda_items FROM pre_visit_agendas|SELECT id, window_days, agenda_items, shared_with_care_team/,
      result: () => [{
        id: AGENDA_ID,
        window_days: 14,
        agenda_items: [],
        shared_with_care_team: false,
        shared_at: null,
        revision: 2,
        updated_at: '2026-12-26T09:00:00.000Z',
      }],
    });
    db.handlers.push({
      match: /INSERT INTO pre_visit_agendas/,
      result: () => [{
        id: AGENDA_ID,
        window_days: 14,
        agenda_items: [{ id: '1', text: 'Discuss sleep change', included: true, source: 'patient' }],
        shared_with_care_team: true,
        shared_at: '2026-12-26T09:30:00.000Z',
        revision: 3,
        updated_at: '2026-12-26T09:30:00.000Z',
      }],
    });

    const app = await buildApp(patientUser);

    // Stale revision -> 409
    const conflict = await app.inject({
      method: 'PUT',
      url: '/api/v1/pre-visit/current/agenda',
      payload: {
        items: [{ id: '1', text: 'Discuss sleep change', included: true, source: 'patient' }],
        base_revision: 1,
      },
    });
    expect(conflict.statusCode).toBe(409);

    // Current revision -> 200 + audit + telemetry
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/v1/pre-visit/current/agenda',
      payload: {
        items: [{ id: '1', text: 'Discuss sleep change', included: true, source: 'patient' }],
        shared_with_care_team: true,
        base_revision: 2,
      },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.shared_with_care_team).toBe(true);
    expect(ok.json().data.revision).toBe(3);
    expect(ok.json().data.acknowledged_at).toBeNull();
    expect(ok.json().data.acknowledged_by_display).toBeNull();
    expect(auditMutationSpy).toHaveBeenCalledWith('share', PATIENT_ID, 'pre_visit_agenda', AGENDA_ID);
    expect(db.calls.some((c) => /INSERT INTO stickiness_telemetry_events/.test(c.text))).toBe(true);
  });

  it('clinician can only read included items when explicitly shared and auditAccess fires', async () => {
    const app = await buildApp(clinicianUser);

    // Not shared -> 404
    const notShared = await app.inject({ method: 'GET', url: `/api/v1/pre-visit/patient/${PATIENT_ID}` });
    expect(notShared.statusCode).toBe(404);

    // Shared -> returns ONLY included items
    db.handlers.push({
      match: /FROM pre_visit_agendas/,
      result: () => [{
        id: AGENDA_ID,
        window_days: 14,
        agenda_items: [
          { id: '1', text: 'Included topic', included: true, source: 'patient' },
          { id: '2', text: 'Excluded private topic', included: false, source: 'patient' },
        ],
        shared_with_care_team: true,
        shared_at: '2026-12-26T09:30:00.000Z',
        revision: 3,
        updated_at: '2026-12-26T09:30:00.000Z',
        acknowledged_at: '2026-12-26T10:30:00.000Z',
        acknowledged_by_display: 'Dr. Avery Quinn',
        can_review: true,
      }],
    });

    const shared = await app.inject({ method: 'GET', url: `/api/v1/pre-visit/patient/${PATIENT_ID}` });
    expect(shared.statusCode).toBe(200);
    expect(shared.json().data.items).toHaveLength(1);
    expect(shared.json().data.items[0].text).toBe('Included topic');
    expect(shared.json().data.can_review).toBe(true);
    expect(shared.json().data.acknowledged_at).toBe('2026-12-26T10:30:00.000Z');
    expect(shared.json().data.acknowledged_by_display).toBe('Dr. Avery Quinn');
    expect(auditAccessSpy).toHaveBeenCalledWith(PATIENT_ID, 'pre_visit_agenda', AGENDA_ID);

    // "Shared with my care team": membership is enforced in the query itself
    const read = db.calls.find((c) => /FROM pre_visit_agendas/.test(c.text))!;
    expect(read.text).toContain('FROM care_team_members ctm');
    expect(read.text).toContain('ctm.unassigned_at IS NULL');
    expect(read.text).toContain('witness_care_team_member');
    expect(read.values).toContain(CLINICIAN_ID);
  });
});

describe('explicit agenda reviews and published focus', () => {
  const base = '/api/v1/pre-visit';
  const clinicianPath = `${base}/patient/${PATIENT_ID}`;
  const receipt = {
    acknowledged_at: '2026-12-26T10:00:00.000Z',
    acknowledged_by_display: 'Dr. Avery Quinn',
  };
  const body = {
    text: 'Make time for a walk with a friend.',
    client_mutation_id: '7be58c2a-b941-4998-a94b-cd26c9c53661',
  };
  const focus = {
    id: 'c5b8bca5-1208-48aa-b6a2-313f4ea3faca',
    created_at: '2026-12-26T12:30:00.000Z',
    clinician_display: 'Dr. Avery Quinn',
  };
  const stored = { ...focus, text_encrypted: 'sealed-field' };
  const publication = { success: true, data: { takeaway: { ...focus, text: body.text } } };
  const allow = () => db.handlers.push({
    match: /SELECT 1 WHERE witness_care_team_member/,
    result: () => [{ allowed: true }],
  });

  beforeEach(() => {
    db.calls.length = 0;
    db.handlers.length = 0;
    vi.clearAllMocks();
    services.encrypt.mockResolvedValue('sealed-field');
    services.decrypt.mockResolvedValue(body.text);
    services.dispatch.mockResolvedValue({ delivered: true, hadTokens: true, suppressedReason: null });
  });

  it('never infers a review on a read and restricts the receipt to the currently shared revision', async () => {
    db.handlers.push({ match: /SELECT timezone FROM patients/, result: () => [{ timezone: 'UTC' }] });
    let shared = true;
    db.handlers.push({
      match: /FROM pre_visit_agendas a/,
      result: () => [{
        id: AGENDA_ID, revision: 2, shared_with_care_team: shared, agenda_items: [], ...receipt,
      }],
    });
    const app = await buildApp(patientUser);
    const current = await app.inject({ method: 'GET', url: `${base}/current` });
    expect(current.statusCode).toBe(200);
    expect(current.json().data.agenda).toMatchObject(receipt);
    const query = db.calls.find((q) => q.text.includes('FROM pre_visit_agendas a'))!;
    expect(query.text).toContain('r.revision = a.revision AND a.shared_with_care_team');
    expect(query.values).toEqual([PATIENT_ID, ORG_ID]);

    shared = false;
    const privateAgenda = await app.inject({ method: 'GET', url: `${base}/current` });
    expect(privateAgenda.json().data.agenda).toMatchObject({
      acknowledged_at: null,
      acknowledged_by_display: null,
    });
    expect(db.calls.every(({ text }) => !text.includes('INSERT'))).toBe(true);
    expect(auditMutationSpy).not.toHaveBeenCalled();
  });

  it('returns the first acknowledgement on retries and audits the explicit action once', async () => {
    let created = false;
    db.handlers.push(
      { match: /SELECT id, revision FROM pre_visit_agendas/, result: () => [{ id: AGENDA_ID, revision: 2 }] },
      { match: /INSERT INTO pre_visit_agenda_reviews/, result: () => {
        if (created) return [];
        created = true;
        return [{ agenda_id: AGENDA_ID }];
      } },
      { match: /FROM pre_visit_agenda_reviews r/, result: () => [receipt] },
    );
    const app = await buildApp(clinicianUser);
    for (let i = 0; i < 2; i++) {
      const result = await app.inject({
        method: 'POST', url: `${clinicianPath}/acknowledge`, payload: { revision: 2 },
      });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toEqual({ success: true, data: { id: AGENDA_ID, revision: 2, ...receipt } });
    }
    const check = db.calls[0]!;
    expect(check.text).toContain('shared_with_care_team = TRUE');
    expect(check.text).toContain('witness_care_team_member(patient_id, organisation_id');
    expect(check.text).toContain('FOR UPDATE');
    expect(check.values).toEqual([PATIENT_ID, ORG_ID, CLINICIAN_ID]);
    expect(db.calls[1]!.text).toContain('ON CONFLICT (agenda_id) DO NOTHING');
    expect(auditMutationSpy).toHaveBeenCalledTimes(1);
    expect(auditMutationSpy).toHaveBeenCalledWith('acknowledge', PATIENT_ID, 'pre_visit_agenda', AGENDA_ID);
    expect(auditAccessSpy).toHaveBeenCalledTimes(1);
    expect(services.dispatch).not.toHaveBeenCalled();
  });

  it('rejects stale, malformed, private and inaccessible agenda revisions without creating a receipt', async () => {
    const app = await buildApp(clinicianUser);
    const review = (revision: number) => app.inject({
      method: 'POST', url: `${clinicianPath}/acknowledge`, payload: { revision },
    });
    expect((await review(0)).statusCode).toBe(422);
    expect((await review(1.5)).statusCode).toBe(422);
    expect((await review(1)).statusCode).toBe(404);
    db.handlers.push({
      match: /SELECT id, revision FROM pre_visit_agendas/,
      result: () => [{ id: AGENDA_ID, revision: 3 }],
    });
    expect((await review(1)).statusCode).toBe(409);
    expect(db.calls.every(({ text }) => !text.includes('INSERT'))).toBe(true);
    expect(auditMutationSpy).not.toHaveBeenCalled();
  });

  it('never allows patient publication, clinician self reads or a role-only admin to write', async () => {
    const app = await buildApp(patientUser);
    const post = await app.inject({ method: 'POST', url: `${clinicianPath}/takeaway`, payload: body });
    expect(post.statusCode).toBe(403);
    const review = await app.inject({
      method: 'POST', url: `${clinicianPath}/acknowledge`, payload: { revision: 1 },
    });
    expect(review.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `${clinicianPath}/takeaway` })).statusCode).toBe(403);
    const admin = await buildApp({ ...clinicianUser, role: 'admin' });
    expect((await admin.inject({ method: 'GET', url: `${base}/current/takeaway` })).statusCode).toBe(403);
    const denied = await admin.inject({ method: 'POST', url: `${clinicianPath}/takeaway`, payload: body });
    expect(denied.statusCode).toBe(404);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]!.values).toEqual([PATIENT_ID, ORG_ID, CLINICIAN_ID]);
    expect(services.encrypt).not.toHaveBeenCalled();
    expect(services.dispatch).not.toHaveBeenCalled();
  });

  it('publishes once with encrypted storage, a neutral optional push, and no agenda sharing requirement', async () => {
    allow();
    db.handlers.push(
      { match: /INSERT INTO pre_visit_takeaways/, result: () => [focus] },
      { match: /FROM pre_visit_takeaways t/, result: () => [stored] },
    );
    services.dispatch.mockRejectedValueOnce(new Error('provider unavailable'));
    const app = await buildApp(clinicianUser);
    const publish = (payload: typeof body) => app.inject({
      method: 'POST', url: `${clinicianPath}/takeaway`, payload,
    });
    const result = await publish(body);
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual(publication);
    expect(services.encrypt).toHaveBeenCalledWith(ORG_ID, body.text);
    const insert = db.calls.find((c) => c.text.includes('INSERT INTO pre_visit_takeaways'))!;
    expect(insert.text).toContain('ON CONFLICT (clinician_id, client_mutation_id) DO NOTHING');
    expect(insert.values).toContain('sealed-field');
    expect(insert.values).not.toContain(body.text);
    expect(services.dispatch).toHaveBeenCalledWith(PATIENT_ID, {
      title: 'COPE',
      body: 'You have a new note waiting in COPE.',
      data: { type: 'secure_message', destination: 'care' },
    });
    expect(auditMutationSpy).toHaveBeenCalledWith('create', PATIENT_ID, 'pre_visit_takeaway', focus.id);
    db.handlers.find((h) => h.match.test('INSERT INTO pre_visit_takeaways'))!.result = () => [];
    expect((await publish(body)).json()).toEqual(publication);
    const changed = await publish({ ...body, text: 'Changed focus' });
    expect(changed.statusCode).toBe(409);
    expect(changed.body).not.toContain(body.text);
    expect(auditMutationSpy).toHaveBeenCalledTimes(1);
    expect(services.dispatch).toHaveBeenCalledTimes(1);
    expect(db.calls.every((q) => !/pre_visit_agendas|telemetry/.test(q.text))).toBe(true);
  });

  it('rejects a replay with no matching patient and organization without disclosing another focus', async () => {
    allow();
    const app = await buildApp(clinicianUser);
    const result = await app.inject({ method: 'POST', url: `${clinicianPath}/takeaway`, payload: body });
    expect(result.statusCode).toBe(409);
    const replay = db.calls.at(-1)!;
    expect(replay.values).toEqual([CLINICIAN_ID, body.client_mutation_id, PATIENT_ID, ORG_ID, CLINICIAN_ID]);
    expect(replay.text).toContain('witness_care_team_member');
    expect(services.decrypt).not.toHaveBeenCalled();
    expect(services.dispatch).not.toHaveBeenCalled();
  });

  it('rejects empty, overlong and unkeyed publications before opening the database', async () => {
    const app = await buildApp(clinicianUser);
    for (const payload of [
      { ...body, text: '   ' },
      { ...body, text: 'a'.repeat(281) },
      { ...body, client_mutation_id: 'invalid' },
      { text: body.text },
    ]) {
      const result = await app.inject({ method: 'POST', url: `${clinicianPath}/takeaway`, payload });
      expect(result.statusCode).toBe(422);
    }
    expect(db.calls).toHaveLength(0);
    expect(services.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    { user: patientUser, url: `${base}/current/takeaway` },
    { user: clinicianUser, url: `${clinicianPath}/takeaway` },
  ])('returns only the latest authorized focus for $url and distinguishes no access from no focus', async ({ user, url }) => {
    const app = await buildApp(user);
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    let found = false;
    db.handlers.push({ match: /LEFT JOIN LATERAL/, result: () => [found ? stored : { id: null }] });
    expect((await app.inject({ method: 'GET', url })).json()).toEqual({ success: true, data: { takeaway: null } });
    expect(services.decrypt).not.toHaveBeenCalled();
    found = true;
    const current = await app.inject({ method: 'GET', url });
    expect(current.json()).toEqual(publication);
    expect(auditAccessSpy).toHaveBeenCalledWith(PATIENT_ID, 'pre_visit_takeaway', focus.id);
    expect(services.decrypt).toHaveBeenCalledWith(ORG_ID, stored.text_encrypted);
    const read = db.calls.at(-1)!;
    expect(read.text).toContain('ORDER BY created_at DESC, id DESC LIMIT 1');
    expect(read.text).toContain('witness_care_team_member');
    expect(read.values).toEqual([PATIENT_ID, ORG_ID, user.role === 'patient', user.sub]);
    expect(services.dispatch).not.toHaveBeenCalled();
  });
});
