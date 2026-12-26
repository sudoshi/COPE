// =============================================================================
// COPE API — Daily Entry Three-Gear Adaptive, Atomic & Idempotent Route Tests
// Covers Wave 1.1 backend contract requirements:
//   * Heavy Day requires no scores, fabricates no mood/safety, core_complete=false
//   * Quick + Full domains including sleep_quality, sleep_latency_minutes,
//     energy_score, feeling_codes, body_region_codes, body_all_over, triggers
//   * Omit = preserve, explicit null / [] = clear allowed values
//   * Lost ACK idempotent replay on save AND submit via client_mutation_id
//   * Heavy Day -> Full upgrade same day
//   * 409 revision conflict returning canonical state
//   * Account ownership isolation / account switch safety
//   * Patient-local IANA timezone & DST boundary on /today
//   * Legacy payload compatibility
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

interface StoredEntry {
  id: string;
  patient_id: string;
  entry_date: string;
  check_in_mode: 'heavy_day' | 'quick' | 'full';
  revision: number;
  last_client_mutation_id: string | null;
  last_submit_mutation_id: string | null;
  mood: number | null;
  coping: number | null;
  completion_pct: number;
  core_complete: boolean;
  wellness_complete: boolean;
  triggers_complete: boolean;
  symptoms_complete: boolean;
  journal_complete: boolean;
  started_at: string;
  last_saved_at: string;
  submitted_at: string | null;
  notes: string | null;
  energy_score: number | null;
  feeling_codes: string[];
  body_region_codes: string[];
  body_all_over: boolean | null;
  mania_score: number | null;
  racing_thoughts: boolean | null;
  decreased_sleep_need: boolean | null;
  anxiety_score: number | null;
  somatic_anxiety: boolean | null;
  anhedonia_score: number | null;
  suicidal_ideation: number | null;
  social_score: number | null;
  social_avoidance: boolean | null;
  cognitive_score: number | null;
  brain_fog: boolean | null;
  stress_score: number | null;
  substance_use: string | null;
  substance_quantity: number | null;
  appetite_score: number | null;
  life_event_note: string | null;
}

interface StoredSleep {
  daily_entry_id: string;
  patient_id: string;
  entry_date: string;
  hours: number;
  minutes: number;
  quality: number | null;
  sleep_onset_mins: number | null;
}

interface StoredTrigger {
  daily_entry_id: string;
  patient_id: string;
  trigger_id: string;
  severity: number;
  is_active: boolean;
}

const rulesAddSpy = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../../workers/rules-engine.js', () => ({
  rulesQueue: { add: rulesAddSpy },
}));

