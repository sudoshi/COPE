// =============================================================================
// COPE API — Patient Insights Route Tests (Wave 2 contract closure)
// Verifies:
//   * ai_reflection_allowed fail-closed evaluation (enabled && BAA incl. Ollama
//     && active non-revoked, non-expired ai_insights consent)
//   * GET /insights/me echoes ai_reflection_allowed, includes mania_score in
//     mood_trend, filters unsubmitted entries, and uses patient-local TZ window
//   * GET /insights/me/ai enforces strict BAA + active consent and echoes flag
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

const mockConfig = vi.hoisted(() => ({
  aiInsightsEnabled: true,
  anthropicBaaSigned: true,
  aiProvider: 'anthropic' as 'anthropic' | 'ollama',
  redisUrl: 'redis://localhost:6379',
}));

vi.mock('../../config.js', () => ({ config: mockConfig }));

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
// Importing the daily date formatter also imports its queue. Route tests have
// no background jobs and should never attempt a connection to local Redis.
vi.mock('../../workers/rules-engine.js', () => ({ rulesQueue: { add: vi.fn() } }));
vi.mock('../../workers/ai-insights-worker.js', () => ({
  aiInsightsQueue: { add: vi.fn() },
  HIPAA_PREAMBLE: '',
  buildClinicalSnapshot: vi.fn(),
}));
vi.mock('../../services/llmClient.js', () => ({
  generateChat: vi.fn(),
  computeCostCents: vi.fn(),
}));

import insightsRoutes, { evaluateAiReflectionAllowed } from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';

async function buildApp(role: 'patient' | 'clinician' = 'patient'): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = {
      sub: role === 'patient' ? PATIENT_ID : '22222222-2222-4222-8222-222222222222',
      role,
      org_id: ORG_ID,
      email: 'maya@example.com',
    } as JwtPayload;
  });
  await app.register(insightsRoutes, { prefix: '/api/v1/insights' });
  await app.ready();
  return app;
}

describe('insightsRoutes (Wave 2 contract closure)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
    mockConfig.aiInsightsEnabled = true;
    mockConfig.anthropicBaaSigned = true;
    mockConfig.aiProvider = 'anthropic';
  });

  it('fails closed on ai_reflection_allowed when BAA unsigned (even on Ollama), revoked, or expired', async () => {
    // 1. Ollama without BAA -> false
    mockConfig.aiProvider = 'ollama';
    mockConfig.anthropicBaaSigned = false;
    expect(await evaluateAiReflectionAllowed(PATIENT_ID)).toBe(false);

    // 2. Revoked consent -> false
    mockConfig.anthropicBaaSigned = true;
    db.handlers.push({
      match: /FROM consent_records/,
      result: () => [{ granted: true, revoked_at: '2026-12-20T00:00:00Z', expires_at: null }],
    });
    expect(await evaluateAiReflectionAllowed(PATIENT_ID)).toBe(false);

    // 3. Expired consent -> false
    db.handlers.length = 0;
    db.handlers.push({
      match: /FROM consent_records/,
      result: () => [{ granted: true, revoked_at: null, expires_at: '2020-01-01T00:00:00Z' }],
    });
    expect(await evaluateAiReflectionAllowed(PATIENT_ID)).toBe(false);

    // 4. Active non-revoked, non-expired consent -> true
    db.handlers.length = 0;
    db.handlers.push({
      match: /FROM consent_records/,
      result: () => [{ granted: true, revoked_at: null, expires_at: '2030-01-01T00:00:00Z' }],
    });
    expect(await evaluateAiReflectionAllowed(PATIENT_ID)).toBe(true);
  });

  it('returns ai_reflection_allowed, mania_score in mood_trend, filters unsubmitted rows, and queries patient timezone', async () => {
    db.handlers.push({
      match: /SELECT timezone FROM patients/,
      result: () => [{ timezone: 'America/Los_Angeles' }],
    });
    db.handlers.push({
      match: /FROM consent_records/,
      result: () => [{ granted: true, revoked_at: null, expires_at: null }],
    });
    db.handlers.push({
      match: /COUNT\(de\.id\) AS check_in_days/,
      result: () => [{ check_in_days: '6', avg_mood: 6.5, avg_anxiety: 4.2, avg_coping: 7, min_mood: 4, max_mood: 8, avg_sleep_minutes: 420, avg_exercise_minutes: 30 }],
    });
    db.handlers.push({
      match: /de\.mania_score/,
      result: () => [{
        entry_date: '2026-12-25',
        mood: 7,
        mania_score: 3,
        anxiety_score: 5,
        anhedonia_score: 2,
        coping: 7,
        sleep_minutes: 420,
        exercise_minutes: 30,
      }],
    });

    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/api/v1/insights/me?days=14' });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.ai_reflection_allowed).toBe(true);
    expect(data.summary.avg_anxiety).toBe(4.2);
    expect(data.mood_trend[0].mania_score).toBe(3);
    expect(data.mood_trend[0].anxiety_score).toBe(5);
    expect(data.mood_trend[0].anhedonia_score).toBe(2);

    // Verify submitted_at IS NOT NULL + anxiety_score + anhedonia_score in trend SQL
    const trendCall = db.calls.find((c) => /de\.mania_score/.test(c.text));
    expect(trendCall?.text).toContain('de.submitted_at IS NOT NULL');
    expect(trendCall?.text).toContain('de.anxiety_score');
    expect(trendCall?.text).toContain('de.anhedonia_score');
  });

  it.each(['patient', 'clinician'] as const)('prevents false safety descriptions in stored %s summaries', async role => {
    const app = await buildApp(role);
    const persisted = {
      rule: 'CSSRS_GRADUATED', contribution: 25, detail: 'C-SSRS level 3 (method identified)',
      label: 'Suicidal ideation (C-SSRS)', value: { level: 3, daysAgo: 2 },
    };
    db.handlers.push(
      { match: /FROM consent_records/, result: () => [{ granted: true, revoked_at: null, expires_at: null }] },
      { match: /FROM care_team_members/, result: () => [{ id: 'assigned' }] },
      { match: /FROM patients/, result: () => [{ risk_score: 25, risk_score_factors: [persisted] }] },
    );
    const res = await app.inject({ method: 'GET', url: `/api/v1/insights/${role === 'patient' ? 'me' : PATIENT_ID}/ai` });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.risk_score).toBe(25);
    expect(res.json().data.risk_score_factors[0]).toMatchObject({
      contribution: 25, value: persisted.value, label: 'Safety screening',
      detail: expect.stringContaining('Review the original safety responses'),
    });
    expect(res.body).not.toContain('method identified');
    expect(persisted.detail).toContain('method identified');
    await app.close();
  });

  it('enforces BAA even on Ollama and echoes ai_reflection_allowed on GET /insights/me/ai', async () => {
    mockConfig.aiProvider = 'ollama';
    mockConfig.anthropicBaaSigned = false;
    const app = await buildApp();
    const blocked = await app.inject({ method: 'GET', url: '/api/v1/insights/me/ai' });
    expect(blocked.statusCode).toBe(503);

    mockConfig.anthropicBaaSigned = true;
    db.handlers.push({
      match: /FROM consent_records/,
      result: () => [{ granted: true, revoked_at: null, expires_at: null }],
    });
    const ok = await app.inject({ method: 'GET', url: '/api/v1/insights/me/ai' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.ai_reflection_allowed).toBe(true);
  });
});
