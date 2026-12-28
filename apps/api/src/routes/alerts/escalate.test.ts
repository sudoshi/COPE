// =============================================================================
// COPE API — PATCH /alerts/:id/escalate (audit E-01)
// An escalation must reach someone who can act on it.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const calls: { text: string; values: unknown[] }[] = [];
  const state = { role: 'psychiatrist', onCareTeam: true, recipientValid: true, alertOpen: true };
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        let rows: unknown[] = [];
        if (text.startsWith('SELECT role FROM clinicians')) rows = [{ role: state.role }];
        else if (text.startsWith('SELECT ctm.id FROM care_team_members')) rows = state.onCareTeam ? [{ id: 'm' }] : [];
        else if (text.startsWith('SELECT c.id FROM clinicians c')) rows = state.recipientValid ? [{ id: 'c' }] : [];
        else if (text.startsWith('UPDATE clinical_alerts')) {
          rows = state.alertOpen ? [{ id: ALERT_ID, patient_id: PATIENT_ID, severity: 'critical' }] : [];
        }
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
  };
  const ALERT_ID = '33333333-3333-4333-8333-333333333333';
  const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
  return { calls, state, sqlFake, ALERT_ID, PATIENT_ID };
});
const ws = vi.hoisted(() => ({ publishAlertEscalated: vi.fn(async () => {}) }));
const audit = vi.hoisted(() => ({ auditLog: vi.fn(async () => {}) }));

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
vi.mock('../../middleware/audit.js', () => audit);
vi.mock('../../plugins/websocket.js', () => ws);

import alertRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const ME = '22222222-2222-4222-8222-222222222222';
const COLLEAGUE = '44444444-4444-4444-8444-444444444444';
const user: JwtPayload = { sub: ME, role: 'clinician', org_id: ORG_ID, email: 'dr@example.com' };

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  const attach = async (req: FastifyRequest) => { req.user = user; };
  app.decorate('authenticate', attach);
  app.decorate('requireRole', () => attach);
  await app.register(alertRoutes, { prefix: '/alerts' });
  await app.ready();
  return app;
}

const escalate = (app: FastifyInstance, to: string) =>
  app.inject({ method: 'PATCH', url: `/alerts/${db.ALERT_ID}/escalate`, payload: { escalate_to_clinician_id: to } });
const updated = () => db.calls.some((c) => c.text.startsWith('UPDATE clinical_alerts'));

describe('PATCH /alerts/:id/escalate', () => {
  beforeEach(() => {
    db.calls.length = 0;
    ws.publishAlertEscalated.mockClear();
    audit.auditLog.mockClear();
    Object.assign(db.state, { role: 'psychiatrist', onCareTeam: true, recipientValid: true, alertOpen: true });
  });

  it('records the escalation, audits it and tells the recipient', async () => {
    const res = await escalate(await buildApp(), COLLEAGUE);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ id: db.ALERT_ID, escalated_to: COLLEAGUE });
    expect(audit.auditLog).toHaveBeenCalledTimes(1);
    expect(ws.publishAlertEscalated).toHaveBeenCalledWith(ORG_ID, {
      alertId: db.ALERT_ID, patientId: db.PATIENT_ID, severity: 'critical',
      escalatedTo: COLLEAGUE, escalatedBy: ME,
    });
  });

  it('checks the recipient against the caller\'s organisation and the care team', async () => {
    await escalate(await buildApp(), COLLEAGUE);
    const check = db.calls.find((c) => c.text.startsWith('SELECT c.id FROM clinicians c'));
    expect(check?.text).toContain('c.organisation_id = $?');
    expect(check?.text).toContain('care_team_members');
    expect(check?.text).toContain('c.is_active = TRUE');
    expect(check?.values).toContain(ORG_ID);
  });

  it('refuses a recipient who cannot act on the alert, and changes nothing', async () => {
    db.state.recipientValid = false;
    const res = await escalate(await buildApp(), COLLEAGUE);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('INVALID_RECIPIENT');
    expect(updated()).toBe(false);
    expect(ws.publishAlertEscalated).not.toHaveBeenCalled();
  });

  it('refuses escalating to yourself', async () => {
    const res = await escalate(await buildApp(), ME);
    expect(res.statusCode).toBe(422);
    expect(updated()).toBe(false);
  });

  it('refuses a caller who is not on the care team', async () => {
    db.state.onCareTeam = false;
    const res = await escalate(await buildApp(), COLLEAGUE);
    expect(res.statusCode).toBe(403);
    expect(updated()).toBe(false);
  });

  it('does not escalate an alert that is already resolved', async () => {
    db.state.alertOpen = false;
    const res = await escalate(await buildApp(), COLLEAGUE);
    expect(res.statusCode).toBe(404);
    expect(ws.publishAlertEscalated).not.toHaveBeenCalled();
    expect(db.calls.find((c) => c.text.startsWith('UPDATE clinical_alerts'))?.text)
      .toContain('auto_resolved = FALSE');
  });

  it('still succeeds when the live notification cannot be sent', async () => {
    ws.publishAlertEscalated.mockRejectedValueOnce(new Error('redis down'));
    const res = await escalate(await buildApp(), COLLEAGUE);
    expect(res.statusCode).toBe(200);
  });
});
