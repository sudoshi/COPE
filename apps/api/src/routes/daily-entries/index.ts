// =============================================================================
// COPE API — Daily entry routes (Three-Gear Adaptive, Atomic & Idempotent)
// POST  /api/v1/daily-entries             — atomic upsert (heavy_day|quick|full)
// GET   /api/v1/daily-entries             — list patient's entries (history)
// GET   /api/v1/daily-entries/today       — canonical today's entry (patient TZ)
// GET   /api/v1/daily-entries/date/:date  — canonical entry by YYYY-MM-DD
// GET   /api/v1/daily-entries/:id         — single canonical entry detail
// PATCH /api/v1/daily-entries/:id/submit  — idempotent finalize / submit
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  CreateDailyEntrySchema,
  PaginationSchema,
  UuidSchema,
  IsoDateSchema,
  type CheckInMode,
} from '@cope/shared';
import { rulesQueue } from '../../workers/rules-engine.js';
import {
  createDailyEntryRouteSchema,
  getDailyEntryByDateRouteSchema,
  getTodayDailyEntryRouteSchema,
  submitDailyEntryRouteSchema,
} from '../mobile-openapi-schemas.js';

const SubmitBodySchema = z.object({
  client_mutation_id: UuidSchema.optional(),
  base_revision: z.number().int().min(1).nullable().optional(),
}).strict().nullable().optional();

function normalizeUuid(value: string | null | undefined): string | null {
  return value ? value.trim().toLowerCase() : null;
}

const FALLBACK_TIMEZONE = 'America/New_York';

/**
 * Formats `now` as YYYY-MM-DD in the patient's IANA timezone, handling DST
 * transitions accurately without shifting near UTC midnight.
 */
