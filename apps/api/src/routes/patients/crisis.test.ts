// =============================================================================
// COPE API — Crisis basis and ending Crisis status (audit L-01)
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const calls: { text: string; values: unknown[] }[] = [];
  const state = {
    visible: true,
    updateMatches: true,
    basis: {
      status: 'crisis', last_si_date: '2026-10-01', last_si_level: 1, days_since_last_si: 88,
      open_critical_alerts: 0, acknowledged_critical_alerts: 2,
    },
  };
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        let rows: unknown[] = [];
        if (text.startsWith('SELECT p.id AS patient_id')) rows = [{ patient_id: 'p', first_name: 'Ada', last_name: 'Reyes', mrn: 'MRN-1', last_si_date: null, days_since_last_si: null }];
        else if (text.startsWith('SELECT p.status')) rows = state.visible ? [{ ...state.basis }] : [];
        else if (text.startsWith('UPDATE patients')) {
          rows = state.updateMatches ? [{ id: 'p', status: 'active', risk_level: 'moderate' }] : [];
        }
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
  };
  return { calls, state, sqlFake };
});
const audit = vi.hoisted(() => ({ auditLog: vi.fn(async (_: Record<string, unknown>) => {}) }));
const ws = vi.hoisted(() => ({ publishPatientStatusChange: vi.fn() }));

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
vi.mock('../../middleware/audit.js', () => audit);
vi.mock('../../plugins/websocket.js', () => ws);

import crisisRoutes from './crisis.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const user: JwtPayload = {
  sub: '22222222-2222-4222-8222-222222222222', role: 'clinician', org_id: ORG_ID, email: 'dr@example.com',
};
let current: JwtPayload = user;

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => { req.user = current; });
  await app.register(crisisRoutes, { prefix: '/patients' });
  await app.ready();
  return app;
}

const REASON = 'Reviewed in clinic today; no ideation since October, safety plan in place.';
const end = (app: FastifyInstance, payload: Record<string, unknown> = { reason: REASON }) =>
  app.inject({ method: 'POST', url: `/patients/${PATIENT_ID}/end-crisis`, payload });
const update = () => db.calls.find((c) => c.text.startsWith('UPDATE patients'));

beforeEach(() => {
  db.calls.length = 0;
  current = user;
  audit.auditLog.mockClear();
  ws.publishPatientStatusChange.mockClear();
  db.state.visible = true;
  db.state.updateMatches = true;
  db.state.basis = {
    status: 'crisis', last_si_date: '2026-10-01', last_si_level: 1, days_since_last_si: 88,
    open_critical_alerts: 0, acknowledged_critical_alerts: 2,
  };
});

describe('GET /patients/:id/crisis-basis', () => {
  it('reports what the Crisis status rests on', async () => {
    const res = await (await buildApp()).inject({ method: 'GET', url: `/patients/${PATIENT_ID}/crisis-basis` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(db.state.basis);
  });

  it('is pinned to the caller\'s organisation and care team', async () => {
    await (await buildApp()).inject({ method: 'GET', url: `/patients/${PATIENT_ID}/crisis-basis` });
    const q = db.calls[0];
    expect(q?.text).toContain('p.organisation_id = $?');
    expect(q?.text).toContain('care_team_members');
    expect(q?.values).toContain(ORG_ID);
  });

  it('hides patients the caller may not see, and refuses patient tokens', async () => {
    db.state.visible = false;
    const app = await buildApp();
    expect((await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/crisis-basis` })).statusCode).toBe(404);
    current = { ...user, role: 'patient' };
    expect((await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/crisis-basis` })).statusCode).toBe(403);
    expect((await end(app)).statusCode).toBe(403);
  });
});

describe('POST /patients/:id/end-crisis', () => {
  it('returns the patient to active and records who, why and on what basis', async () => {
    const res = await end(await buildApp());
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('active');
    expect(update()?.text).toContain("status = 'crisis'");
    expect(update()?.values).toContain(ORG_ID);
    expect(audit.auditLog).toHaveBeenCalledTimes(1);
    const entry = audit.auditLog.mock.calls[0]?.[0] as { oldValues: unknown; newValues: Record<string, unknown> };
    expect(entry.oldValues).toEqual({ status: 'crisis' });
    expect(entry.newValues).toMatchObject({
      status: 'active', crisis_ended_reason: REASON, last_si_date: '2026-10-01', last_si_level: 1,
    });
    expect(ws.publishPatientStatusChange).toHaveBeenCalledWith(PATIENT_ID, ORG_ID, 'active');
  });

  it('requires a real reason', async () => {
    const app = await buildApp();
    for (const payload of [{}, { reason: '' }, { reason: 'ok      ' }]) {
      expect((await end(app, payload)).statusCode).toBeGreaterThanOrEqual(400);
    }
    expect(update()).toBeUndefined();
  });

  it('refuses while a critical alert is unacknowledged', async () => {
    db.state.basis.open_critical_alerts = 2;
    const res = await end(await buildApp());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('OPEN_CRITICAL_ALERTS');
    expect(update()).toBeUndefined();
    expect(audit.auditLog).not.toHaveBeenCalled();
  });

  it('refuses a patient who is not in Crisis', async () => {
    db.state.basis.status = 'active';
    const res = await end(await buildApp());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('NOT_IN_CRISIS');
    expect(update()).toBeUndefined();
  });

  it('does not report success when the record changed underneath', async () => {
    db.state.updateMatches = false;
    const res = await end(await buildApp());
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('STATE_CHANGED');
    expect(audit.auditLog).not.toHaveBeenCalled();
    expect(ws.publishPatientStatusChange).not.toHaveBeenCalled();
  });

  it('hides patients outside the caller\'s care', async () => {
    db.state.visible = false;
    expect((await end(await buildApp())).statusCode).toBe(404);
    expect(update()).toBeUndefined();
  });
});

describe('GET /patients/crisis-review', () => {
  it('lists Crisis patients with nothing current behind the status, within the caller\'s care', async () => {
    const res = await (await buildApp()).inject({ method: 'GET', url: '/patients/crisis-review' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.review_after_days).toBe(30);
    expect(res.json().data.items).toHaveLength(1);
    const q = db.calls[0];
    expect(q?.text).toContain("p.status = 'crisis'");
    expect(q?.text).toContain('p.organisation_id = $?');
    expect(q?.text).toContain('care_team_members');
    expect(q?.text).toContain('ca.acknowledged_at IS NULL');
    expect(q?.values).toContain(ORG_ID);
    expect(q?.values).toContain(30);
  });

  it('refuses patient tokens', async () => {
    current = { ...user, role: 'patient' };
    expect((await (await buildApp()).inject({ method: 'GET', url: '/patients/crisis-review' })).statusCode).toBe(403);
  });
});
