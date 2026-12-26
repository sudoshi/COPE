// =============================================================================
// COPE API — First-Party Zero-PHI Healthy Stickiness Metrics Tests (Wave 0.5/6.3)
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

import stickinessMetricsRoutes from './stickiness.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';

async function buildApp(user: JwtPayload): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = user;
  });
  await app.register(stickinessMetricsRoutes, { prefix: '/api/v1/metrics/stickiness' });
  await app.ready();
  return app;
}

const patientUser: JwtPayload = { sub: PATIENT_ID, role: 'patient', org_id: ORG_ID, email: 'maya@example.com' };
const clinicianUser: JwtPayload = { sub: CLINICIAN_ID, role: 'clinician', org_id: ORG_ID, email: 'dr@example.com' };

describe('stickinessMetricsRoutes (zero-PHI first-party telemetry)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
  });

  it('records strictly allowlisted zero-PHI event and rejects PHI keys', async () => {
    const app = await buildApp(patientUser);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/metrics/stickiness/event',
      payload: {
        event_type: 'check_in_completed',
        check_in_mode: 'quick',
        duration_ms: 14500,
      },
    });
    expect(ok.statusCode).toBe(202);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]!.text).not.toContain('patient_id');

    // Rejects any unexpected PHI field
    const rejected = await app.inject({
      method: 'POST',
      url: '/api/v1/metrics/stickiness/event',
      payload: {
        event_type: 'check_in_completed',
        notes: 'felt sad today',
      },
    });
    expect(rejected.statusCode).toBe(422);
  });

  it('returns org-scoped aggregate summary to clinicians and blocks patients', async () => {
    const patientApp = await buildApp(patientUser);
    expect((await patientApp.inject({ method: 'GET', url: '/api/v1/metrics/stickiness/summary' })).statusCode).toBe(403);

    db.handlers.push({
      match: /GROUP BY event_type, check_in_mode/,
      result: () => [
        { event_type: 'check_in_completed', check_in_mode: 'quick', count: '42' },
        { event_type: 'check_in_completed', check_in_mode: 'full', count: '18' },
        { event_type: 'heavy_day_completed', check_in_mode: 'heavy_day', count: '7' },
        { event_type: 'bad_day_returned', check_in_mode: null, count: '6' },
        { event_type: 'pre_visit_shared', check_in_mode: null, count: '9' },
        { event_type: 'micro_sanctuary_used', check_in_mode: null, count: '15' },
        { event_type: 'reminder_auto_tapered', check_in_mode: null, count: '2' },
      ],
    });
    db.handlers.push({
      match: /PERCENTILE_CONT/,
      result: () => [{ median_quick_ms: 16240.4 }],
    });

    const clinicianApp = await buildApp(clinicianUser);
    const res = await clinicianApp.inject({ method: 'GET', url: '/api/v1/metrics/stickiness/summary?days=30' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      window_days: 30,
      check_ins: {
        total: 67,
        heavy_day: 7,
        quick: 42,
        full: 18,
      },
      median_quick_log_ms: 16240,
      bad_day_returns: 6,
      pre_visit_shares: 9,
      micro_sanctuary_uses: 15,
      reminder_mutes: 0,
      reminder_auto_tapers: 2,
    });
  });
});
