// =============================================================================
// COPE API — GET /patients/:id/mood-heatmap window (audit F-04)
// The chart drew a 90-day grid from a route that only ever returned 30 days.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const calls: { text: string; values: unknown[] }[] = [];
  const state = { role: 'psychiatrist', onCareTeam: true };
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        let rows: unknown[] = [];
        if (text.includes('FROM clinicians')) rows = [{ role: state.role }];
        else if (text.includes('FROM care_team_members')) rows = state.onCareTeam ? [{ id: 'm1' }] : [];
        else if (text.includes('generate_series')) rows = [{ entry_date: '2026-12-28', mood: 6 }];
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
  };
  return { calls, state, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
vi.mock('../../middleware/audit.js', () => ({ auditLog: vi.fn(async () => {}) }));
vi.mock('../../plugins/websocket.js', () => ({ publishPatientStatusChange: vi.fn() }));
vi.mock('./me.js', () => ({ default: async () => {} }));

import patientRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const user: JwtPayload = {
  sub: '22222222-2222-4222-8222-222222222222', role: 'clinician', org_id: ORG_ID, email: 'dr@example.com',
};

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => { req.user = user; });
  await app.register(patientRoutes, { prefix: '/patients' });
  await app.ready();
  return app;
}

const heatmapQuery = () => db.calls.find((c) => c.text.includes('generate_series'));

describe('GET /patients/:id/mood-heatmap', () => {
  beforeEach(() => {
    db.calls.length = 0;
    db.state.role = 'psychiatrist';
    db.state.onCareTeam = true;
  });

  it('returns 30 days by default, as before', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/mood-heatmap` });
    expect(res.statusCode).toBe(200);
    expect(heatmapQuery()?.values[0]).toBe(29); // days back from today, inclusive window of 30
  });

  it('returns 90 days when asked', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/mood-heatmap?days=90` });
    expect(res.statusCode).toBe(200);
    expect(heatmapQuery()?.values[0]).toBe(89);
    expect(res.json().data).toHaveLength(1);
  });

  it('refuses a window over 90 days without querying', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/mood-heatmap?days=365` });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(heatmapQuery()).toBeUndefined();
  });

  it('pins the patient to the caller\'s organisation, for admins too', async () => {
    db.state.role = 'admin';
    const app = await buildApp();
    await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/mood-heatmap?days=90` });
    const q = heatmapQuery();
    expect(q?.text).toContain('p.organisation_id = $?');
    expect(q?.values).toContain(ORG_ID);
  });

  it('hides the patient from a clinician who is not on the care team', async () => {
    db.state.onCareTeam = false;
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/patients/${PATIENT_ID}/mood-heatmap?days=90` });
    expect(res.statusCode).toBe(404);
    expect(heatmapQuery()).toBeUndefined();
  });
});
