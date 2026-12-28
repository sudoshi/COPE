// =============================================================================
// COPE API — POST /reports guards (audit I-01, I-02)
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const db = vi.hoisted(() => {
  const calls: { text: string; values: unknown[] }[] = [];
  const state = { role: 'admin', patientInOrg: true, onCareTeam: true };
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => {
        calls.push({ text, values });
        let rows: unknown[] = [];
        if (text.includes('FROM clinicians')) rows = [{ role: state.role }];
        else if (text.includes('FROM patients')) rows = state.patientInOrg ? [{ id: 'p' }] : [];
        else if (text.includes('FROM care_team_members')) rows = state.onCareTeam ? [{ id: 'm' }] : [];
        else if (text.startsWith('INSERT INTO clinical_reports')) rows = [{ id: 'r1' }];
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
  };
  return { calls, state, sqlFake };
});
const queue = vi.hoisted(() => ({ add: vi.fn(async () => {}) }));

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));
vi.mock('../../middleware/audit.js', () => ({ auditLog: vi.fn(async () => {}) }));
vi.mock('../../workers/report-generator.js', () => ({ reportQueue: queue }));
vi.mock('../../services/storage.js', () => ({ createSignedUrl: vi.fn(), saveObject: vi.fn() }));

import reportRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const user: JwtPayload = {
  sub: '22222222-2222-4222-8222-222222222222', role: 'admin', org_id: ORG_ID, email: 'a@example.com',
};

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  const attach = async (req: FastifyRequest) => { req.user = user; };
  app.decorate('authenticate', attach);
  app.decorate('requireRole', () => attach);
  await app.register(reportRoutes, { prefix: '/reports' });
  await app.ready();
  return app;
}

const request = (app: FastifyInstance, payload: Record<string, unknown>) =>
  app.inject({
    method: 'POST', url: '/reports',
    payload: { period_start: '2026-11-28', period_end: '2026-12-28', ...payload },
  });
const inserted = () => db.calls.some((c) => c.text.startsWith('INSERT INTO clinical_reports'));

describe('POST /reports', () => {
  beforeEach(() => {
    db.calls.length = 0;
    queue.add.mockClear();
    Object.assign(db.state, { role: 'admin', patientInOrg: true, onCareTeam: true });
  });

  it('queues an individual patient report', async () => {
    const res = await request(await buildApp(), { report_type: 'weekly_summary', patient_id: PATIENT_ID });
    expect(res.statusCode).toBe(202);
    expect(inserted()).toBe(true);
    expect(queue.add).toHaveBeenCalledTimes(1);
    // BullMQ throws on a custom id containing a colon; that was a 500 on every request.
    const [, , opts] = queue.add.mock.calls[0] as unknown as [string, unknown, { jobId: string }];
    expect(opts.jobId).toBe('report-r1');
    expect(opts.jobId).not.toContain(':');
  });

  it('marks the report failed when the job cannot be queued', async () => {
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    const res = await request(await buildApp(), { report_type: 'weekly_summary', patient_id: PATIENT_ID });
    expect(res.statusCode).toBe(500);
    expect(db.calls.some((c) => c.text.includes("SET status = 'failed'"))).toBe(true);
  });

  it.each(['monthly_summary', 'clinical_export'])(
    'refuses %s, which has no generator, without queuing anything',
    async (reportType) => {
      const res = await request(await buildApp(), { report_type: reportType });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('REPORT_TYPE_UNAVAILABLE');
      expect(inserted()).toBe(false);
      expect(queue.add).not.toHaveBeenCalled();
    },
  );

  it('hides a patient from another organisation, even from an admin', async () => {
    db.state.patientInOrg = false;
    const res = await request(await buildApp(), { report_type: 'weekly_summary', patient_id: PATIENT_ID });
    expect(res.statusCode).toBe(404);
    expect(inserted()).toBe(false);
    const check = db.calls.find((c) => c.text.includes('FROM patients'));
    expect(check?.values).toContain(ORG_ID);
  });

  it('refuses a clinician who is not on the care team', async () => {
    Object.assign(db.state, { role: 'psychiatrist', onCareTeam: false });
    const res = await request(await buildApp(), { report_type: 'weekly_summary', patient_id: PATIENT_ID });
    expect(res.statusCode).toBe(403);
    expect(inserted()).toBe(false);
  });
});
