// =============================================================================
// COPE API — Patient self-management, tracking_profile, access-log, export &
// App Store 5.1.1 delete-request route tests (Wave 0.2–0.3)
// Pure-unit: '@cope/db' is mocked — needs NO live Postgres or Redis.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

interface SqlCall {
  text: string;
  values: unknown[];
}

const db = vi.hoisted(() => {
  const handlers: { match: RegExp; result: (values: unknown[]) => unknown[] }[] = [];
  const calls: SqlCall[] = [];

  interface SqlFragment {
    __sqlFragment: true;
    text: string;
    values: unknown[];
    then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => unknown;
  }
  const isFragment = (v: unknown): v is SqlFragment =>
    v !== null && typeof v === 'object' && '__sqlFragment' in v;

  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]): SqlFragment => {
    let text = '';
    const binds: unknown[] = [];
    strings.forEach((part, i) => {
      text += part;
      if (i >= values.length) return;
      const v = values[i];
      if (isFragment(v)) {
        text += v.text;
        binds.push(...v.values);
      } else {
        text += '$?';
        binds.push(v);
      }
    });
    text = text.replace(/\s+/g, ' ').trim();
    return {
      __sqlFragment: true,
      text,
      values: binds,
      then: (resolve, reject) => {
        calls.push({ text, values: binds });
        for (const h of handlers) {
          if (h.match.test(text)) return Promise.resolve(h.result(binds)).then(resolve, reject);
        }
        return Promise.resolve([]).then(resolve, reject);
      },
    };
  };
  (sqlFake as unknown as { begin: unknown }).begin = (
    cb: (tx: typeof sqlFake) => Promise<unknown>,
  ) => Promise.resolve(cb(sqlFake));

  return { handlers, calls, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));

import patientMeRoutes, { resolveTrackingProfile } from './me.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const REQ_ID = '55555555-5555-4555-8555-555555555555';

const auditMutationSpy = vi.fn(async () => {});

async function buildApp(user: JwtPayload): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = user;
    req.auditMutation = auditMutationSpy;
  });
  await app.register(patientMeRoutes, { prefix: '/api/v1/patients/me' });
  await app.ready();
  return app;
}

const patientUser: JwtPayload = {
  sub: PATIENT_ID,
  role: 'patient',
  org_id: ORG_ID,
  email: 'maya@example.com',
};

const clinicianUser: JwtPayload = {
  sub: CLINICIAN_ID,
  role: 'clinician',
  org_id: ORG_ID,
  email: 'dr.alvarez@example.com',
};

function basePatientRow(overrides: Record<string, unknown> = {}) {
  return {
    id: PATIENT_ID,
    first_name: 'Maya',
    last_name: 'Lin',
    preferred_name: 'Maya',
    email: 'maya@example.com',
    date_of_birth: '1992-05-14',
    status: 'active',
    risk_level: 'moderate',
    tracking_streak: 4,
    longest_streak: 10,
    last_checkin_at: '2026-12-25T15:00:00.000Z',
    timezone: 'America/New_York',
    onboarding_complete: true,
    bipolar_pole_care_plan: false,
    bipolar_pole_opt_in: false,
    check_in_mode_default: 'quick',
    am_pm_split_enabled: false,
    reminders_paused_until: null,
    tracking_profile_revision: 1,
    ...overrides,
  };
}

