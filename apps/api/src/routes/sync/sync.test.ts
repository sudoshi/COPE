// =============================================================================
// COPE API — /sync route tests (WatermelonDB offline-first protocol)
//
// GET /sync/pull and POST /sync/push against a minimal Fastify instance with
// '@cope/db' mocked (no live Postgres). Assertions are deliberately
// SUPERSET-TOLERANT: they check that the core tables observed today are
// present and correctly shaped, never that the table list is exhaustive —
// additional tables (e.g. messaging) may be added additively.
//
// Tests marked FIXME document defective current behavior; report, don't fix.
// =============================================================================

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';

const db = vi.hoisted(() => {
  const IDS = {
    ORG: 'f46cc7e7-163a-4291-acc3-148044a5b232',
    PATIENT: '9b2fbb47-3c11-4d24-9d3b-6f1e8a7c5d21',
    ATTACKER: '00000000-1111-4222-8333-444444444444',
    CLINICIAN: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    ENTRY_CREATED: 'aaaa1111-2222-4333-8444-555566667777',
    ENTRY_UPDATED: 'bbbb1111-2222-4333-8444-555566667777',
    OWNED_ENTRY: 'cccc1111-2222-4333-8444-555566667777',
    FOREIGN_ENTRY: 'dddd1111-2222-4333-8444-555566667777',
    TRIGGER: 'eeee1111-2222-4333-8444-555566667777',
    JOURNAL: 'ffff1111-2222-4333-8444-555566667777',
    CLIENT_ENTRY: 'abab1111-2222-4333-8444-555566667777',
    STRATEGY: 'cdcd1111-2222-4333-8444-555566667777',
    THREAD: '12341234-1234-4123-8123-123412341234',
    CLIENT_MSG: '56785678-5678-4567-8567-567856785678',
    ALERT: '9abc9abc-9abc-4abc-8abc-9abc9abc9abc',
  } as const;

  const T = '2026-07-01T20:00:00.000Z';

  const dailyRow = (id: string) => ({
    id,
    patient_id: IDS.PATIENT,
    entry_date: '2026-07-01',
    mood_score: 6,
    sleep_hours: 7.5,
    exercise_minutes: 20,
    notes: 'slept ok',
    is_complete: true,
    completion_pct: 80,
    core_complete: true,
    wellness_complete: false,
    triggers_complete: false,
    symptoms_complete: false,
    journal_complete: false,
    mania_score: null,
    racing_thoughts: null,
    decreased_sleep_need: null,
    anxiety_score: 3,
    somatic_anxiety: null,
    anhedonia_score: null,
    suicidal_ideation: 0,
    substance_use: null,
    substance_quantity: null,
    social_score: 4,
    social_avoidance: null,
    cognitive_score: null,
    brain_fog: null,
    appetite_score: 3,
    stress_score: 4,
    life_event_note: null,
    submitted_at: T,
    created_at: T,
    updated_at: T,
    server_id: id,
  });

  const catalogueRow = (id: string, name: string) => ({
    id,
    name,
    category: 'general',
    created_at: T,
    updated_at: T,
    server_id: id,
  });

  const ROWS = {
    dailyCreated: dailyRow(IDS.ENTRY_CREATED),
    dailyUpdated: dailyRow(IDS.ENTRY_UPDATED),
    journalCreated: {
      id: IDS.JOURNAL,
      daily_entry_id: IDS.ENTRY_CREATED,
      patient_id: IDS.PATIENT,
      body: 'today was fine',
      word_count: 3,
      is_shared_with_care_team: false,
      created_at: T,
      updated_at: T,
      server_id: IDS.JOURNAL,
      created_at_iso: T,
    },
    triggerCatalogue: catalogueRow(IDS.TRIGGER, 'Work stress'),
    symptomCatalogue: {
      id: IDS.TRIGGER,
      name: 'Insomnia',
      is_safety_symptom: false,
      created_at: T,
      updated_at: T,
      server_id: IDS.TRIGGER,
    },
    wellnessStrategy: catalogueRow(IDS.STRATEGY, 'Morning walk'),
  };

  const state = {
    calls: [] as { text: string; values: unknown[] }[],
    messages: [] as Record<string, unknown>[],
    prompts: [] as Record<string, unknown>[],
  };
  const reset = (): void => {
    state.calls.length = 0;
    state.messages = [];
    state.prompts = [];
  };

  function dispatch(text: string, values: unknown[]): Record<string, unknown>[] {
    // ---- pull ----------------------------------------------------------------
    if (text.startsWith('SELECT NULL::uuid AS id WHERE FALSE')) return [];
    if (text.includes('FROM daily_entries de')) {
      return text.includes('de.created_at > $') ? [{ ...ROWS.dailyCreated }] : [{ ...ROWS.dailyUpdated }];
    }
    if (text.includes('FROM journal_entries je')) {
      return text.includes('je.updated_at = je.created_at') ? [{ ...ROWS.journalCreated }] : [];
    }
    if (text.includes('FROM trigger_logs tl')) return [];
    if (text.includes('FROM symptom_logs sl')) return [];
    if (text.includes('FROM wellness_logs wl')) return [];
    if (text.includes('FROM trigger_catalogue')) return [{ ...ROWS.triggerCatalogue }];
    if (text.includes('FROM symptom_catalogue')) return [{ ...ROWS.symptomCatalogue }];
    if (text.includes('FROM wellness_strategies')) return [{ ...ROWS.wellnessStrategy }];
    // ---- push ----------------------------------------------------------------
    if (text.startsWith('INSERT INTO daily_entries')) {
      return [{ id: IDS.OWNED_ENTRY, entry_date: values[2] as string }];
    }
    if (text.startsWith('SELECT id, entry_date::TEXT AS entry_date FROM daily_entries')) {
      const [entryId, patientId] = values as [string, string];
      if (entryId === IDS.OWNED_ENTRY && patientId === IDS.PATIENT) {
        return [{ id: IDS.OWNED_ENTRY, entry_date: '2026-07-01' }];
      }
      return [];
    }
    // ---- push: secure messaging ------------------------------------------------
    if (text.startsWith('SELECT organisation_id FROM patients')) {
      return values[0] === IDS.PATIENT ? [{ organisation_id: IDS.ORG }] : [];
    }
    if (text.startsWith('SELECT id, organisation_id, status FROM message_threads')) {
      const [threadId, patientId] = values as [string, string];
      if (threadId === IDS.THREAD && patientId === IDS.PATIENT) {
        return [{ id: IDS.THREAD, organisation_id: IDS.ORG, status: 'active' }];
      }
      return [];
    }
    if (text.includes('FROM messages m JOIN message_threads')) return state.messages;
    if (text.includes("message_type = 'checkin_prompt'")) return state.prompts;
    if (text.startsWith('INSERT INTO messages')) {
      return [{ id: (values[0] as string | null) ?? IDS.CLIENT_MSG, created_at: T }];
    }
    if (text.startsWith('INSERT INTO clinical_alerts')) {
      return [{ id: IDS.ALERT }];
    }
    // sleep_logs / exercise_logs / trigger_logs / symptom_logs / wellness_logs /
    // journal_entries inserts+updates and audit_log: recorded, no rows.
    return [];
  }

  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> => {
      // sql.unsafe(...) fragments (e.g. the message-delivery column list) are
      // inlined into the text, exactly as postgres.js renders them; every
      // other value is a '$' bind.
      let text = '';
      const binds: unknown[] = [];
      strings.raw.forEach((part, i) => {
        text += part;
        if (i >= values.length) return;
        const v = values[i];
        if (v !== null && typeof v === 'object' && '__unsafe' in v) {
          text += (v as { __unsafe: string }).__unsafe;
        } else {
          text += '$';
          binds.push(v);
        }
      });
      text = text.replace(/\s+/g, ' ').trim();
      state.calls.push({ text, values: binds });
      return Promise.resolve(dispatch(text, binds));
    },
    {
      json: (v: unknown): unknown => v,
      unsafe: (raw: string): { __unsafe: string } => ({ __unsafe: raw }),
      // Transactions run the callback against the same fake, bracketed by
      // BEGIN/COMMIT sentinel calls so tests can assert atomicity ordering.
      begin: async (cb: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
        state.calls.push({ text: 'BEGIN', values: [] });
        const result = await cb(sql);
        state.calls.push({ text: 'COMMIT', values: [] });
        return result;
      },
    },
  );

  return { sql, state, reset, IDS, ROWS };
});

