// =============================================================================
// COPE API — Journal Concurrency, Privacy & Audit Hygiene Tests (Wave 3)
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

const auditLogSpy = vi.hoisted(() => vi.fn(async (_arg: unknown) => {}));
vi.mock('../../middleware/audit.js', () => ({ auditLog: auditLogSpy }));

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

import journalRoutes from './index.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const ENTRY_ID = '66666666-6666-4666-8666-666666666666';

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = {
      sub: PATIENT_ID,
      role: 'patient',
      org_id: ORG_ID,
      email: 'maya@example.com',
    } as JwtPayload;
  });
  await app.register(journalRoutes, { prefix: '/api/v1/journal' });
  await app.ready();
  return app;
}

const existingEntry = {
  id: ENTRY_ID,
  entry_date: '2026-12-26',
  body: 'Private morning thought',
  word_count: 3,
  shared_with_clinician: false,
  shared_at: null,
  created_at: '2026-12-26T08:00:00.000Z',
  updated_at: '2026-12-26T08:30:00.000Z',
};

describe('journalRoutes (Wave 3 concurrency & PHI audit hygiene)', () => {
  beforeEach(() => {
    db.handlers.length = 0;
    db.calls.length = 0;
    auditLogSpy.mockClear();
  });

  it('rejects same-day overwrite with 409 + canonical when create_only=true', async () => {
    db.handlers.push(
      { match: /SELECT timezone FROM patients/, result: () => [{ timezone: 'America/New_York' }] },
      { match: /FROM journal_entries WHERE patient_id = \$\? AND entry_date/, result: () => [existingEntry] },
    );

    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/journal',
      payload: { body: 'New draft', create_only: true },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.canonical.id).toBe(ENTRY_ID);
    expect(db.calls.some((c) => /pg_advisory_xact_lock/.test(c.text))).toBe(true);
  });

  it('enforces conditional expected_updated_at on PATCH /:id and strips raw body from audit_log', async () => {
    db.handlers.push(
      { match: /FROM journal_entries WHERE id = \$\? AND patient_id/, result: () => [existingEntry] },
      {
        match: /UPDATE journal_entries SET body = COALESCE/,
        result: () => [{ ...existingEntry, body: 'Updated quiet note', word_count: 3, updated_at: '2026-12-26T09:00:00.000Z' }],
      },
    );

    const app = await buildApp();

    // Stale expected_updated_at -> 409 + canonical
    const stale = await app.inject({
      method: 'PATCH',
      url: `/api/v1/journal/${ENTRY_ID}`,
      payload: { body: 'Stale edit', expected_updated_at: '2026-12-26T07:00:00.000Z' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.canonical.updated_at).toBe('2026-12-26T08:30:00.000Z');

    // Exact match -> 200 and zero raw body in audit_log.newValues
    const ok = await app.inject({
      method: 'PATCH',
      url: `/api/v1/journal/${ENTRY_ID}`,
      payload: { body: 'Updated quiet note', expected_updated_at: '2026-12-26T08:30:00.000Z' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.updated_at).toBe('2026-12-26T09:00:00.000Z');
    expect(auditLogSpy).toHaveBeenCalledTimes(1);
    const auditArg = auditLogSpy.mock.calls[0]?.[0] as { newValues?: Record<string, unknown> } | undefined;
    expect(auditArg?.newValues?.body).toBeUndefined();
    expect(auditArg?.newValues?.word_count).toBe(3);
  });

  it('enforces conditional expected_updated_at on PATCH /:id/share and clears shared_at when unsharing', async () => {
    db.handlers.push(
      { match: /FROM journal_entries WHERE id = \$\? AND patient_id/, result: () => [{ ...existingEntry, shared_with_clinician: true, shared_at: '2026-12-26T08:15:00.000Z' }] },
      {
        match: /UPDATE journal_entries SET shared_with_clinician =/,
        result: () => [{ ...existingEntry, shared_with_clinician: false, shared_at: null, updated_at: '2026-12-26T09:05:00.000Z' }],
      },
    );

    const app = await buildApp();
    const stale = await app.inject({
      method: 'PATCH',
      url: `/api/v1/journal/${ENTRY_ID}/share`,
      payload: { shared: false, expected_updated_at: '2026-12-26T07:00:00.000Z' },
    });
    expect(stale.statusCode).toBe(409);

    const ok = await app.inject({
      method: 'PATCH',
      url: `/api/v1/journal/${ENTRY_ID}/share`,
      payload: { shared: false, expected_updated_at: '2026-12-26T08:30:00.000Z' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.shared_with_clinician).toBe(false);
    expect(ok.json().data.shared_at).toBeNull();
  });

  it('shows shared entries to care-team members only, and only the shared ones', async () => {
    const app = await buildApp();
    const url = `/api/v1/journal/shared/${PATIENT_ID}`;
    const denied = await app.inject({ method: 'GET', url });
    expect(denied.statusCode).toBe(403);
    expect(db.calls.some((c) => /FROM journal_entries/.test(c.text))).toBe(false);

    db.handlers.push({ match: /FROM care_team_members ctm/, result: () => [{ id: 'member' }] });
    const allowed = await app.inject({ method: 'GET', url });
    expect(allowed.statusCode).toBe(200);
    const read = db.calls.find((c) => /FROM journal_entries/.test(c.text))!;
    expect(read.text).toContain('shared_with_clinician = TRUE');
    expect(read.values).toContain(false); // isAdmin bind: no bypass
  });
});
