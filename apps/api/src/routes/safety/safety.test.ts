// =============================================================================
// COPE API — Patient Safety Plan Route Tests (Wave 2 contract closure)
// Verifies:
//   * GET /safety/my-plan exposes professional_contact_name/phone/agency and
//     means_restriction_notes
//   * POST /safety/my-plan/sign matches active plan_id + updated_at atomically
//     and returns 409 + canonical active plan when stale
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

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

import safetyRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const PLAN_ID = '88888888-8888-4888-8888-888888888888';
const OTHER_PLAN_ID = '99999999-9999-4999-8999-999999999999';

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const attachUser = async (req: FastifyRequest) => {
    req.user = {
      sub: PATIENT_ID,
      role: 'patient',
      org_id: ORG_ID,
      email: 'maya@example.com',
    } as JwtPayload;
  };
  app.decorate('authenticate', attachUser);
  app.decorate('requireRole', () => attachUser);
  await app.register(safetyRoutes, { prefix: '/api/v1/safety' });
  await app.ready();
  return app;
}

const activePlanFixture = {
  id: PLAN_ID,
  version: 2,
  warning_signs: ['Sleeping under 5 hours'],
  internal_coping_strategies: ['Box breathing'],
  support_contacts: [{ name: 'Sam', phone: '555-0100' }],
  social_distractions: [],
  professional_contact_name: 'Dr. Elena Alvarez',
  professional_contact_phone: '555-0199',
  professional_contact_agency: 'COPE Outpatient Clinic',
  means_restriction_notes: 'Extra meds kept in lockbox with partner.',
  crisis_line_phone: '988',
  crisis_line_name: '988 Suicide & Crisis Lifeline',
  er_address: null,
  emergency_steps: [],
  reasons_for_living: ['My sister'],
  patient_signature_at: null,
  clinician_signature_at: '2026-12-25T10:00:00.000Z',
  updated_at: '2026-12-26T08:00:00.000Z',
};

describe('safetyRoutes patient plan & revision-checked sign (Wave 2)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
  });

  it('exposes professional_contact_name/phone/agency and means_restriction_notes on GET /my-plan', async () => {
    db.handlers.push({
      match: /FROM crisis_safety_plans csp/,
      result: () => [activePlanFixture],
    });

    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/safety/my-plan' });
    expect(res.statusCode).toBe(200);
    const plan = res.json().data.plan;
    expect(plan.professional_contact_name).toBe('Dr. Elena Alvarez');
    expect(plan.professional_contact_phone).toBe('555-0199');
    expect(plan.professional_contact_agency).toBe('COPE Outpatient Clinic');
    expect(plan.means_restriction_notes).toBe('Extra meds kept in lockbox with partner.');
  });

  it('signs when plan_id + updated_at match and returns 409 + canonical plan when stale', async () => {
    db.handlers.push({
      match: /FROM crisis_safety_plans csp/,
      result: () => [activePlanFixture],
    });
    db.handlers.push({
      match: /UPDATE crisis_safety_plans SET patient_signature_at/,
      result: () => [{ id: PLAN_ID, patient_signature_at: '2026-12-26T09:50:00.000Z', updated_at: '2026-12-26T09:50:00.000Z' }],
    });

    const app = await buildApp();

    // Stale updated_at -> 409 + canonical active plan
    const staleTimestamp = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/my-plan/sign',
      payload: { plan_id: PLAN_ID, updated_at: '2026-12-20T08:00:00.000Z' },
    });
    expect(staleTimestamp.statusCode).toBe(409);
    expect(staleTimestamp.json().error.canonical.plan.id).toBe(PLAN_ID);
    expect(staleTimestamp.json().error.canonical.plan.updated_at).toBe(activePlanFixture.updated_at);

    // Wrong plan_id -> 409
    const wrongPlan = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/my-plan/sign',
      payload: { plan_id: OTHER_PLAN_ID, updated_at: activePlanFixture.updated_at },
    });
    expect(wrongPlan.statusCode).toBe(409);

    // Exact match -> 200
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/my-plan/sign',
      payload: { plan_id: PLAN_ID, updated_at: activePlanFixture.updated_at },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.plan_id).toBe(PLAN_ID);
    expect(ok.json().data.signed_at).toBe('2026-12-26T09:50:00.000Z');
    // The row's trigger bumped updated_at; returning the old value would make
    // the client's next sign fail with a false conflict.
    expect(ok.json().data.updated_at).toBe('2026-12-26T09:50:00.000Z');
  });

  it('refuses a clinician outside the care team and lets a member read the plan', async () => {
    const app = await buildApp();
    const denied = await app.inject({ method: 'GET', url: `/api/v1/safety/plans/${PATIENT_ID}` });
    expect(denied.statusCode).toBe(403);
    expect(db.calls.some((c) => /FROM crisis_safety_plans/.test(c.text))).toBe(false);

    db.handlers.push(
      { match: /FROM care_team_members ctm/, result: () => [{ id: 'member' }] },
      { match: /FROM crisis_safety_plans csp/, result: () => [activePlanFixture] },
    );
    const allowed = await app.inject({ method: 'GET', url: `/api/v1/safety/plans/${PATIENT_ID}` });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().data.id).toBe(PLAN_ID);
  });
});
