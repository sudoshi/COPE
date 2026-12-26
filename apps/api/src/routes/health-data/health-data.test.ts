import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const mockSql = vi.fn();

vi.mock('@cope/db', () => ({
  sql: (...args: unknown[]) => mockSql(...args),
}));

vi.mock('../daily-entries/index.js', () => ({
  formatDateInTimezone: (_tz: string | null | undefined, date: Date = new Date()) =>
    date.toISOString().slice(0, 10),
}));

const { default: healthDataRoutes } = await import('./index.js');

const PATIENT_ID = '11111111-1111-4111-8111-111111111111';

function buildApp(role: 'patient' | 'clinician' = 'patient') {
  const app = Fastify({ logger: false });
  app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (request: { user?: unknown }) => {
    request.user = {
      sub: PATIENT_ID,
      role,
      org_id: '00000000-0000-0000-0000-000000000001',
    };
  });
  app.register(healthDataRoutes, { prefix: '/api/v1/health-data' });
  return app;
}

describe('Wave 5.2 Health Data Sync & Patient-Local Read', () => {
  beforeEach(() => {
    mockSql.mockReset();
  });

  it('upserts valid HealthKit snapshots and rejects non-patients', async () => {
    mockSql.mockResolvedValueOnce([]);
    const app = buildApp('patient');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/health-data/sync',
      payload: {
        snapshots: [
          {
            snapshot_date: '2026-12-25',
            source: 'healthkit',
            sleep_hours: 7.25,
            step_count: 6420,
            hrv_ms: 48.5,
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.synced).toBe(1);

    const clinicianApp = buildApp('clinician');
    const forbidden = await clinicianApp.inject({
      method: 'POST',
      url: '/api/v1/health-data/sync',
      payload: {
        snapshots: [{ snapshot_date: '2026-12-25', source: 'healthkit', sleep_hours: 7 }],
      },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('reads bounded 30-day patient-local window on GET /api/v1/health-data/me', async () => {
    mockSql
      .mockResolvedValueOnce([{ timezone: 'America/Los_Angeles' }])
      .mockResolvedValueOnce([
        {
          snapshot_date: '2026-12-25',
          source: 'healthkit',
          step_count: 6420,
          active_calories: 320,
          resting_hr: 61,
          hrv_ms: 48.5,
          sleep_hours: 7.25,
          sleep_deep_pct: 20,
          sleep_rem_pct: 24,
          o2_saturation: 98,
        },
      ]);

    const app = buildApp('patient');
    const res = await app.inject({ method: 'GET', url: '/api/v1/health-data/me' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.snapshots).toHaveLength(1);
    expect(body.data.snapshots[0].sleep_hours).toBe(7.25);
  });
});