vi.mock('@cope/db', () => ({ sql: db.sql }));

// Reversible fake encryption + no-op WS publishers: the push path encrypts
// message bodies and publishes over Redis — neither belongs in a unit test.
vi.mock('../../services/field-encryption.js', () => ({
  encryptField: vi.fn(async (orgId: string, plaintext: string) => `enc:${orgId}:${plaintext}`),
  decryptField: vi.fn(async (_orgId: string, envelope: string) =>
    envelope.split(':').slice(2).join(':'),
  ),
}));
vi.mock('../../plugins/websocket.js', () => ({
  publishAlert: vi.fn(() => Promise.resolve()),
  publishMessageCreated: vi.fn(() => Promise.resolve()),
}));

import errorHandlerPlugin from '../../plugins/error-handler.js';
import authPlugin from '../../plugins/auth.js';
import syncRoutes from './index.js';

const { IDS } = db;

// Core tables observed in today's pull payload. Deliberately NOT exhaustive —
// other agents may add tables (e.g. messaging) additively.
const CORE_PULL_TABLES = [
  'daily_entries',
  'journal_entries',
  'daily_entry_triggers',
  'daily_entry_symptoms',
  'daily_entry_strategies',
  'wellness_strategies',
] as const;

const callsMatching = (fragment: string): { text: string; values: unknown[] }[] =>
  db.state.calls.filter((c) => c.text.includes(fragment));