export function formatDateInTimezone(timezone: string | null | undefined, now: Date = new Date()): string {
  const tz = timezone && timezone.trim().length > 0 ? timezone : FALLBACK_TIMEZONE;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    // Fall back to default timezone if an unexpected string exists in legacy rows
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: FALLBACK_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

interface DailyEntryFullRow {
  id: string;
  patient_id: string;
  entry_date: string;
  check_in_mode: CheckInMode | null;
  revision: number | null;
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
  started_at: string | null;
  last_saved_at: string | null;
  submitted_at: string | null;
  notes: string | null;
  energy_score: number | null;
  feeling_codes: string[] | null;
  body_region_codes: string[] | null;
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
  sleep_hours_int: number | null;
  sleep_minutes: number | null;
  sleep_total_minutes: number | null;
  sleep_quality: number | null;
  sleep_latency_minutes: number | null;
  exercise_minutes: number | null;
  exercise_type: string | null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function splitSleepHours(sleepHours: number): { hours: number; minutes: number } {
  const totalQuarterHours = Math.round(sleepHours * 4);
  const clamped = Math.max(0, Math.min(24 * 4, totalQuarterHours));
  const hours = Math.floor(clamped / 4);
  const minutes = (clamped % 4) * 15;
  return { hours, minutes };
}

function computeSleepHours(row: DailyEntryFullRow): number | null {
  if (row.sleep_hours_int == null && row.sleep_minutes == null && row.sleep_total_minutes == null) {
    return null;
  }
  const totalMins =
    row.sleep_total_minutes != null
      ? row.sleep_total_minutes
      : (row.sleep_hours_int ?? 0) * 60 + (row.sleep_minutes ?? 0);
  return Math.round((totalMins / 60) * 100) / 100;
}

async function fetchCanonicalDailyEntry(
  dbClient: typeof sql,
  patientId: string,
  entryId: string,
) {
  const [row] = await dbClient<DailyEntryFullRow[]>`
    SELECT de.id, de.patient_id, de.entry_date, de.check_in_mode, de.revision,
           de.last_client_mutation_id, de.last_submit_mutation_id,
           de.mood, de.coping, de.completion_pct, de.core_complete,
           de.wellness_complete, de.triggers_complete, de.symptoms_complete, de.journal_complete,
           de.started_at, de.last_saved_at, de.submitted_at, de.notes,
           de.energy_score, de.feeling_codes, de.body_region_codes, de.body_all_over,
           de.mania_score, de.racing_thoughts, de.decreased_sleep_need,
           de.anxiety_score, de.somatic_anxiety, de.anhedonia_score, de.suicidal_ideation,
           de.social_score, de.social_avoidance, de.cognitive_score, de.brain_fog,
           de.stress_score, de.substance_use, de.substance_quantity,
           de.appetite_score, de.life_event_note,
           sl.hours AS sleep_hours_int, sl.minutes AS sleep_minutes,
           sl.total_minutes AS sleep_total_minutes, sl.quality AS sleep_quality,
           sl.sleep_onset_mins AS sleep_latency_minutes,
           el.duration_minutes AS exercise_minutes, el.exercise_type
    FROM daily_entries de
    LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
    LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
    WHERE de.id = ${entryId}
      AND de.patient_id = ${patientId}
    LIMIT 1
  `;

  if (!row) return null;

  const [triggers, symptoms, strategies] = await Promise.all([
    dbClient`
      SELECT tl.trigger_id, tl.severity, tl.is_active, tc.name AS trigger_name
      FROM trigger_logs tl
      LEFT JOIN trigger_catalogue tc ON tc.id = tl.trigger_id
      WHERE tl.daily_entry_id = ${entryId}
        AND tl.patient_id = ${patientId}
      ORDER BY tl.trigger_id ASC
    `,
    dbClient`
      SELECT sl.symptom_id, sl.intensity AS severity, sl.is_present,
             sc.name AS symptom_name, sc.is_safety_symptom
      FROM symptom_logs sl
      LEFT JOIN symptom_catalogue sc ON sc.id = sl.symptom_id
      WHERE sl.daily_entry_id = ${entryId}
        AND sl.patient_id = ${patientId}
      ORDER BY sl.symptom_id ASC
    `,
    dbClient`
      SELECT wl.strategy_id, wl.state, ws.name AS strategy_name
      FROM wellness_logs wl
      LEFT JOIN wellness_strategies ws ON ws.id = wl.strategy_id
      WHERE wl.daily_entry_id = ${entryId}
        AND wl.patient_id = ${patientId}
      ORDER BY wl.strategy_id ASC
    `,
  ]);

  return {
    id: row.id,
    entry_date: typeof row.entry_date === 'string' ? row.entry_date.slice(0, 10) : String(row.entry_date),
    check_in_mode: row.check_in_mode ?? 'quick',
    revision: row.revision ?? 1,
    last_saved_at: row.last_saved_at,
    submitted_at: row.submitted_at,
    core_complete: Boolean(row.core_complete),
    wellness_complete: Boolean(row.wellness_complete),
    triggers_complete: Boolean(row.triggers_complete),
    symptoms_complete: Boolean(row.symptoms_complete),
    journal_complete: Boolean(row.journal_complete),
    completion_pct: row.completion_pct ?? 0,
    // Both `mood` (legacy clients) and `mood_score` (canonical wire field)
    mood: row.mood ?? null,
    mood_score: row.mood ?? null,
    coping: row.coping ?? null,
    anxiety_score: row.anxiety_score ?? null,
    mania_score: row.mania_score ?? null,
    energy_score: row.energy_score ?? null,
    anhedonia_score: row.anhedonia_score ?? null,
    sleep_hours: computeSleepHours(row),
    sleep_quality: row.sleep_quality ?? null,
    sleep_latency_minutes: row.sleep_latency_minutes ?? null,
    exercise_minutes: row.exercise_minutes ?? null,
    racing_thoughts: row.racing_thoughts ?? null,
    decreased_sleep_need: row.decreased_sleep_need ?? null,
    somatic_anxiety: row.somatic_anxiety ?? null,
    suicidal_ideation: row.suicidal_ideation ?? null,
    substance_use: row.substance_use ?? null,
    substance_quantity: row.substance_quantity ?? null,
    social_score: row.social_score ?? null,
    social_avoidance: row.social_avoidance ?? null,
    cognitive_score: row.cognitive_score ?? null,
    brain_fog: row.brain_fog ?? null,
    appetite_score: row.appetite_score ?? null,
    stress_score: row.stress_score ?? null,
    feeling_codes: Array.isArray(row.feeling_codes) ? row.feeling_codes : [],
    body_region_codes: Array.isArray(row.body_region_codes) ? row.body_region_codes : [],
    body_all_over: row.body_all_over ?? null,
    notes: row.notes ?? null,
    life_event_note: row.life_event_note ?? null,
    triggers,
    symptoms,
    strategies,
  };
}

export default async function dailyEntryRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  // ---------------------------------------------------------------------------
  // GET /daily-entries/today — patient-local timezone lookup, canonical response
  // ---------------------------------------------------------------------------
  fastify.get('/today', { ...auth, schema: getTodayDailyEntryRouteSchema }, async (request, reply) => {
    const patientId = request.user.sub;

    const [patientTz] = await sql<{ timezone: string | null }[]>`
      SELECT timezone
      FROM patients
      WHERE id = ${patientId}
        AND is_active = TRUE
      LIMIT 1
    `;
    const today = formatDateInTimezone(patientTz?.timezone);

    const [found] = await sql<{ id: string }[]>`
      SELECT id
      FROM daily_entries
      WHERE patient_id = ${patientId}
        AND entry_date = ${today}
      LIMIT 1
    `;

    if (!found) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No entry for today yet' },
      });
    }

    const canonical = await fetchCanonicalDailyEntry(sql, patientId, found.id);
    if (!canonical) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No entry for today yet' },
      });
    }

    return reply.send({ success: true, data: canonical });
  });

  // ---------------------------------------------------------------------------
  // GET /daily-entries/date/:date — canonical lookup by YYYY-MM-DD (no redirect)
  // ---------------------------------------------------------------------------
  fastify.get('/date/:date', { ...auth, schema: getDailyEntryByDateRouteSchema }, async (request, reply) => {
    const { date } = z.object({ date: IsoDateSchema }).parse(request.params);
    const patientId = request.user.sub;

    const [found] = await sql<{ id: string }[]>`
      SELECT id
      FROM daily_entries
      WHERE patient_id = ${patientId}
        AND entry_date = ${date}
      LIMIT 1
    `;

    if (!found) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No entry for that date' },
      });
    }

    const canonical = await fetchCanonicalDailyEntry(sql, patientId, found.id);
    if (!canonical) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No entry for that date' },
      });
    }

    return reply.send({ success: true, data: canonical });
  });

  // ---------------------------------------------------------------------------
  // POST /daily-entries — atomic parent+children upsert with idempotency,
  // optimistic revision conflict (409), omit=preserve, explicit null/[]=clear
  // ---------------------------------------------------------------------------
  fastify.post('/', { ...auth, schema: createDailyEntryRouteSchema }, async (request, reply) => {
    const rawBody = (request.body ?? {}) as Record<string, unknown>;
    const body = CreateDailyEntrySchema.parse(rawBody);
    const patientId = request.user.sub;

    const txOutcome = await sql.begin(async (trx) => {
      const tx = trx as unknown as typeof sql;
      const normalizedMutationId = normalizeUuid(body.client_mutation_id);

      // 0. Serialize concurrent writers for the same (patient_id, entry_date)
      //    so first-writer races and check-then-write races cannot interleave.
      await tx`
        SELECT pg_advisory_xact_lock(hashtextextended(${`${patientId}:${body.entry_date}`}, 0))
      `;

      // 1. Idempotency replay check (lost ACK protection, case-insensitive UUID)
      if (normalizedMutationId) {
        const [replayed] = await tx<{ id: string }[]>`
          SELECT id
          FROM daily_entries
          WHERE patient_id = ${patientId}
            AND LOWER(last_client_mutation_id::text) = ${normalizedMutationId}
          LIMIT 1
        `;
        if (replayed) {
          const canonical = await fetchCanonicalDailyEntry(tx, patientId, replayed.id);
          return { kind: 'replay' as const, canonical: canonical! };
        }
      }

      // 2. Load existing row for (patient_id, entry_date) with FOR UPDATE lock
      const [existing] = await tx<DailyEntryFullRow[]>`
        SELECT de.id, de.patient_id, de.entry_date, de.check_in_mode, de.revision,
               de.last_client_mutation_id, de.last_submit_mutation_id,
               de.mood, de.coping, de.completion_pct, de.core_complete,
               de.wellness_complete, de.triggers_complete, de.symptoms_complete, de.journal_complete,
               de.started_at, de.last_saved_at, de.submitted_at, de.notes,
               de.energy_score, de.feeling_codes, de.body_region_codes, de.body_all_over,
               de.mania_score, de.racing_thoughts, de.decreased_sleep_need,
               de.anxiety_score, de.somatic_anxiety, de.anhedonia_score, de.suicidal_ideation,
               de.social_score, de.social_avoidance, de.cognitive_score, de.brain_fog,
               de.stress_score, de.substance_use, de.substance_quantity,
               de.appetite_score, de.life_event_note,
               sl.hours AS sleep_hours_int, sl.minutes AS sleep_minutes,
               sl.total_minutes AS sleep_total_minutes, sl.quality AS sleep_quality,
               sl.sleep_onset_mins AS sleep_latency_minutes,
               el.duration_minutes AS exercise_minutes, el.exercise_type
        FROM daily_entries de
        LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
        LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
        WHERE de.patient_id = ${patientId}
          AND de.entry_date = ${body.entry_date}
        LIMIT 1
        FOR UPDATE OF de
      `;

      const currentRevision = existing?.revision ?? 0;

      // 3. Optimistic concurrency guard:
      //    - base_revision = 0 asserts create-only (rejects concurrent first writer with 409)
      //    - base_revision > 0 must match currentRevision (409 + canonical on mismatch)
      if (body.base_revision != null && body.base_revision !== currentRevision) {
        if (existing) {
          const canonical = await fetchCanonicalDailyEntry(tx, patientId, existing.id);
          return { kind: 'conflict' as const, canonical: canonical! };
        }
        return { kind: 'conflict' as const, canonical: null };
      }

      // Helper: omit preserves existing, explicit null/value overwrites
      const pick = <T>(key: string, incoming: T | undefined, fallback: T): T =>
        hasOwn(rawBody, key) && incoming !== undefined ? incoming : fallback;

      const nextMode: CheckInMode =
        body.check_in_mode ?? existing?.check_in_mode ?? 'quick';
      const nextMood = pick<number | null>('mood_score', body.mood_score, existing?.mood ?? null);
      const nextNotes = pick<string | null>('notes', body.notes, existing?.notes ?? null);
      const nextEnergy = pick<number | null>('energy_score', body.energy_score, existing?.energy_score ?? null);
      const nextFeelingCodes = hasOwn(rawBody, 'feeling_codes') && body.feeling_codes !== undefined
        ? body.feeling_codes
        : (existing?.feeling_codes ?? []);
      const nextBodyRegions = hasOwn(rawBody, 'body_region_codes') && body.body_region_codes !== undefined
        ? body.body_region_codes
        : (existing?.body_region_codes ?? []);
      const nextBodyAllOver = pick<boolean | null>('body_all_over', body.body_all_over, existing?.body_all_over ?? null);
      const nextMania = pick<number | null>('mania_score', body.mania_score, existing?.mania_score ?? null);
      const nextRacing = pick<boolean | null>('racing_thoughts', body.racing_thoughts, existing?.racing_thoughts ?? null);
      const nextDecreasedSleep = pick<boolean | null>(
        'decreased_sleep_need',
        body.decreased_sleep_need,
        existing?.decreased_sleep_need ?? null,
      );
      const nextAnxiety = pick<number | null>('anxiety_score', body.anxiety_score, existing?.anxiety_score ?? null);
      const nextSomatic = pick<boolean | null>('somatic_anxiety', body.somatic_anxiety, existing?.somatic_anxiety ?? null);
      const nextAnhedonia = pick<number | null>('anhedonia_score', body.anhedonia_score, existing?.anhedonia_score ?? null);
      const nextSI = pick<number | null>('suicidal_ideation', body.suicidal_ideation, existing?.suicidal_ideation ?? null);
      const nextSocial = pick<number | null>('social_score', body.social_score, existing?.social_score ?? null);
      const nextSocialAvoid = pick<boolean | null>('social_avoidance', body.social_avoidance, existing?.social_avoidance ?? null);
      const nextCognitive = pick<number | null>('cognitive_score', body.cognitive_score, existing?.cognitive_score ?? null);
      const nextBrainFog = pick<boolean | null>('brain_fog', body.brain_fog, existing?.brain_fog ?? null);
      const nextStress = pick<number | null>('stress_score', body.stress_score, existing?.stress_score ?? null);
      const nextSubstanceUse = pick<string | null>('substance_use', body.substance_use, existing?.substance_use ?? null);
      const nextSubstanceQty = pick<number | null>('substance_quantity', body.substance_quantity, existing?.substance_quantity ?? null);
      const nextAppetite = pick<number | null>('appetite_score', body.appetite_score, existing?.appetite_score ?? null);
      const nextLifeEvent = pick<string | null>('life_event_note', body.life_event_note, existing?.life_event_note ?? null);

      // Heavy Day does NOT fabricate mood or mark core_complete=true unless core scores exist
      const nextCoreComplete = nextMode === 'heavy_day' ? nextMood !== null : nextMood !== null;
      const nextRevision = existing ? currentRevision + 1 : 1;
      const nextMutationId = normalizedMutationId ?? existing?.last_client_mutation_id ?? null;

      let entryId: string;
      if (!existing) {
        const [inserted] = await tx<{ id: string }[]>`
          INSERT INTO daily_entries (
            patient_id, entry_date, check_in_mode, revision, last_client_mutation_id,
            mood, notes, coping, started_at, last_saved_at, core_complete,
            energy_score, feeling_codes, body_region_codes, body_all_over,
            mania_score, racing_thoughts, decreased_sleep_need,
            anxiety_score, somatic_anxiety, anhedonia_score, suicidal_ideation,
            social_score, social_avoidance, cognitive_score, brain_fog, stress_score,
            substance_use, substance_quantity, appetite_score, life_event_note
          )
          VALUES (
            ${patientId}, ${body.entry_date}, ${nextMode}, ${nextRevision}, ${nextMutationId},
            ${nextMood}, ${nextNotes}, ${null}, NOW(), NOW(), ${nextCoreComplete},
            ${nextEnergy}, ${nextFeelingCodes}, ${nextBodyRegions}, ${nextBodyAllOver},
            ${nextMania}, ${nextRacing}, ${nextDecreasedSleep},
            ${nextAnxiety}, ${nextSomatic}, ${nextAnhedonia}, ${nextSI},
            ${nextSocial}, ${nextSocialAvoid}, ${nextCognitive}, ${nextBrainFog}, ${nextStress},
            ${nextSubstanceUse}, ${nextSubstanceQty}, ${nextAppetite}, ${nextLifeEvent}
          )
          RETURNING id
        `;
        if (!inserted) throw new Error('Failed to insert daily entry');
        entryId = inserted.id;
      } else {
        const [updated] = await tx<{ id: string }[]>`
          UPDATE daily_entries
          SET check_in_mode           = ${nextMode},
              revision                = ${nextRevision},
              last_client_mutation_id = ${nextMutationId},
              last_submit_mutation_id = NULL,
              mood                    = ${nextMood},
              notes                   = ${nextNotes},
              core_complete           = ${nextCoreComplete},
              last_saved_at           = NOW(),
              updated_at              = NOW(),
              energy_score            = ${nextEnergy},
              feeling_codes           = ${nextFeelingCodes},
              body_region_codes       = ${nextBodyRegions},
              body_all_over           = ${nextBodyAllOver},
              mania_score             = ${nextMania},
              racing_thoughts         = ${nextRacing},
              decreased_sleep_need    = ${nextDecreasedSleep},
              anxiety_score           = ${nextAnxiety},
              somatic_anxiety         = ${nextSomatic},
              anhedonia_score         = ${nextAnhedonia},
              suicidal_ideation       = ${nextSI},
              social_score            = ${nextSocial},
              social_avoidance        = ${nextSocialAvoid},
              cognitive_score         = ${nextCognitive},
              brain_fog               = ${nextBrainFog},
              stress_score            = ${nextStress},
              substance_use           = ${nextSubstanceUse},
              substance_quantity      = ${nextSubstanceQty},
              appetite_score          = ${nextAppetite},
              life_event_note         = ${nextLifeEvent}
          WHERE id = ${existing.id}
            AND patient_id = ${patientId}
          RETURNING id
        `;
        if (!updated) throw new Error('Failed to update daily entry');
        entryId = updated.id;
      }

      // 4. Atomic sleep_logs sync (fixes dropped sleep_quality + preserves/clears properly)
      const sleepHoursProvided = hasOwn(rawBody, 'sleep_hours');
      const sleepQualityProvided = hasOwn(rawBody, 'sleep_quality');
      const sleepLatencyProvided = hasOwn(rawBody, 'sleep_latency_minutes');
      if (sleepHoursProvided || sleepQualityProvided || sleepLatencyProvided) {
        const nextSleepHours = sleepHoursProvided
          ? (body.sleep_hours ?? null)
          : (existing ? computeSleepHours(existing) : null);
        const nextSleepQuality = sleepQualityProvided
          ? (body.sleep_quality ?? null)
          : (existing?.sleep_quality ?? null);
        const nextSleepLatency = sleepLatencyProvided
          ? (body.sleep_latency_minutes ?? null)
          : (existing?.sleep_latency_minutes ?? null);

        if (nextSleepHours === null) {
          await tx`
            DELETE FROM sleep_logs
            WHERE daily_entry_id = ${entryId}
              AND patient_id = ${patientId}
          `;
        } else {
          const { hours, minutes } = splitSleepHours(nextSleepHours);
          await tx`
            INSERT INTO sleep_logs (
              daily_entry_id, patient_id, entry_date, hours, minutes, quality, sleep_onset_mins
            )
            VALUES (
              ${entryId}, ${patientId}, ${body.entry_date},
              ${hours}, ${minutes}, ${nextSleepQuality}, ${nextSleepLatency}
            )
            ON CONFLICT (daily_entry_id) DO UPDATE
              SET hours            = EXCLUDED.hours,
                  minutes          = EXCLUDED.minutes,
                  quality          = EXCLUDED.quality,
                  sleep_onset_mins = EXCLUDED.sleep_onset_mins,
                  updated_at       = NOW()
          `;
        }
      }

      // 5. Atomic exercise_logs sync
      if (hasOwn(rawBody, 'exercise_minutes')) {
        if (body.exercise_minutes == null) {
          await tx`
            DELETE FROM exercise_logs
            WHERE daily_entry_id = ${entryId}
              AND patient_id = ${patientId}
          `;
        } else {
          await tx`
            INSERT INTO exercise_logs (daily_entry_id, patient_id, entry_date, duration_minutes)
            VALUES (${entryId}, ${patientId}, ${body.entry_date}, ${body.exercise_minutes})
            ON CONFLICT (daily_entry_id) DO UPDATE
              SET duration_minutes = EXCLUDED.duration_minutes
          `;
        }
      }

      // 6. Atomic trigger_logs sync (omit = preserve, [] = clear)
      if (hasOwn(rawBody, 'triggers') && body.triggers !== undefined) {
        await tx`
          DELETE FROM trigger_logs
          WHERE daily_entry_id = ${entryId}
            AND patient_id = ${patientId}
        `;
        for (const t of body.triggers) {
          await tx`
            INSERT INTO trigger_logs (daily_entry_id, patient_id, trigger_id, entry_date, is_active, severity)
            VALUES (${entryId}, ${patientId}, ${t.trigger_id}, ${body.entry_date}, TRUE, ${t.severity})
          `;
        }
        await tx`
          UPDATE daily_entries
          SET triggers_complete = ${body.triggers.length > 0}
          WHERE id = ${entryId} AND patient_id = ${patientId}
        `;
      }

      // 7. Atomic symptom_logs sync (omit = preserve, [] = clear)
      if (hasOwn(rawBody, 'symptoms') && body.symptoms !== undefined) {
        await tx`
          DELETE FROM symptom_logs
          WHERE daily_entry_id = ${entryId}
            AND patient_id = ${patientId}
        `;
        for (const s of body.symptoms) {
          await tx`
            INSERT INTO symptom_logs (daily_entry_id, patient_id, symptom_id, entry_date, is_present, intensity)
            VALUES (${entryId}, ${patientId}, ${s.symptom_id}, ${body.entry_date}, TRUE, ${s.severity})
          `;
        }
        await tx`
          UPDATE daily_entries
          SET symptoms_complete = ${body.symptoms.length > 0}
          WHERE id = ${entryId} AND patient_id = ${patientId}
        `;
      }

      // 8. Atomic wellness_logs sync (omit = preserve, [] = clear)
      if (hasOwn(rawBody, 'strategies') && body.strategies !== undefined) {
        await tx`
          DELETE FROM wellness_logs
          WHERE daily_entry_id = ${entryId}
            AND patient_id = ${patientId}
        `;
        for (const ws of body.strategies) {
          await tx`
            INSERT INTO wellness_logs (daily_entry_id, patient_id, strategy_id, entry_date, state)
            VALUES (${entryId}, ${patientId}, ${ws.strategy_id}, ${body.entry_date}, 'yes')
          `;
        }
        await tx`
          UPDATE daily_entries
          SET wellness_complete = ${body.strategies.length > 0}
          WHERE id = ${entryId} AND patient_id = ${patientId}
        `;
      }

      const canonical = await fetchCanonicalDailyEntry(tx, patientId, entryId);
      return { kind: 'written' as const, canonical: canonical! };
    });

    if (txOutcome.kind === 'conflict') {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Daily entry revision conflict',
          canonical: txOutcome.canonical,
        },
      });
    }

    if (txOutcome.kind === 'replay') {
      return reply.status(200).send({ success: true, data: txOutcome.canonical });
    }

    // Enqueue rules evaluation outside the transaction (non-blocking)
    await rulesQueue.add('evaluate', {
      patientId,
      orgId: request.user.org_id,
      entryDate: body.entry_date,
      triggeredBy: 'daily_entry',
    });

    return reply.status(201).send({ success: true, data: txOutcome.canonical });
  });

  // ---------------------------------------------------------------------------
  // GET /daily-entries — patient's entry history
  // ---------------------------------------------------------------------------
  fastify.get('/', auth, async (request, reply) => {
    const query = PaginationSchema.parse(request.query);
    const limit = query.limit;
    const offset = (query.page - 1) * limit;

    const entries = await sql<{
      id: string;
      entry_date: string;
      check_in_mode: CheckInMode | null;
      revision: number | null;
      mood: number | null;
      completion_pct: number;
      core_complete: boolean;
      submitted_at: string | null;
    }[]>`
      SELECT id, entry_date, check_in_mode, revision, mood, coping,
             completion_pct, core_complete, submitted_at
      FROM daily_entries
      WHERE patient_id = ${request.user.sub}
      ORDER BY entry_date DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const [countRow] = await sql<{ count: string }[]>`
      SELECT COUNT(*) AS count FROM daily_entries WHERE patient_id = ${request.user.sub}
    `;
    const total = Number(countRow?.count ?? '0');

    return reply.send({
      success: true,
      data: { items: entries, total, page: query.page, limit, has_next: offset + entries.length < total },
    });
  });

  // ---------------------------------------------------------------------------
  // GET /daily-entries/:id — single canonical entry detail
  // ---------------------------------------------------------------------------
  fastify.get('/:id', auth, async (request, reply) => {
    const { id } = z.object({ id: UuidSchema }).parse(request.params);

    const canonical = await fetchCanonicalDailyEntry(sql, request.user.sub, id);
    if (!canonical) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Entry not found' },
      });
    }

    return reply.send({ success: true, data: canonical });
  });

  // ---------------------------------------------------------------------------
  // PATCH /daily-entries/:id/submit — idempotent finalize with revision check
  // ---------------------------------------------------------------------------
  fastify.patch('/:id/submit', { ...auth, schema: submitDailyEntryRouteSchema }, async (request, reply) => {
    const { id } = z.object({ id: UuidSchema }).parse(request.params);
    const submitBody = SubmitBodySchema.parse(request.body);
    const patientId = request.user.sub;

    const txOutcome = await sql.begin(async (trx) => {
      const tx = trx as unknown as typeof sql;
      const normalizedSubmitMutationId = normalizeUuid(submitBody?.client_mutation_id);

      const [existing] = await tx<{
        id: string;
        revision: number | null;
        submitted_at: string | null;
        last_submit_mutation_id: string | null;
      }[]>`
        SELECT id, revision, submitted_at, last_submit_mutation_id
        FROM daily_entries
        WHERE id = ${id}
          AND patient_id = ${patientId}
        LIMIT 1
        FOR UPDATE
      `;

      if (!existing) {
        return { kind: 'not_found' as const };
      }

      const currentRevision = existing.revision ?? 1;

      // Idempotent replay after lost ACK (normalized lowercase UUID comparison)
      if (
        normalizedSubmitMutationId &&
        normalizeUuid(existing.last_submit_mutation_id) === normalizedSubmitMutationId
      ) {
        const canonical = await fetchCanonicalDailyEntry(tx, patientId, existing.id);
        return { kind: 'ok' as const, canonical: canonical! };
      }

      if (submitBody?.base_revision != null && submitBody.base_revision !== currentRevision) {
        const canonical = await fetchCanonicalDailyEntry(tx, patientId, existing.id);
        return { kind: 'conflict' as const, canonical: canonical! };
      }

      await tx`
        UPDATE daily_entries
        SET submitted_at            = COALESCE(submitted_at, NOW()),
            last_saved_at           = NOW(),
            last_submit_mutation_id = COALESCE(${normalizedSubmitMutationId}, last_submit_mutation_id)
        WHERE id = ${id}
          AND patient_id = ${patientId}
      `;

      const canonical = await fetchCanonicalDailyEntry(tx, patientId, id);
      return { kind: 'ok' as const, canonical: canonical! };
    });

    if (txOutcome.kind === 'not_found') {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Entry not found' },
      });
    }

    if (txOutcome.kind === 'conflict') {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Daily entry revision conflict',
          canonical: txOutcome.canonical,
        },
      });
    }

    return reply.send({ success: true, data: txOutcome.canonical });
  });
}