describe('patientMeRoutes (Wave 0.2–0.3)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
    auditMutationSpy.mockClear();
  });

  describe('resolveTrackingProfile defaults & precedence', () => {
    it('defaults missing profile fields safely without inferring diagnosis', () => {
      const profile = resolveTrackingProfile({});
      expect(profile).toEqual({
        bipolar_pole_enabled: false,
        bipolar_pole_source: 'none',
        bipolar_pole_opt_in: false,
        check_in_mode_default: 'quick',
        am_pm_split_enabled: false,
        reminders_paused_until: null,
        revision: 1,
      });
    });

    it('resolves care_plan precedence over patient opt_in', () => {
      const profile = resolveTrackingProfile({
        bipolar_pole_care_plan: true,
        bipolar_pole_opt_in: false,
      });
      expect(profile.bipolar_pole_enabled).toBe(true);
      expect(profile.bipolar_pole_source).toBe('care_plan');
      expect(profile.bipolar_pole_opt_in).toBe(false);
    });
  });

  describe('GET & PATCH /api/v1/patients/me', () => {
    it('returns IANA timezone and canonical tracking_profile on GET', async () => {
      db.handlers.push({
        match: /SELECT id, first_name/,
        result: () => [basePatientRow({ bipolar_pole_care_plan: true, tracking_profile_revision: 3 })],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({ method: 'GET', url: '/api/v1/patients/me' });
      expect(res.statusCode).toBe(200);
      const json = res.json();
      expect(json.data.timezone).toBe('America/New_York');
      expect(json.data.tracking_profile).toEqual({
        bipolar_pole_enabled: true,
        bipolar_pole_source: 'care_plan',
        bipolar_pole_opt_in: false,
        check_in_mode_default: 'quick',
        am_pm_split_enabled: false,
        reminders_paused_until: null,
        revision: 3,
      });
    });

    it('blocks non-patient role with 403', async () => {
      const app = await buildApp(clinicianUser);
      const res = await app.inject({ method: 'GET', url: '/api/v1/patients/me' });
      expect(res.statusCode).toBe(403);
    });

    it('rejects PATCH attempting to overwrite read-only care-plan fields', async () => {
      const app = await buildApp(patientUser);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/patients/me',
        payload: {
          tracking_profile: {
            bipolar_pole_enabled: true,
          },
        },
      });
      expect(res.statusCode).toBe(400);
    });

    it('updates partial preferences, preserves omitted fields, and clears pause on explicit null', async () => {
      const current = basePatientRow({
        bipolar_pole_care_plan: true,
        bipolar_pole_opt_in: false,
        check_in_mode_default: 'full',
        am_pm_split_enabled: true,
        reminders_paused_until: '2026-12-30T12:00:00.000Z',
        tracking_profile_revision: 2,
      });
      db.handlers.push({
        match: /SELECT id, first_name/,
        result: () => [current],
      });
      db.handlers.push({
        match: /UPDATE patients SET preferred_name/,
        result: (vals) => [
          basePatientRow({
            ...current,
            bipolar_pole_opt_in: vals[2],
            check_in_mode_default: vals[3],
            am_pm_split_enabled: vals[4],
            reminders_paused_until: vals[5],
            tracking_profile_revision: vals[6],
          }),
        ],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/patients/me',
        payload: {
          tracking_profile: {
            reminders_paused_until: null,
            base_revision: 2,
          },
        },
      });
      expect(res.statusCode).toBe(200);
      const tp = res.json().data.tracking_profile;
      expect(tp.reminders_paused_until).toBeNull();
      expect(tp.check_in_mode_default).toBe('full');
      expect(tp.am_pm_split_enabled).toBe(true);
      expect(tp.bipolar_pole_enabled).toBe(true);
      expect(tp.bipolar_pole_source).toBe('care_plan');
      expect(tp.revision).toBe(3);
    });

    it('returns 409 + canonical state on base_revision conflict', async () => {
      db.handlers.push({
        match: /SELECT id, first_name/,
        result: () => [basePatientRow({ tracking_profile_revision: 4, check_in_mode_default: 'full' })],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/patients/me',
        payload: {
          tracking_profile: {
            check_in_mode_default: 'quick',
            base_revision: 2,
          },
        },
      });
      expect(res.statusCode).toBe(409);
      const json = res.json();
      expect(json.error.code).toBe('CONFLICT');
      expect(json.error.canonical.tracking_profile.revision).toBe(4);
      expect(json.error.canonical.tracking_profile.check_in_mode_default).toBe('full');
    });
  });

  describe('GET /api/v1/patients/me/access-log', () => {
    it('enforces patient-only auth, paginates, and redacts sensitive internal audit fields', async () => {
      const clinicianApp = await buildApp(clinicianUser);
      const denied = await clinicianApp.inject({ method: 'GET', url: '/api/v1/patients/me/access-log' });
      expect(denied.statusCode).toBe(403);

      db.handlers.push({
        match: /FROM audit_log al/,
        result: () => [
          {
            id: 101,
            actor_type: 'clinician',
            action: 'read',
            resource_type: 'daily_entries',
            occurred_at: '2026-12-25T16:00:00.000Z',
            clinician_first_name: 'Elena',
            clinician_last_name: 'Alvarez',
            clinician_title: 'Dr.',
          },
        ],
      });
      db.handlers.push({
        match: /SELECT COUNT\(\*\) AS count FROM audit_log/,
        result: () => [{ count: '25' }],
      });

      const patientApp = await buildApp(patientUser);
      const res = await patientApp.inject({
        method: 'GET',
        url: '/api/v1/patients/me/access-log?page=1&limit=10',
      });
      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data.total).toBe(25);
      expect(data.has_next).toBe(true);
      expect(data.items).toHaveLength(1);
      expect(data.items[0]).toEqual({
        id: '101',
        actor_role: 'clinician',
        actor_display: 'Dr. Elena Alvarez',
        action: 'read',
        surface: 'Daily check-ins',
        occurred_at: '2026-12-25T16:00:00.000Z',
      });
      // Redaction check: no internal fields leaked
      const serialized = JSON.stringify(data.items[0]);
      expect(serialized).not.toContain('ip_address');
      expect(serialized).not.toContain('user_agent');
      expect(serialized).not.toContain('session_id');
      expect(serialized).not.toContain('actor_id');
      expect(serialized).not.toContain('old_values');
    });
  });

  describe('POST & GET /api/v1/patients/me/export', () => {
    it('creates a redacted patient-owned export bundle and logs audit event', async () => {
      db.handlers.push({
        match: /SELECT id, first_name/,
        result: () => [basePatientRow()],
      });
      db.handlers.push({
        match: /INSERT INTO patient_data_requests/,
        result: () => [{ id: REQ_ID, status: 'completed', requested_at: '2026-12-26T09:00:00.000Z', completed_at: '2026-12-26T09:00:01.000Z' }],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({ method: 'POST', url: '/api/v1/patients/me/export' });
      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data.request.status).toBe('completed');
      expect(data.profile.first_name).toBe('Maya');
      expect(data.profile.tracking_profile.check_in_mode_default).toBe('quick');
      expect(data.profile.password_hash).toBeUndefined();
      expect(auditMutationSpy).toHaveBeenCalledWith('export', PATIENT_ID, 'patient_record', REQ_ID);
    });

    it('lists export history with pagination and blocks non-patients', async () => {
      const clinicianApp = await buildApp(clinicianUser);
      expect((await clinicianApp.inject({ method: 'GET', url: '/api/v1/patients/me/export' })).statusCode).toBe(403);

      db.handlers.push({
        match: /SELECT id, status, requested_at, completed_at FROM patient_data_requests/,
        result: () => [{ id: REQ_ID, status: 'completed', requested_at: '2026-12-26T09:00:00.000Z', completed_at: '2026-12-26T09:00:01.000Z' }],
      });
      db.handlers.push({
        match: /SELECT COUNT\(\*\) AS count FROM patient_data_requests/,
        result: () => [{ count: '1' }],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({ method: 'GET', url: '/api/v1/patients/me/export?page=1&limit=10' });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.items).toHaveLength(1);
      expect(res.json().data.has_next).toBe(false);
    });
  });

  describe('POST & GET /api/v1/patients/me/delete-request (App Store 5.1.1)', () => {
    it('deactivates account, purges refresh & push tokens, records status, and logs audit', async () => {
      db.handlers.push({
        match: /SELECT id, status, requested_at, purged_at FROM patient_data_requests/,
        result: () => [],
      });
      db.handlers.push({
        match: /UPDATE patients SET is_active = FALSE/,
        result: () => [{ id: PATIENT_ID }],
      });
      db.handlers.push({
        match: /INSERT INTO patient_data_requests/,
        result: () => [{
          id: REQ_ID,
          status: 'pending',
          requested_at: '2026-12-26T09:10:00.000Z',
          purged_at: '2026-12-26T09:10:00.000Z',
        }],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/patients/me/delete-request',
        payload: { reason: 'No longer using app' },
      });

      expect(res.statusCode).toBe(202);
      const data = res.json().data;
      expect(data.status).toBe('pending');
      expect(data.tokens_purged).toBe(true);
      expect(data.hipaa_retention_notice).toContain('HIPAA');

      // Verify refresh token revocation and push token purge queries ran
      expect(db.calls.some((c) => /UPDATE refresh_tokens SET revoked_at/.test(c.text))).toBe(true);
      expect(db.calls.some((c) => /DELETE FROM patient_push_tokens/.test(c.text))).toBe(true);
      expect(auditMutationSpy).toHaveBeenCalledWith('delete', PATIENT_ID, 'patient_record', REQ_ID);
    });

    it('is idempotent when a pending delete request already exists', async () => {
      db.handlers.push({
        match: /SELECT id, status, requested_at, purged_at FROM patient_data_requests/,
        result: () => [{
          id: REQ_ID,
          status: 'pending',
          requested_at: '2026-12-26T09:10:00.000Z',
          purged_at: '2026-12-26T09:10:00.000Z',
        }],
      });

      const app = await buildApp(patientUser);
      const res = await app.inject({ method: 'POST', url: '/api/v1/patients/me/delete-request' });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.id).toBe(REQ_ID);
      expect(db.calls.some((c) => /INSERT INTO patient_data_requests/.test(c.text))).toBe(false);
    });

    it('returns status "none" on GET when no deletion request exists and blocks clinicians', async () => {
      const clinicianApp = await buildApp(clinicianUser);
      expect((await clinicianApp.inject({ method: 'GET', url: '/api/v1/patients/me/delete-request' })).statusCode).toBe(403);

      const app = await buildApp(patientUser);
      const res = await app.inject({ method: 'GET', url: '/api/v1/patients/me/delete-request' });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.status).toBe('none');
    });
  });
});