describe('sync routes', () => {
  let app: FastifyInstance;
  let patientToken: string;
  let clinicianToken: string;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);
    await app.register(authPlugin);
    await app.register(syncRoutes, { prefix: '/api/v1/sync' });
    await app.ready();

    patientToken = app.jwt.sign({
      sub: IDS.PATIENT, email: 'pat.doe@example.org', role: 'patient', org_id: IDS.ORG,
    });
    clinicianToken = app.jwt.sign({
      sub: IDS.CLINICIAN, email: 'doc@example.org', role: 'clinician', org_id: IDS.ORG,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    db.reset();
  });

  const pull = (query = '', token = patientToken) =>
    app.inject({
      method: 'GET',
      url: `/api/v1/sync/pull${query}`,
      headers: { authorization: `Bearer ${token}` },
    });

  const push = (body: Record<string, unknown>, token = patientToken) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/sync/push',
      headers: { authorization: `Bearer ${token}` },
      payload: body,
    });

  // ---------------------------------------------------------------------------
  // Auth gating
  // ---------------------------------------------------------------------------
  describe('auth gating', () => {
    it('rejects unauthenticated pulls with 401', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/sync/pull' });
      expect(res.statusCode).toBe(401);
    });

    it('denies clinician pulls with 403 FORBIDDEN', async () => {
      const res = await pull('', clinicianToken);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
      // Gating happened before any data access.
      expect(callsMatching('FROM daily_entries de')).toHaveLength(0);
      expect(res.body).not.toContain('changes');
    });

    it('denies clinician pushes with 403 FORBIDDEN', async () => {
      const res = await push({ last_pulled_at: 0, changes: {} }, clinicianToken);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('FORBIDDEN');
      // Nothing was written on behalf of the clinician.
      expect(callsMatching('INSERT INTO daily_entries')).toHaveLength(0);
      expect(callsMatching('INSERT INTO audit_log')).toHaveLength(0);
    });
  });

  // ---------------------------------------------------------------------------
  // GET /sync/pull
  // ---------------------------------------------------------------------------
  describe('GET /sync/pull', () => {
    it('returns a WatermelonDB changeset: created/updated/deleted arrays per core table', async () => {
      const res = await pull('?last_pulled_at=0');

      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(typeof data.timestamp).toBe('number');
      expect(data.timestamp).toBeGreaterThan(0);

      for (const table of CORE_PULL_TABLES) {
        const changes = data.changes[table];
        expect(changes, `changes.${table} present`).toBeDefined();
        expect(Array.isArray(changes.created), `${table}.created is array`).toBe(true);
        expect(Array.isArray(changes.updated), `${table}.updated is array`).toBe(true);
        expect(Array.isArray(changes.deleted), `${table}.deleted is array`).toBe(true);
      }

      const daily = data.changes.daily_entries;
      expect(daily.created).toHaveLength(1);
      expect(daily.created[0]).toMatchObject({
        id: IDS.ENTRY_CREATED,
        server_id: IDS.ENTRY_CREATED,
        entry_date: '2026-07-01',
        mood_score: 6,
        sleep_hours: 7.5,
        exercise_minutes: 20,
      });
      expect(daily.updated[0]?.id).toBe(IDS.ENTRY_UPDATED);
      expect(daily.deleted).toEqual([]); // no soft-delete implemented yet

      expect(data.changes.journal_entries.created[0]?.id).toBe(IDS.JOURNAL);
    });

    it('treats absent/zero last_pulled_at as a full pull since the epoch', async () => {
      const res = await pull(); // no last_pulled_at at all

      expect(res.statusCode).toBe(200);
      const created = callsMatching('de.created_at > $');
      expect(created.length).toBeGreaterThanOrEqual(1);
      // Second value of the created-query is the since-timestamp.
      expect(created[0]!.values[1]).toBe(new Date(0).toISOString());

      // Full pull classifies catalogue rows as created, not updated.
      const strategies = res.json().data.changes.wellness_strategies;
      expect(strategies.created).toHaveLength(1);
      expect(strategies.updated).toHaveLength(0);
    });

    it('incremental pull filters by last_pulled_at and reclassifies catalogues as updated', async () => {
      const lastPulledAt = 1735689600000; // 2025-01-01T00:00:00Z
      const res = await pull(`?last_pulled_at=${lastPulledAt}`);

      expect(res.statusCode).toBe(200);

      // Exclusion of older rows is delegated to SQL: the created-query filters
      // on created_at > since, the updated-query on created_at <= since with a
      // GREATEST(updated_at, …) > since predicate.
      const since = new Date(lastPulledAt).toISOString();
      const created = callsMatching('de.created_at > $');
      const updated = callsMatching('de.created_at <= $');
      expect(created[0]!.values[1]).toBe(since);
      expect(updated[0]!.values[1]).toBe(since);
      expect(updated[0]!.values[2]).toBe(since);
      expect(updated[0]!.text).toContain('GREATEST(');

      const strategies = res.json().data.changes.wellness_strategies;
      expect(strategies.created).toHaveLength(0);
      expect(strategies.updated).toHaveLength(1);
    });

    it('scopes every row query to the patient id from the JWT, never from the client', async () => {
      // A patient_id query param is silently dropped by the querystring schema
      // (additionalProperties: false + AJV removeAdditional).
      const res = await pull(`?last_pulled_at=0&patient_id=${IDS.ATTACKER}`);
      expect(res.statusCode).toBe(200);

      const rowQueries = db.state.calls.filter((c) =>
        ['FROM daily_entries de', 'FROM journal_entries je', 'FROM trigger_logs tl',
          'FROM symptom_logs sl', 'FROM wellness_logs wl'].some((f) => c.text.includes(f)),
      );
      expect(rowQueries.length).toBeGreaterThanOrEqual(10);
      for (const call of rowQueries) {
        expect(call.values[0], call.text).toBe(IDS.PATIENT); // patient filter = JWT sub
        expect(call.values).not.toContain(IDS.ATTACKER);
      }
    });

    it('gates messaging on schema_version: v1–v2 clients get the LEGACY changeset', async () => {
      // The shipped Expo client is at WatermelonDB schema version 2
      // (apps/mobile/db/schema.ts) — its v2 only added daily-entry columns and
      // has NO messaging tables. Sending message_threads/messages keys would
      // inject unknown tables into synchronize() and decrypted PHI into a
      // client that cannot store it. First messaging-capable schema is v3.
      for (const version of ['1', '2']) {
        db.reset();
        const res = await pull(`?last_pulled_at=0&schema_version=${version}`);
        expect(res.statusCode).toBe(200);
        const changes = res.json().data.changes;
        expect(changes.message_threads, `v${version} has no message_threads`).toBeUndefined();
        expect(changes.messages, `v${version} has no messages`).toBeUndefined();
        expect(changes.daily_entries.created).toHaveLength(1);
        // No messaging rows were even queried for a legacy client.
        expect(callsMatching('FROM message_threads')).toHaveLength(0);
      }
    });

    it('treats an absent schema_version as a legacy v1 client (no messaging keys)', async () => {
      const res = await pull('?last_pulled_at=0');
      expect(res.statusCode).toBe(200);
      const changes = res.json().data.changes;
      expect(changes.message_threads).toBeUndefined();
      expect(changes.messages).toBeUndefined();
    });

    it('includes messaging collections for schema_version >= 3 clients', async () => {
      const res = await pull('?last_pulled_at=0&schema_version=3');
      expect(res.statusCode).toBe(200);
      const changes = res.json().data.changes;
      expect(changes.message_threads).toMatchObject({ created: [], updated: [], deleted: [] });
      expect(changes.messages).toMatchObject({ created: [], updated: [], deleted: [] });
      expect(callsMatching('FROM message_threads').length).toBeGreaterThanOrEqual(2);
    });

    it('opens sealed check-in data on pull and never sends ciphertext', async () => {
      const payload = { template_key: 'sleep_check', quick_replies: [{ id: 'same', label: 'Same' }] };
      const sealed = { v: 1, enc: `enc:${IDS.ORG}:${JSON.stringify(payload)}` };
      const row = {
        id: IDS.CLIENT_MSG, thread_id: IDS.THREAD, message_type: 'checkin_prompt',
        body_encrypted: `enc:${IDS.ORG}:How is your sleep?`, organisation_id: IDS.ORG,
      };
      db.state.messages = [
        { ...row, structured_data: sealed },
        { ...row, structured_data: JSON.stringify(sealed) }, // stored double-encoded
        { ...row, message_type: 'text', structured_data: null },
      ];
      const res = await pull('?last_pulled_at=0&schema_version=3');
      expect(res.statusCode).toBe(200);
      const created = res.json().data.changes.messages.created;
      expect(created.map((m: { structured_data: unknown }) => m.structured_data))
        .toEqual([payload, payload, null]);
      expect(created[0].body).toBe('How is your sleep?');
      expect(res.body).not.toContain('enc:');
    });

    it('rejects a non-numeric last_pulled_at with 400', async () => {
      const res = await pull('?last_pulled_at=abc');
      expect(res.statusCode).toBe(400);
    });

    it('delivers trigger/symptom catalogues under the WatermelonDB table keys', async () => {
      // The response schema whitelists the exact table names the mobile client
      // declares (apps/mobile/db/sync.ts): triggers / symptoms /
      // wellness_strategies. A schema/handler key mismatch here silently
      // strips catalogues from every pull (regression pinned 2026-07-03).
      const res = await pull('?last_pulled_at=0');
      expect(res.statusCode).toBe(200);

      expect(callsMatching('FROM trigger_catalogue')).toHaveLength(1);
      expect(callsMatching('FROM symptom_catalogue')).toHaveLength(1);

      const changes = res.json().data.changes;
      expect(changes.triggers.created).toHaveLength(1);
      expect(changes.symptoms.created).toHaveLength(1);
      expect(changes.wellness_strategies.created).toHaveLength(1);
      // The old (wrong) schema keys must not reappear.
      expect(changes.trigger_catalogue).toBeUndefined();
      expect(changes.symptom_catalogue).toBeUndefined();
    });

    it('audits the pull', async () => {
      await pull('?last_pulled_at=0');
      const audits = callsMatching('INSERT INTO audit_log');
      expect(audits).toHaveLength(1);
      expect(audits[0]!.values[4]).toBe('sync_pull'); // resource_type
    });
  });

  // ---------------------------------------------------------------------------
  // POST /sync/push
  // ---------------------------------------------------------------------------
  describe('POST /sync/push', () => {
    const pushedEntry = () => ({
      id: IDS.CLIENT_ENTRY,
      server_id: null,
      patient_id: IDS.ATTACKER, // spoofed on purpose — must be ignored
      entry_date: '2026-07-01',
      mood_score: 4,
      sleep_hours: 7.6,
      exercise_minutes: 30,
      notes: 'pushed from device',
      is_complete: false,
      completion_pct: 40,
      core_complete: true,
      wellness_complete: false,
      triggers_complete: false,
      symptoms_complete: false,
      journal_complete: false,
      submitted_at: null,
    });

    it('applies patient-authored changes using the JWT patient id, not the payload one', async () => {
      const res = await push({
        last_pulled_at: 1735689600000,
        changes: { daily_entries: { created: [pushedEntry()] } },
      });

      // The push 200 schema requires only { success } — requiring `data` made
      // every push 500 after the writes had been applied (pinned 2026-07-03).
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);

      const inserts = callsMatching('INSERT INTO daily_entries');
      expect(inserts).toHaveLength(1);
      expect(inserts[0]!.values[0]).toBe(IDS.CLIENT_ENTRY); // client uuid honoured as id
      expect(inserts[0]!.values[1]).toBe(IDS.PATIENT); // ← from JWT
      expect(inserts[0]!.values[2]).toBe('2026-07-01');
      expect(inserts[0]!.values).not.toContain(IDS.ATTACKER); // spoofed id discarded
    });

    it('derives sleep and exercise logs from the pushed entry', async () => {
      await push({
        last_pulled_at: 0,
        changes: { daily_entries: { created: [pushedEntry()] } },
      });

      const sleep = callsMatching('INSERT INTO sleep_logs');
      expect(sleep).toHaveLength(1);
      // 7.6h → 7h + 36min, snapped to the nearest quarter hour (30).
      expect(sleep[0]!.values[3]).toBe(7);
      expect(sleep[0]!.values[4]).toBe(30);
      expect(sleep[0]!.values[1]).toBe(IDS.PATIENT);

      const exercise = callsMatching('INSERT INTO exercise_logs');
      expect(exercise).toHaveLength(1);
      expect(exercise[0]!.values[3]).toBe(30);
    });

    it('upserts with client-wins semantics (server keeps only submitted_at when client omits it)', async () => {
      // NOTE on "server-wins": push has NO staleness check — last_pulled_at is
      // accepted but never compared against server updated_at. The ON CONFLICT
      // clause overwrites every clinical field with the pushed values; the only
      // server-preserved field is submitted_at (COALESCE). Server-wins conflict
      // resolution therefore happens implicitly at pull time (server rows
      // overwrite local state), not at push time. Documenting actual behavior.
      await push({
        last_pulled_at: 0,
        changes: { daily_entries: { updated: [pushedEntry()] } },
      });

      const insert = callsMatching('INSERT INTO daily_entries')[0]!;
      expect(insert.text).toContain('ON CONFLICT (patient_id, entry_date) DO UPDATE');
      expect(insert.text).toContain(
        'submitted_at = COALESCE(EXCLUDED.submitted_at, daily_entries.submitted_at)',
      );
      expect(insert.text).not.toContain('updated_at >'); // no staleness guard
    });

    it('writes trigger logs only for entries owned by the authenticated patient', async () => {
      await push({
        last_pulled_at: 0,
        changes: {
          daily_entry_triggers: {
            created: [
              { id: null, server_id: null, daily_entry_id: IDS.OWNED_ENTRY,
                trigger_id: IDS.TRIGGER, severity: 3 },
              { id: null, server_id: null, daily_entry_id: IDS.FOREIGN_ENTRY,
                trigger_id: IDS.TRIGGER, severity: 3 },
            ],
          },
        },
      });

      // Ownership was checked against the JWT patient id…
      const lookups = callsMatching('SELECT id, entry_date::TEXT AS entry_date FROM daily_entries');
      expect(lookups.length).toBeGreaterThanOrEqual(2);
      for (const call of lookups) expect(call.values[1]).toBe(IDS.PATIENT);

      // …and only the owned entry produced a trigger log.
      const inserted = callsMatching('INSERT INTO trigger_logs');
      expect(inserted).toHaveLength(1);
      expect(inserted[0]!.values[1]).toBe(IDS.OWNED_ENTRY);
      expect(inserted[0]!.values[2]).toBe(IDS.PATIENT);
    });

    it('creates journal entries owned by the JWT patient', async () => {
      await push({
        last_pulled_at: 0,
        changes: {
          journal_entries: {
            created: [{ id: null, server_id: null, daily_entry_id: IDS.OWNED_ENTRY,
              body: 'note from the phone', word_count: 4, is_shared_with_care_team: false }],
          },
        },
      });

      const inserts = callsMatching('INSERT INTO journal_entries');
      expect(inserts).toHaveLength(1);
      expect(inserts[0]!.text).toContain('shared_with_clinician');
      expect(inserts[0]!.text).not.toContain('is_shared_with_care_team'); // no such column
      expect(inserts[0]!.values.slice(1, 5)).toEqual([
        IDS.PATIENT, IDS.OWNED_ENTRY, '2026-07-01', 'note from the phone',
      ]);
    });

    it('skips an orphan journal entry without failing the rest of the push', async () => {
      const res = await push({
        last_pulled_at: 0,
        changes: {
          journal_entries: { created: [{ id: null, server_id: null, daily_entry_id: null, body: 'x' }] },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(callsMatching('INSERT INTO journal_entries')).toHaveLength(0);
    });

    it('updates journal entries scoped to the JWT patient (WHERE id AND patient_id)', async () => {
      await push({
        last_pulled_at: 0,
        changes: {
          journal_entries: {
            updated: [{ id: IDS.JOURNAL, server_id: IDS.JOURNAL, daily_entry_id: null,
              body: 'edited body', word_count: 2, is_shared_with_care_team: true }],
          },
        },
      });

      const updates = callsMatching('UPDATE journal_entries');
      expect(updates).toHaveLength(1);
      expect(updates[0]!.text).toContain('WHERE id = $ AND patient_id = $');
      expect(updates[0]!.values.at(-2)).toBe(IDS.JOURNAL);
      expect(updates[0]!.values.at(-1)).toBe(IDS.PATIENT); // ← from JWT, not payload
    });

    it('audits the push', async () => {
      await push({ last_pulled_at: 0, changes: {} });
      const audits = callsMatching('INSERT INTO audit_log');
      expect(audits).toHaveLength(1);
      expect(audits[0]!.values[4]).toBe('sync_push');
    });

    it('preserves the client UUID message id and makes message + alert writes atomic', async () => {
      const res = await push({
        last_pulled_at: 0,
        changes: {
          messages: {
            created: [{
              id: IDS.CLIENT_MSG,
              thread_id: IDS.THREAD,
              body: 'I want to hurt myself', // trips the crisis-language screen
              message_type: 'text',
            }],
          },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);

      const inserts = callsMatching('INSERT INTO messages');
      expect(inserts).toHaveLength(1);
      // Client UUID honoured as the row id (mirrors the daily_entries convention).
      expect(inserts[0]!.text).toContain('COALESCE($::UUID, gen_random_uuid())');
      expect(inserts[0]!.values[0]).toBe(IDS.CLIENT_MSG);

      // The message INSERT, last_message_at UPDATE, and crisis clinical_alert
      // INSERT all run inside one transaction — a crisis-flagged message can
      // never persist without its alert.
      const seq = db.state.calls.map((c) => c.text);
      const begin = seq.indexOf('BEGIN');
      const commit = seq.indexOf('COMMIT');
      expect(begin).toBeGreaterThanOrEqual(0);
      expect(commit).toBeGreaterThan(begin);
      for (const fragment of [
        'INSERT INTO messages', 'UPDATE message_threads', 'INSERT INTO clinical_alerts',
      ]) {
        const idx = seq.findIndex((t) => t.includes(fragment));
        expect(idx, `${fragment} inside the transaction`).toBeGreaterThan(begin);
        expect(idx, `${fragment} inside the transaction`).toBeLessThan(commit);
      }
    });

    describe('offline replies to check-in prompts', () => {
      const PROMPT_ID = '77777777-7777-4777-8777-777777777777';
      const link = { prompt_message_id: PROMPT_ID, quick_reply_id: 'worse' };
      const offlineReply = (body: string, structured_data: unknown, message_type = 'checkin_response') =>
        push({
          last_pulled_at: 0,
          changes: {
            messages: {
              created: [{ id: IDS.CLIENT_MSG, thread_id: IDS.THREAD, body, message_type, structured_data }],
            },
          },
        });
      const inserted = () => callsMatching('INSERT INTO messages')[0]!.values;

      beforeEach(() => {
        const payload = { template_key: 'sleep_check', quick_replies: [{ id: 'worse', label: 'Worse' }] };
        db.state.prompts = [{
          id: PROMPT_ID, message_type: 'checkin_prompt',
          structured_data: { v: 1, enc: `enc:${IDS.ORG}:${JSON.stringify(payload)}` },
        }];
      });

      it.each([
        ['an object', link],
        ['a JSON string', JSON.stringify(link)],
        ['extra synced fields', { ...link, quick_reply_label: 'Worse' }],
      ])('keeps the prompt link, sealed, when sent as %s', async (_name, structured) => {
        expect((await offlineReply('Up at 3am', structured)).statusCode).toBe(200);
        expect(inserted()[5]).toBe(`enc:${IDS.ORG}:Worse\n\nUp at 3am`);
        const stored = JSON.parse(inserted()[6] as string);
        expect(Object.keys(stored).sort()).toEqual(['enc', 'v']);
        expect(stored.enc).toContain(PROMPT_ID);
        expect(callsMatching("message_type = 'checkin_prompt'")[0]!.values)
          .toEqual([PROMPT_ID, IDS.THREAD]);
      });

      it.each([
        ['malformed', { anything: 'private text' }],
        ['not an offered option', { ...link, quick_reply_id: 'nope' }],
        ['missing', undefined],
      ])('still delivers the text when the link is %s', async (_name, structured) => {
        expect((await offlineReply('Up at 3am', structured)).statusCode).toBe(200);
        expect(inserted()[5]).toBe(`enc:${IDS.ORG}:Up at 3am`);
        expect(inserted()[6]).toBeNull();
      });

      it('never stores structured data on other message types', async () => {
        await offlineReply('hi', { note: 'private text' }, 'text');
        expect(inserted()[6]).toBeNull();
      });

      it('raises a crisis alert for the note', async () => {
        await offlineReply('I want to hurt myself', link);
        expect(callsMatching('INSERT INTO clinical_alerts')).toHaveLength(1);
      });
    });

    it('drops (but never fails on) messaging rows with non-UUID client ids', async () => {
      // WatermelonDB's default id generator is a nanoid-style string; the push
      // path cannot map those (v3 clients must setGenerator → crypto.randomUUID).
      const res = await push({
        last_pulled_at: 0,
        changes: {
          message_threads: { created: [{ id: 'wdb-local-thread', subject: 'Hi' }] },
          messages: {
            created: [{ id: 'wdb-local-msg', thread_id: 'wdb-local-thread', body: 'hello' }],
          },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
      expect(callsMatching('INSERT INTO message_threads')).toHaveLength(0);
      expect(callsMatching('INSERT INTO messages')).toHaveLength(0);
    });
  });
});
