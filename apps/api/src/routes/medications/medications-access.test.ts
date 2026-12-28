// =============================================================================
// COPE API — Medication routes: clinician access control
// A clinician may only read or change medications for a patient in their own
// organisation whose care team they are on (or as an admin of that org).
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

  return { handlers, calls, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
// The routes import a timezone helper from daily-entries; keep its queue worker out.
vi.mock('../../workers/rules-engine.js', () => ({ rulesQueue: { add: vi.fn() } }));

import medicationRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const MED_ID = '33333333-3333-4333-8333-333333333333';

const clinicianUser: JwtPayload = {
  sub: CLINICIAN_ID, role: 'clinician', org_id: ORG_ID, email: 'dr@example.com',
};
const patientUser: JwtPayload = {
  sub: PATIENT_ID, role: 'patient', org_id: ORG_ID, email: 'maya@example.com',
};

const ACCESS_CHECK = /witness_care_team_member/;
const grantAccess = () =>
  db.handlers.push({ match: ACCESS_CHECK, result: () => [{ id: PATIENT_ID }] });

async function buildApp(user: JwtPayload): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = user;
  });
  await app.register(medicationRoutes, { prefix: '/medications' });
  await app.ready();
  return app;
}

describe('medication routes — clinician access control', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
  });

  it('403s a clinician reading medications of a patient outside their care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await app.inject({ method: 'GET', url: `/medications?patient_id=${PATIENT_ID}` });

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    expect(db.calls.some((c) => c.text.includes('FROM patient_medications'))).toBe(false);
    await app.close();
  });

  it('scopes the access check to the caller organisation and care team', async () => {
    grantAccess();
    const app = await buildApp(clinicianUser);
    const res = await app.inject({ method: 'GET', url: `/medications?patient_id=${PATIENT_ID}` });

    expect(res.statusCode).toBe(200);
    const check = db.calls.find((c) => ACCESS_CHECK.test(c.text))!;
    expect(check.text).toContain('p.organisation_id = $?');
    expect(check.text).toContain("viewer.role = 'admin' OR witness_care_team_member");
    expect(check.values).toEqual([CLINICIAN_ID, PATIENT_ID, ORG_ID]);
    await app.close();
  });

  it('403s a clinician adding a medication for a patient outside their care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await app.inject({
      method: 'POST',
      url: `/medications?patient_id=${PATIENT_ID}`,
      payload: { medication_name: 'Sertraline', dose: 50, dose_unit: 'mg', frequency: 'once_daily_morning' },
    });

    expect(res.statusCode).toBe(403);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO patient_medications'))).toBe(false);
    await app.close();
  });

  it('403s a clinician discontinuing a medication for a patient outside their care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await app.inject({
      method: 'PATCH',
      url: `/medications/${MED_ID}?patient_id=${PATIENT_ID}`,
      payload: { discontinuation_reason: 'side effects' },
    });

    expect(res.statusCode).toBe(403);
    expect(db.calls.some((c) => c.text.includes('UPDATE patient_medications'))).toBe(false);
    await app.close();
  });

  // The mobile route schema drops ?patient_id= from this querystring, so the
  // route is patient-only in practice: a clinician call stops at 400.
  it('never returns adherence logs to a clinician outside the care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await app.inject({
      method: 'GET',
      url: `/medications/${MED_ID}/logs?patient_id=${PATIENT_ID}`,
    });

    expect(res.statusCode).toBe(400);
    expect(db.calls.some((c) => c.text.includes('medication_adherence_logs'))).toBe(false);
    await app.close();
  });

  it('lets a patient list their own medications without a care-team check', async () => {
    const app = await buildApp(patientUser);
    const res = await app.inject({ method: 'GET', url: '/medications' });

    expect(res.statusCode).toBe(200);
    expect(db.calls.some((c) => ACCESS_CHECK.test(c.text))).toBe(false);
    await app.close();
  });
});