const store = vi.hoisted(() => {
  const entries = new Map<string, StoredEntry>();
  const sleeps = new Map<string, StoredSleep>();
  const triggers = new Map<string, StoredTrigger[]>();
  const patientTimezones = new Map<string, string>();
  let idSeq = 1;

  function reset() {
    entries.clear();
    sleeps.clear();
    triggers.clear();
    patientTimezones.clear();
    idSeq = 1;
  }

  function joinEntry(e: StoredEntry) {
    const sl = sleeps.get(e.id);
    return {
      ...e,
      sleep_hours_int: sl ? sl.hours : null,
      sleep_minutes: sl ? sl.minutes : null,
      sleep_total_minutes: sl ? sl.hours * 60 + sl.minutes : null,
      sleep_quality: sl ? sl.quality : null,
      sleep_latency_minutes: sl ? sl.sleep_onset_mins : null,
      exercise_minutes: null,
      exercise_type: null,
    };
  }

  function execute(text: string, vals: unknown[]): unknown[] {
    if (/SELECT timezone FROM patients/.test(text)) {
      const pid = vals[0] as string;
      const tz = patientTimezones.get(pid);
      return tz ? [{ timezone: tz }] : [];
    }

    if (/SELECT id FROM daily_entries WHERE patient_id = \$\? AND LOWER\(last_client_mutation_id::text\) = \$\?/.test(text)) {
      const [pid, mutId] = vals as [string, string];
      const found = [...entries.values()].find(
        (e) => e.patient_id === pid && e.last_client_mutation_id?.toLowerCase() === mutId.toLowerCase(),
      );
      return found ? [{ id: found.id }] : [];
    }

    if (/SELECT id FROM daily_entries WHERE patient_id = \$\? AND entry_date = \$\?/.test(text)) {
      const [pid, date] = vals as [string, string];
      const found = [...entries.values()].find((e) => e.patient_id === pid && e.entry_date === date);
      return found ? [{ id: found.id }] : [];
    }

    if (/SELECT de\.id, de\.patient_id/.test(text) && /WHERE de\.id = \$\? AND de\.patient_id = \$\?/.test(text)) {
      const [id, pid] = vals as [string, string];
      const e = entries.get(id);
      return e && e.patient_id === pid ? [joinEntry(e)] : [];
    }

    if (/SELECT de\.id, de\.patient_id/.test(text) && /WHERE de\.patient_id = \$\? AND de\.entry_date = \$\?/.test(text)) {
      const [pid, date] = vals as [string, string];
      const e = [...entries.values()].find((row) => row.patient_id === pid && row.entry_date === date);
      return e ? [joinEntry(e)] : [];
    }

    if (/INSERT INTO daily_entries/.test(text)) {
      const id = `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;
      const now = new Date().toISOString();
      const row: StoredEntry = {
        id,
        patient_id: vals[0] as string,
        entry_date: vals[1] as string,
        check_in_mode: vals[2] as StoredEntry['check_in_mode'],
        revision: vals[3] as number,
        last_client_mutation_id: vals[4] as string | null,
        last_submit_mutation_id: null,
        mood: vals[5] as number | null,
        notes: vals[6] as string | null,
        coping: vals[7] as number | null,
        core_complete: vals[8] as boolean,
        energy_score: vals[9] as number | null,
        feeling_codes: (vals[10] as string[]) ?? [],
        body_region_codes: (vals[11] as string[]) ?? [],
        body_all_over: vals[12] as boolean | null,
        mania_score: vals[13] as number | null,
        racing_thoughts: vals[14] as boolean | null,
        decreased_sleep_need: vals[15] as boolean | null,
        anxiety_score: vals[16] as number | null,
        somatic_anxiety: vals[17] as boolean | null,
        anhedonia_score: vals[18] as number | null,
        suicidal_ideation: vals[19] as number | null,
        social_score: vals[20] as number | null,
        social_avoidance: vals[21] as boolean | null,
        cognitive_score: vals[22] as number | null,
        brain_fog: vals[23] as boolean | null,
        stress_score: vals[24] as number | null,
        substance_use: vals[25] as string | null,
        substance_quantity: vals[26] as number | null,
        appetite_score: vals[27] as number | null,
        life_event_note: vals[28] as string | null,
        completion_pct: 0,
        wellness_complete: false,
        triggers_complete: false,
        symptoms_complete: false,
        journal_complete: false,
        started_at: now,
        last_saved_at: now,
        submitted_at: null,
      };
      entries.set(id, row);
      return [{ id }];
    }

    if (/UPDATE daily_entries SET check_in_mode/.test(text)) {
      const id = vals[26] as string;
      const pid = vals[27] as string;
      const e = entries.get(id);
      if (!e || e.patient_id !== pid) return [];
      e.check_in_mode = vals[0] as StoredEntry['check_in_mode'];
      e.revision = vals[1] as number;
      e.last_client_mutation_id = vals[2] as string | null;
      e.last_submit_mutation_id = null;
      e.mood = vals[3] as number | null;
      e.notes = vals[4] as string | null;
      e.core_complete = vals[5] as boolean;
      e.energy_score = vals[6] as number | null;
      e.feeling_codes = (vals[7] as string[]) ?? [];
      e.body_region_codes = (vals[8] as string[]) ?? [];
      e.body_all_over = vals[9] as boolean | null;
      e.mania_score = vals[10] as number | null;
      e.racing_thoughts = vals[11] as boolean | null;
      e.decreased_sleep_need = vals[12] as boolean | null;
      e.anxiety_score = vals[13] as number | null;
      e.somatic_anxiety = vals[14] as boolean | null;
      e.anhedonia_score = vals[15] as number | null;
      e.suicidal_ideation = vals[16] as number | null;
      e.social_score = vals[17] as number | null;
      e.social_avoidance = vals[18] as boolean | null;
      e.cognitive_score = vals[19] as number | null;
      e.brain_fog = vals[20] as boolean | null;
      e.stress_score = vals[21] as number | null;
      e.substance_use = vals[22] as string | null;
      e.substance_quantity = vals[23] as number | null;
      e.appetite_score = vals[24] as number | null;
      e.life_event_note = vals[25] as string | null;
      e.last_saved_at = new Date().toISOString();
      return [{ id }];
    }

    if (/DELETE FROM sleep_logs/.test(text)) {
      const [id] = vals as [string];
      sleeps.delete(id);
      return [];
    }

    if (/INSERT INTO sleep_logs/.test(text)) {
      const [id, pid, date, hours, minutes, quality, onset] = vals as [
        string, string, string, number, number, number | null, number | null,
      ];
      sleeps.set(id, {
        daily_entry_id: id,
        patient_id: pid,
        entry_date: date,
        hours,
        minutes,
        quality,
        sleep_onset_mins: onset,
      });
      return [];
    }

    if (/DELETE FROM trigger_logs/.test(text)) {
      triggers.set(vals[0] as string, []);
      return [];
    }

    if (/INSERT INTO trigger_logs/.test(text)) {
      const [entryId, pid, triggerId, _date, severity] = vals as [string, string, string, string, number];
      const list = triggers.get(entryId) ?? [];
      list.push({ daily_entry_id: entryId, patient_id: pid, trigger_id: triggerId, severity, is_active: true });
      triggers.set(entryId, list);
      return [];
    }

    if (/UPDATE daily_entries SET triggers_complete/.test(text)) {
      const [flag, id] = vals as [boolean, string];
      const e = entries.get(id);
      if (e) e.triggers_complete = flag;
      return [];
    }

    if (/FROM trigger_logs tl/.test(text)) {
      const [entryId, pid] = vals as [string, string];
      return (triggers.get(entryId) ?? [])
        .filter((t) => t.patient_id === pid)
        .map((t) => ({ trigger_id: t.trigger_id, severity: t.severity, is_active: t.is_active, trigger_name: 'Work' }));
    }

    if (/SELECT id, revision, submitted_at, last_submit_mutation_id FROM daily_entries/.test(text)) {
      const [id, pid] = vals as [string, string];
      const e = entries.get(id);
      return e && e.patient_id === pid
        ? [{ id: e.id, revision: e.revision, submitted_at: e.submitted_at, last_submit_mutation_id: e.last_submit_mutation_id }]
        : [];
    }

    if (/UPDATE daily_entries SET submitted_at/.test(text)) {
      const [mutId, id, pid] = vals as [string | null, string, string];
      const e = entries.get(id);
      if (e && e.patient_id === pid) {
        if (!e.submitted_at) e.submitted_at = new Date().toISOString();
        e.last_saved_at = new Date().toISOString();
        if (mutId) e.last_submit_mutation_id = mutId;
      }
      return [];
    }

    return [];
  }

  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('$?').replace(/\s+/g, ' ').trim();
    return {
      then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) =>
        Promise.resolve(execute(text, values)).then(resolve, reject),
    };
  };
  (sqlFake as unknown as { begin: unknown }).begin = (cb: (tx: typeof sqlFake) => Promise<unknown>) =>
    Promise.resolve(cb(sqlFake));

  return { entries, sleeps, triggers, patientTimezones, reset, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: store.sqlFake }));

import dailyEntryRoutes, { formatDateInTimezone } from './index.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_A = '11111111-1111-4111-8111-111111111111';
const PATIENT_B = '22222222-2222-4222-8222-222222222222';
const TRIGGER_1 = '33333333-3333-4333-8333-333333333333';
const MUT_1 = '44444444-4444-4444-8444-444444444444';
const MUT_2 = '55555555-5555-4555-8555-555555555555';
const SUBMIT_MUT = '66666666-6666-4666-8666-666666666666';

async function buildApp(patientId: string): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (req: FastifyRequest) => {
    req.user = {
      sub: patientId,
      role: 'patient',
      org_id: ORG_ID,
      email: 'patient@example.com',
    } as JwtPayload;
  });
  await app.register(dailyEntryRoutes, { prefix: '/api/v1/daily-entries' });
  await app.ready();
  return app;
}

describe('dailyEntryRoutes (Wave 1.1 Three-Gear Contract)', () => {
  beforeEach(() => {
    store.reset();
    rulesAddSpy.mockClear();
  });

  it('supports Heavy Day with no scores, no fabricated mood/safety, and core_complete=false', async () => {
    const app = await buildApp(PATIENT_A);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'heavy_day',
        client_mutation_id: MUT_1,
      },
    });

    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data.check_in_mode).toBe('heavy_day');
    expect(data.mood).toBeNull();
    expect(data.mood_score).toBeNull();
    expect(data.suicidal_ideation).toBeNull();
    expect(data.core_complete).toBe(false);
    expect(data.revision).toBe(1);
    expect(rulesAddSpy).toHaveBeenCalledTimes(1);
  });

  it('dedupes lost ACK replay on both save and submit without bumping revision', async () => {
    const app = await buildApp(PATIENT_A);
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        client_mutation_id: MUT_1,
        mood_score: 6,
        anxiety_score: 4,
        sleep_hours: 7.25,
      },
    });
    expect(first.statusCode).toBe(201);
    const entryId = first.json().data.id;

    // Replay exact same save mutation after simulated lost ACK
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        client_mutation_id: MUT_1,
        mood_score: 6,
        anxiety_score: 4,
        sleep_hours: 7.25,
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data.id).toBe(entryId);
    expect(replay.json().data.revision).toBe(1);
    expect(rulesAddSpy).toHaveBeenCalledTimes(1);

    // Submit & replay submit after lost ACK
    const sub1 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/daily-entries/${entryId}/submit`,
      payload: { client_mutation_id: SUBMIT_MUT, base_revision: 1 },
    });
    expect(sub1.statusCode).toBe(200);
    const submittedAt = sub1.json().data.submitted_at;
    expect(submittedAt).toBeTruthy();

    const sub2 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/daily-entries/${entryId}/submit`,
      payload: { client_mutation_id: SUBMIT_MUT, base_revision: 1 },
    });
    expect(sub2.statusCode).toBe(200);
    expect(sub2.json().data.submitted_at).toBe(submittedAt);
  });

  it('upgrades heavy_day -> full same day, persists sleep_quality/latency/feelings/body/triggers, and supports omit=preserve vs explicit null/[]=clear', async () => {
    const app = await buildApp(PATIENT_A);

    // 1. Morning Heavy Day
    const heavy = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: { entry_date: '2026-12-26', check_in_mode: 'heavy_day' },
    });
    expect(heavy.statusCode).toBe(201);
    expect(heavy.json().data.revision).toBe(1);

    // 2. Evening upgrade to Full check-in
    const full = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'full',
        base_revision: 1,
        mood_score: 5,
        anxiety_score: 7,
        sleep_hours: 6.5,
        sleep_quality: 4,
        sleep_latency_minutes: 35,
        energy_score: 3,
        anhedonia_score: 6,
        mania_score: 2,
        racing_thoughts: false,
        decreased_sleep_need: false,
        somatic_anxiety: true,
        feeling_codes: ['heavy', 'on_edge'],
        body_region_codes: ['chest', 'head'],
        body_all_over: false,
        triggers: [{ trigger_id: TRIGGER_1, severity: 7 }],
        suicidal_ideation: 0,
        notes: 'Hard morning, steadier evening',
      },
    });
    expect(full.statusCode).toBe(201);
    const fullData = full.json().data;
    expect(fullData.revision).toBe(2);
    expect(fullData.core_complete).toBe(true);
    expect(fullData.sleep_hours).toBe(6.5);
    expect(fullData.sleep_quality).toBe(4);
    expect(fullData.sleep_latency_minutes).toBe(35);
    expect(fullData.energy_score).toBe(3);
    expect(fullData.feeling_codes).toEqual(['heavy', 'on_edge']);
    expect(fullData.body_region_codes).toEqual(['chest', 'head']);
    expect(fullData.triggers).toHaveLength(1);

    // 3. Omit preserves sleep_quality/feelings, while explicit null/[] clears notes and triggers
    const cleared = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'full',
        base_revision: 2,
        notes: null,
        triggers: [],
      },
    });
    expect(cleared.statusCode).toBe(201);
    const clearedData = cleared.json().data;
    expect(clearedData.revision).toBe(3);
    expect(clearedData.notes).toBeNull();
    expect(clearedData.triggers).toEqual([]);
    expect(clearedData.sleep_quality).toBe(4);
    expect(clearedData.feeling_codes).toEqual(['heavy', 'on_edge']);
  });

  it('returns 409 + canonical state on revision conflict for both save and submit', async () => {
    const app = await buildApp(PATIENT_A);
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: { entry_date: '2026-12-26', check_in_mode: 'quick', mood_score: 7 },
    });
    const entryId = created.json().data.id;

    // Bump to revision 2
    await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: { entry_date: '2026-12-26', check_in_mode: 'quick', base_revision: 1, mood_score: 8 },
    });

    // Stale save with base_revision=1 -> 409 + canonical
    const staleSave = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        client_mutation_id: MUT_2,
        base_revision: 1,
        mood_score: 3,
      },
    });
    expect(staleSave.statusCode).toBe(409);
    expect(staleSave.json().error.canonical.revision).toBe(2);
    expect(staleSave.json().error.canonical.mood_score).toBe(8);

    // Stale submit with base_revision=1 -> 409 + canonical
    const staleSubmit = await app.inject({
      method: 'PATCH',
      url: `/api/v1/daily-entries/${entryId}/submit`,
      payload: { base_revision: 1 },
    });
    expect(staleSubmit.statusCode).toBe(409);
    expect(staleSubmit.json().error.canonical.revision).toBe(2);
  });

  it('isolates accounts strictly on read, write, and submit (account switch safety)', async () => {
    const appA = await buildApp(PATIENT_A);
    const appB = await buildApp(PATIENT_B);

    const createdA = await appA.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: { entry_date: '2026-12-26', check_in_mode: 'quick', mood_score: 7 },
    });
    const entryIdA = createdA.json().data.id;

    expect((await appB.inject({ method: 'GET', url: `/api/v1/daily-entries/${entryIdA}` })).statusCode).toBe(404);
    expect((await appB.inject({ method: 'GET', url: '/api/v1/daily-entries/date/2026-12-26' })).statusCode).toBe(404);
    expect((await appB.inject({ method: 'PATCH', url: `/api/v1/daily-entries/${entryIdA}/submit` })).statusCode).toBe(404);
  });

  it('computes patient-local IANA date across UTC midnight and DST transitions', async () => {
    // 2026-03-08 02:30 AM EDT = 06:30 UTC (US spring-forward day);
    // 2026-03-08 03:30 UTC is still 2026-03-07 22:30 EST in America/New_York!
    expect(formatDateInTimezone('America/New_York', new Date('2026-03-08T03:30:00Z'))).toBe('2026-03-07');
    expect(formatDateInTimezone('America/New_York', new Date('2026-03-08T07:30:00Z'))).toBe('2026-03-08');
    // Fall-back DST day: 2026-11-01 04:30 UTC = 2026-11-01 00:30 EDT in New York,
    // still 2026-10-31 21:30 PDT in America/Los_Angeles
    expect(formatDateInTimezone('America/Los_Angeles', new Date('2026-11-01T04:30:00Z'))).toBe('2026-10-31');

    // Verify GET /today uses patient's IANA timezone
    store.patientTimezones.set(PATIENT_A, 'Pacific/Honolulu');
    const localToday = formatDateInTimezone('Pacific/Honolulu');
    const app = await buildApp(PATIENT_A);
    await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: { entry_date: localToday, check_in_mode: 'quick', mood_score: 8 },
    });

    const todayRes = await app.inject({ method: 'GET', url: '/api/v1/daily-entries/today' });
    expect(todayRes.statusCode).toBe(200);
    expect(todayRes.json().data.entry_date).toBe(localToday);
    expect(todayRes.json().data.mood_score).toBe(8);
  });

  it('preserves legacy payloads without check_in_mode while enforcing quarter-hour sleep', async () => {
    const app = await buildApp(PATIENT_A);
    const legacy = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-25',
        mood_score: 7,
        sleep_hours: 7.5,
      },
    });
    expect(legacy.statusCode).toBe(201);
    expect(legacy.json().data.check_in_mode).toBe('quick');
    expect(legacy.json().data.core_complete).toBe(true);

    // Non-quarter-hour sleep rejected cleanly (400 AJV or 422 Zod)
    const badSleep = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-25',
        check_in_mode: 'quick',
        mood_score: 7,
        sleep_hours: 7.1,
      },
    });
    expect([400, 422]).toContain(badSleep.statusCode);
  });

  it('enforces create-only base_revision=0, normalizes uppercase UUID replay, and clears stale submit id on revision bump while preserving submitted_at', async () => {
    const app = await buildApp(PATIENT_A);

    // First writer with base_revision: 0 succeeds (using uppercase Swift UUID)
    const upperMut = MUT_1.toUpperCase();
    const upperSubmitMut = SUBMIT_MUT.toUpperCase();
    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 0,
        client_mutation_id: upperMut,
        mood_score: 7,
      },
    });
    expect(first.statusCode).toBe(201);
    const entryId = first.json().data.id;

    // Replay with lowercase UUID dedupes cleanly
    const replayLower = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 0,
        client_mutation_id: MUT_1.toLowerCase(),
        mood_score: 7,
      },
    });
    expect(replayLower.statusCode).toBe(200);
    expect(replayLower.json().data.revision).toBe(1);

    // Concurrent second first-writer with base_revision: 0 and different mutation id gets 409 + canonical
    const concurrentFirst = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 0,
        client_mutation_id: MUT_2,
        mood_score: 4,
      },
    });
    expect(concurrentFirst.statusCode).toBe(409);
    expect(concurrentFirst.json().error.canonical.revision).toBe(1);

    // Submit with uppercase UUID and replay with lowercase UUID
    const sub1 = await app.inject({
      method: 'PATCH',
      url: `/api/v1/daily-entries/${entryId}/submit`,
      payload: { client_mutation_id: upperSubmitMut, base_revision: 1 },
    });
    expect(sub1.statusCode).toBe(200);
    const submittedAt = sub1.json().data.submitted_at;
    expect(submittedAt).toBeTruthy();

    const subReplay = await app.inject({
      method: 'PATCH',
      url: `/api/v1/daily-entries/${entryId}/submit`,
      payload: { client_mutation_id: SUBMIT_MUT.toLowerCase(), base_revision: 1 },
    });
    expect(subReplay.statusCode).toBe(200);

    // Subsequent revision update preserves submitted_at and clears stale last_submit_mutation_id
    const rev2 = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 1,
        mood_score: 8,
      },
    });
    expect(rev2.statusCode).toBe(201);
    expect(rev2.json().data.revision).toBe(2);
    expect(rev2.json().data.submitted_at).toBe(submittedAt);
    expect(store.entries.get(entryId)?.last_submit_mutation_id).toBeNull();
  });

  it('supports AM sleep-only quick check-in followed by PM mood+anxiety omitting sleep via base_revision', async () => {
    const app = await buildApp(PATIENT_A);

    // AM: quick sleep-only (no mood_score)
    const am = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 0,
        sleep_hours: 7.5,
        sleep_quality: 4,
      },
    });
    expect(am.statusCode).toBe(201);
    const amData = am.json().data;
    expect(amData.revision).toBe(1);
    expect(amData.mood_score).toBeNull();
    expect(amData.sleep_hours).toBe(7.5);
    expect(amData.sleep_quality).toBe(4);
    expect(amData.core_complete).toBe(false);

    // PM: quick mood + anxiety omitting sleep_hours/sleep_quality via base_revision: 1
    const pm = await app.inject({
      method: 'POST',
      url: '/api/v1/daily-entries',
      payload: {
        entry_date: '2026-12-26',
        check_in_mode: 'quick',
        base_revision: 1,
        mood_score: 7,
        anxiety_score: 4,
      },
    });
    expect(pm.statusCode).toBe(201);
    const pmData = pm.json().data;
    expect(pmData.id).toBe(amData.id);
    expect(pmData.revision).toBe(2);
    expect(pmData.mood_score).toBe(7);
    expect(pmData.anxiety_score).toBe(4);
    expect(pmData.sleep_hours).toBe(7.5);
    expect(pmData.sleep_quality).toBe(4);
    expect(pmData.core_complete).toBe(true);
  });
});
