// =============================================================================
// COPE API — Care-team membership changes: access control
// Only an admin of the patient's organisation, or a clinician already on that
// patient's care team, may add or remove care-team members.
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

const audit = vi.hoisted(() => ({ auditLog: vi.fn(async () => {}) }));

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
vi.mock('../../middleware/audit.js', () => audit);
vi.mock('../../plugins/websocket.js', () => ({ publishPatientStatusChange: vi.fn() }));
vi.mock('./me.js', () => ({ default: async () => {} }));

import patientRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const COLLEAGUE_ID = '44444444-4444-4444-8444-444444444444';

const clinicianUser: JwtPayload = {
  sub: CLINICIAN_ID, role: 'clinician', org_id: ORG_ID, email: 'dr@example.com',
};
const patientUser: JwtPayload = {
  sub: PATIENT_ID, role: 'patient', org_id: ORG_ID, email: 'maya@example.com',
};

const ACCESS_CHECK = /witness_care_team_member/;
const TARGET_CHECK = /SELECT id FROM clinicians WHERE id = \$\? AND organisation_id/;
const grantAccess = () =>
  db.handlers.push({ match: ACCESS_CHECK, result: () => [{ id: PATIENT_ID }] });

async function buildApp(user: JwtPayload): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = user;
  });
  await app.register(patientRoutes, { prefix: '/patients' });
  await app.ready();
  return app;
}

const addMember = (app: FastifyInstance) =>
  app.inject({
    method: 'POST',
    url: `/patients/${PATIENT_ID}/care-team`,
    payload: { clinician_id: COLLEAGUE_ID, role: 'secondary' },
  });

const removeMember = (app: FastifyInstance) =>
  app.inject({ method: 'DELETE', url: `/patients/${PATIENT_ID}/care-team/${COLLEAGUE_ID}` });

describe('care-team membership — access control', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
    audit.auditLog.mockClear();
  });

  it('403s removal by a clinician who is not on the care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await removeMember(app);

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    expect(db.calls.some((c) => c.text.includes('UPDATE care_team_members'))).toBe(false);
    expect(audit.auditLog).not.toHaveBeenCalled();
    await app.close();
  });

  it('403s removal by a patient', async () => {
    const app = await buildApp(patientUser);
    const res = await removeMember(app);

    expect(res.statusCode).toBe(403);
    expect(db.calls.some((c) => c.text.includes('UPDATE care_team_members'))).toBe(false);
    await app.close();
  });

  it('lets a care-team member remove a colleague', async () => {
    grantAccess();
    const app = await buildApp(clinicianUser);
    const res = await removeMember(app);

    expect(res.statusCode).toBe(200);
    expect(db.calls.some((c) => c.text.includes('UPDATE care_team_members'))).toBe(true);
    expect(audit.auditLog).toHaveBeenCalledOnce();
    await app.close();
  });

  it('403s adding a member by a clinician who is not on the care team', async () => {
    const app = await buildApp(clinicianUser);
    const res = await addMember(app);

    expect(res.statusCode).toBe(403);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO care_team_members'))).toBe(false);
    await app.close();
  });

  it('404s adding a clinician who is not an active member of the organisation', async () => {
    grantAccess();
    const app = await buildApp(clinicianUser);
    const res = await addMember(app);

    expect(res.statusCode).toBe(404);
    const target = db.calls.find((c) => TARGET_CHECK.test(c.text))!;
    expect(target.values).toEqual([COLLEAGUE_ID, ORG_ID]);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO care_team_members'))).toBe(false);
    await app.close();
  });

  it('lets a care-team member add an active colleague from the same organisation', async () => {
    grantAccess();
    db.handlers.push(
      { match: TARGET_CHECK, result: () => [{ id: COLLEAGUE_ID }] },
      { match: /INSERT INTO care_team_members/, result: () => [{ id: 'member-1' }] },
    );
    const app = await buildApp(clinicianUser);
    const res = await addMember(app);

    expect(res.statusCode).toBe(201);
    expect(audit.auditLog).toHaveBeenCalledOnce();
    await app.close();
  });
});
