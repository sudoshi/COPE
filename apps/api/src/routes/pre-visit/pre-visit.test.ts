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
      }],
    });

    const shared = await app.inject({ method: 'GET', url: `/api/v1/pre-visit/patient/${PATIENT_ID}` });
    expect(shared.statusCode).toBe(200);
    expect(shared.json().data.items).toHaveLength(1);
    expect(shared.json().data.items[0].text).toBe('Included topic');
    expect(auditAccessSpy).toHaveBeenCalledWith(PATIENT_ID, 'pre_visit_agenda', AGENDA_ID);

    // "Shared with my care team": membership is enforced in the query itself
    const read = db.calls.find((c) => /FROM pre_visit_agendas/.test(c.text))!;
    expect(read.text).toContain('FROM care_team_members ctm');
    expect(read.text).toContain('ctm.unassigned_at IS NULL');
    expect(read.values).toContain(CLINICIAN_ID);
  });
});
