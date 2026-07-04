// =============================================================================
// COPE API — /sync routes
// Supports the WatermelonDB offline-first sync protocol.
//
// GET  /sync/pull  — return all server changes since lastPulledAt (per patient)
// POST /sync/push  — accept locally-created/updated/deleted records from patient
//
// Only patient-role users sync their own data.
// Clinicians pull via REST (no WDB), so this endpoint is patient-only.
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { sql } from '@cope/db';
import { MESSAGING } from '@cope/shared';
import { auditLog } from '../../middleware/audit.js';
import type { JwtPayload } from '../../plugins/auth.js';
import { detectCrisisLanguage } from '../../services/crisis-language.js';
import { encryptField, decryptField } from '../../services/field-encryption.js';
import { publishAlert, publishMessageCreated } from '../../plugins/websocket.js';
import {
  syncPullRouteSchema,
  syncPushRouteSchema,
} from '../mobile-openapi-schemas.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PullQuery {
  last_pulled_at?: string; // unix ms as string, '0' means full sync
  schema_version?: string;
  migration?: string;
}

interface SyncRow {
  id: string;
  [key: string]: unknown;
}

interface SyncTableChanges {
  created: SyncRow[];
  updated: SyncRow[];
  deleted: string[];
}

interface PushBody {
  last_pulled_at: number;
  changes: {
    daily_entries?: Partial<SyncTableChanges>;
    journal_entries?: Partial<SyncTableChanges>;
    daily_entry_triggers?: Partial<SyncTableChanges>;
    daily_entry_symptoms?: Partial<SyncTableChanges>;
    daily_entry_strategies?: Partial<SyncTableChanges>;
    // Secure messaging (client schema_version >= 3) — legacy clients never
    // send these keys, so their pushes are processed exactly as before.
    message_threads?: Partial<SyncTableChanges>;
    messages?: Partial<SyncTableChanges>;
  };
}

// ---------------------------------------------------------------------------
// Schema-version negotiation
// Clients report their WatermelonDB schema_version on /sync/pull. Versions
// 1–2 PREDATE messaging: the shipped Expo client is already at schema
// version 2 (apps/mobile/db/schema.ts) and its v2 migration only added
// daily-entry columns — it has NO message_threads/messages tables. Shipping
// messaging collections to a v1–v2 client would inject unknown tables into
// synchronize() and hand decrypted PHI to a client that cannot store it.
// The first messaging-capable client schema is v3, and v3 clients MUST use
// UUID record ids for message_threads/messages (WatermelonDB `setGenerator`
// → crypto.randomUUID) because the push path keys idempotency on UUID ids —
// non-UUID client ids cannot be mapped server-side and are dropped.
// ---------------------------------------------------------------------------
const MESSAGING_MIN_SCHEMA_VERSION = 3;

// PHI-free by design — mirrors routes/messages (title/body never carry content).
const MSG_CRISIS_RULE_KEY = 'MSG-CRISIS';
const MSG_CRISIS_ALERT_TITLE = 'Crisis language detected in a secure message';
const MSG_CRISIS_ALERT_BODY =
  'The crisis-language screen flagged a patient message. Open the message thread and ' +
  'follow the crisis response protocol.';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function uuidOrNull(value: unknown): string | null {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

function roundSleepMinutes(sleepHours: number): { hours: number; minutes: 0 | 15 | 30 | 45 } {
  const hours = Math.floor(sleepHours);
  const rawMinutes = Math.round((sleepHours - hours) * 60);
  const minutes = ([0, 15, 30, 45] as const).reduce((prev, curr) =>
    Math.abs(curr - rawMinutes) < Math.abs(prev - rawMinutes) ? curr : prev,
  );
  return { hours, minutes };
}

// ---------------------------------------------------------------------------
// Route plugin
// ---------------------------------------------------------------------------

async function syncRoutes(fastify: FastifyInstance): Promise<void> {
  // ---------------------------------------------------------------------------
  // GET /sync/pull
  // ---------------------------------------------------------------------------
  fastify.get<{ Querystring: PullQuery }>(
    '/pull',
    { preHandler: [fastify.authenticate], schema: syncPullRouteSchema },
    async (request, reply) => {
      const user = request.user as JwtPayload;

      // Patients only — clinicians use REST endpoints
      if (user.role !== 'patient') {
        return reply
          .status(403)
          .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patients only' } });
      }

      const lastPulledAtMs = parseInt(request.query.last_pulled_at ?? '0', 10);
      const sinceDate = lastPulledAtMs
        ? new Date(lastPulledAtMs).toISOString()
        : new Date(0).toISOString();

      const patientId = user.sub;
      const nowMs = Date.now();

      // Absent schema_version = legacy client at version 1 (pre-messaging).
      const schemaVersion = parseInt(request.query.schema_version ?? '1', 10) || 1;
      const includeMessaging = schemaVersion >= MESSAGING_MIN_SCHEMA_VERSION;

      // -----------------------------------------------------------------------
      // Fetch changed rows in parallel
      // -----------------------------------------------------------------------
      const [
        entriesCreated, entriesUpdated, entriesDeleted,
        journalCreated, journalUpdated, journalDeleted,
        trigsCreated, trigsUpdated, trigsDeleted,
        symsCreated, symsUpdated, symsDeleted,
        stratsCreated, stratsUpdated, stratsDeleted,
        triggersAll, symptomsAll, strategiesAll,
      ] = await Promise.all([
        // daily_entries created after sinceDate
        sql<SyncRow[]>`
          SELECT de.id, de.patient_id, de.entry_date,
                 de.mood AS mood_score,
                 ROUND(sl.total_minutes::NUMERIC / 60, 2)::FLOAT8 AS sleep_hours,
                 el.duration_minutes AS exercise_minutes,
                 de.notes,
                 (de.submitted_at IS NOT NULL) AS is_complete,
                 de.completion_pct, de.core_complete, de.wellness_complete,
                 de.triggers_complete, de.symptoms_complete, de.journal_complete,
                 de.mania_score, de.racing_thoughts, de.decreased_sleep_need,
                 de.anxiety_score, de.somatic_anxiety, de.anhedonia_score,
                 de.suicidal_ideation, de.substance_use, de.substance_quantity,
                 de.social_score, de.social_avoidance, de.cognitive_score,
                 de.brain_fog, de.appetite_score, de.stress_score,
                 de.life_event_note,
                 de.submitted_at, de.created_at,
                 GREATEST(
                   de.updated_at,
                   COALESCE(sl.updated_at, de.updated_at),
                   COALESCE(el.created_at, de.updated_at)
                 ) AS updated_at,
                 de.id AS server_id
          FROM daily_entries de
          LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
          LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
          WHERE de.patient_id = ${patientId}
            AND de.created_at > ${sinceDate}::timestamptz
        `,
        // daily_entries updated (but not created) after sinceDate
        sql<SyncRow[]>`
          SELECT de.id, de.patient_id, de.entry_date,
                 de.mood AS mood_score,
                 ROUND(sl.total_minutes::NUMERIC / 60, 2)::FLOAT8 AS sleep_hours,
                 el.duration_minutes AS exercise_minutes,
                 de.notes,
                 (de.submitted_at IS NOT NULL) AS is_complete,
                 de.completion_pct, de.core_complete, de.wellness_complete,
                 de.triggers_complete, de.symptoms_complete, de.journal_complete,
                 de.mania_score, de.racing_thoughts, de.decreased_sleep_need,
                 de.anxiety_score, de.somatic_anxiety, de.anhedonia_score,
                 de.suicidal_ideation, de.substance_use, de.substance_quantity,
                 de.social_score, de.social_avoidance, de.cognitive_score,
                 de.brain_fog, de.appetite_score, de.stress_score,
                 de.life_event_note,
                 de.submitted_at, de.created_at,
                 GREATEST(
                   de.updated_at,
                   COALESCE(sl.updated_at, de.updated_at),
                   COALESCE(el.created_at, de.updated_at)
                 ) AS updated_at,
                 de.id AS server_id
          FROM daily_entries de
          LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
          LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
          WHERE de.patient_id = ${patientId}
            AND de.created_at <= ${sinceDate}::timestamptz
            AND GREATEST(
              de.updated_at,
              COALESCE(sl.updated_at, de.updated_at),
              COALESCE(el.created_at, de.updated_at)
            ) > ${sinceDate}::timestamptz
        `,
        // No soft-delete on entries yet — return empty
        sql<{ id: string }[]>`SELECT NULL::uuid AS id WHERE FALSE`,

        // journal_entries created
        sql<SyncRow[]>`
          SELECT je.id, je.daily_entry_id, je.patient_id, je.body, je.word_count,
                 je.is_shared_with_care_team, je.created_at, je.updated_at,
                 je.id AS server_id,
                 je.created_at::text AS created_at_iso
          FROM journal_entries je
          WHERE je.patient_id = ${patientId}
            AND je.created_at > ${sinceDate}::timestamptz
            AND je.updated_at = je.created_at
        `,
        // journal_entries updated
        sql<SyncRow[]>`
          SELECT je.id, je.daily_entry_id, je.patient_id, je.body, je.word_count,
                 je.is_shared_with_care_team, je.created_at, je.updated_at,
                 je.id AS server_id,
                 je.created_at::text AS created_at_iso
          FROM journal_entries je
          WHERE je.patient_id = ${patientId}
            AND je.updated_at > ${sinceDate}::timestamptz
            AND je.updated_at > je.created_at
        `,
        sql<{ id: string }[]>`SELECT NULL::uuid AS id WHERE FALSE`,

        // daily_entry_triggers created
        sql<SyncRow[]>`
          SELECT tl.id, tl.daily_entry_id, tl.trigger_id, tl.severity,
                 tl.created_at, tl.updated_at, tl.id AS server_id
          FROM trigger_logs tl
          JOIN daily_entries de ON de.id = tl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND tl.created_at > ${sinceDate}::timestamptz
            AND tl.updated_at = tl.created_at
        `,
        // daily_entry_triggers updated
        sql<SyncRow[]>`
          SELECT tl.id, tl.daily_entry_id, tl.trigger_id, tl.severity,
                 tl.created_at, tl.updated_at, tl.id AS server_id
          FROM trigger_logs tl
          JOIN daily_entries de ON de.id = tl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND tl.updated_at > ${sinceDate}::timestamptz
            AND tl.updated_at > tl.created_at
        `,
        sql<{ id: string }[]>`SELECT NULL::uuid AS id WHERE FALSE`,

        // daily_entry_symptoms created
        sql<SyncRow[]>`
          SELECT sl.id, sl.daily_entry_id, sl.symptom_id,
                 sl.intensity AS severity,
                 sl.created_at, sl.updated_at, sl.id AS server_id
          FROM symptom_logs sl
          JOIN daily_entries de ON de.id = sl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND sl.created_at > ${sinceDate}::timestamptz
            AND sl.updated_at = sl.created_at
        `,
        // daily_entry_symptoms updated
        sql<SyncRow[]>`
          SELECT sl.id, sl.daily_entry_id, sl.symptom_id,
                 sl.intensity AS severity,
                 sl.created_at, sl.updated_at, sl.id AS server_id
          FROM symptom_logs sl
          JOIN daily_entries de ON de.id = sl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND sl.updated_at > ${sinceDate}::timestamptz
            AND sl.updated_at > sl.created_at
        `,
        sql<{ id: string }[]>`SELECT NULL::uuid AS id WHERE FALSE`,

        // daily_entry_strategies created
        sql<SyncRow[]>`
          SELECT wl.id, wl.daily_entry_id, wl.strategy_id,
                 (wl.state = 'yes') AS helped,
                 wl.created_at, wl.updated_at, wl.id AS server_id
          FROM wellness_logs wl
          JOIN daily_entries de ON de.id = wl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND wl.created_at > ${sinceDate}::timestamptz
            AND wl.updated_at = wl.created_at
        `,
        // daily_entry_strategies updated
        sql<SyncRow[]>`
          SELECT wl.id, wl.daily_entry_id, wl.strategy_id,
                 (wl.state = 'yes') AS helped,
                 wl.created_at, wl.updated_at, wl.id AS server_id
          FROM wellness_logs wl
          JOIN daily_entries de ON de.id = wl.daily_entry_id
          WHERE de.patient_id = ${patientId}
            AND wl.updated_at > ${sinceDate}::timestamptz
            AND wl.updated_at > wl.created_at
        `,
        sql<{ id: string }[]>`SELECT NULL::uuid AS id WHERE FALSE`,

        // Catalogues — full sync always (small tables, rarely change)
        sql<SyncRow[]>`
          SELECT id, name, category, created_at, created_at AS updated_at, id AS server_id
          FROM trigger_catalogue
          WHERE is_active = TRUE
            AND (is_system = TRUE OR organisation_id = ${user.org_id}::UUID OR patient_id = ${patientId})
          ORDER BY name
        `,
        sql<SyncRow[]>`
          SELECT id, name, is_safety_symptom, created_at, created_at AS updated_at, id AS server_id
          FROM symptom_catalogue
          WHERE is_active = TRUE
            AND (is_system = TRUE OR organisation_id = ${user.org_id}::UUID OR patient_id = ${patientId})
          ORDER BY name
        `,
        sql<SyncRow[]>`
          SELECT id, name, category, created_at, created_at AS updated_at, id AS server_id
          FROM wellness_strategies
          WHERE is_active = TRUE
            AND (is_system = TRUE OR organisation_id = ${user.org_id}::UUID OR patient_id = ${patientId})
          ORDER BY name
        `,
      ]);

      // -----------------------------------------------------------------------
      // Secure messaging (Phase 2, schema_version >= 3 only) — decrypted at
      // this boundary for the authenticated patient's own threads.
      // -----------------------------------------------------------------------
      let messagingChanges: Record<string, SyncTableChanges> = {};
      if (includeMessaging) {
        const [threadsCreated, threadsUpdated, messageRows] = await Promise.all([
          sql<SyncRow[]>`
            SELECT id, organisation_id, patient_id, subject, status, created_by_type,
                   created_by_id, response_expectation_hours, last_message_at,
                   created_at, updated_at, id AS server_id
            FROM message_threads
            WHERE patient_id = ${patientId}
              AND created_at > ${sinceDate}::timestamptz
          `,
          sql<SyncRow[]>`
            SELECT id, organisation_id, patient_id, subject, status, created_by_type,
                   created_by_id, response_expectation_hours, last_message_at,
                   created_at, updated_at, id AS server_id
            FROM message_threads
            WHERE patient_id = ${patientId}
              AND created_at <= ${sinceDate}::timestamptz
              AND updated_at > ${sinceDate}::timestamptz
          `,
          sql<SyncRow[]>`
            SELECT m.id, m.thread_id, m.sender_type, m.sender_id, m.message_type,
                   m.body_encrypted, m.structured_data, m.client_message_id,
                   m.supersedes_message_id, m.crisis_language_detected,
                   m.created_at, m.created_at AS updated_at, m.id AS server_id,
                   t.organisation_id
            FROM messages m
            JOIN message_threads t ON t.id = m.thread_id
            WHERE t.patient_id = ${patientId}
              AND m.created_at > ${sinceDate}::timestamptz
            ORDER BY m.created_at
          `,
        ]);

        const messagesCreated = await Promise.all(
          messageRows.map(async (row) => {
            const { body_encrypted, organisation_id, ...rest } = row as SyncRow & {
              body_encrypted: string;
              organisation_id: string;
            };
            return {
              ...rest,
              body: await decryptField(organisation_id, body_encrypted),
            } as SyncRow;
          }),
        );

        messagingChanges = {
          message_threads: { created: threadsCreated, updated: threadsUpdated, deleted: [] },
          // Messages are append-only server-side: updated/deleted are always empty.
          messages: { created: messagesCreated, updated: [], deleted: [] },
        };
      }

      await auditLog({
        actor: user,
        action: 'read',
        resourceType: 'sync_pull',
        resourceId: patientId,
      });

      // Helper to filter out null ids from empty queries
      const cleanDeleted = (rows: { id: string }[]) =>
        rows.map((r) => r.id).filter(Boolean);

      return reply.send({
        success: true,
        data: {
          changes: {
            daily_entries: {
              created: entriesCreated,
              updated: entriesUpdated,
              deleted: cleanDeleted(entriesDeleted),
            },
            journal_entries: {
              created: journalCreated,
              updated: journalUpdated,
              deleted: cleanDeleted(journalDeleted),
            },
            daily_entry_triggers: {
              created: trigsCreated,
              updated: trigsUpdated,
              deleted: cleanDeleted(trigsDeleted),
            },
            daily_entry_symptoms: {
              created: symsCreated,
              updated: symsUpdated,
              deleted: cleanDeleted(symsDeleted),
            },
            daily_entry_strategies: {
              created: stratsCreated,
              updated: stratsUpdated,
              deleted: cleanDeleted(stratsDeleted),
            },
            triggers: {
              created: lastPulledAtMs === 0 ? triggersAll : [],
              updated: lastPulledAtMs > 0 ? triggersAll : [],
              deleted: [],
            },
            symptoms: {
              created: lastPulledAtMs === 0 ? symptomsAll : [],
              updated: lastPulledAtMs > 0 ? symptomsAll : [],
              deleted: [],
            },
            wellness_strategies: {
              created: lastPulledAtMs === 0 ? strategiesAll : [],
              updated: lastPulledAtMs > 0 ? strategiesAll : [],
              deleted: [],
            },
            // Only present for schema_version >= 3 clients (empty spread otherwise)
            ...messagingChanges,
          },
          timestamp: nowMs,
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /sync/push
  // ---------------------------------------------------------------------------
  fastify.post<{ Body: PushBody }>(
    '/push',
    { preHandler: [fastify.authenticate], schema: syncPushRouteSchema },
    async (request, reply) => {
      const user = request.user as JwtPayload;
      if (user.role !== 'patient') {
        return reply
          .status(403)
          .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patients only' } });
      }

      const patientId = user.sub;
      const { changes } = request.body;

      // -----------------------------------------------------------------------
      // Process daily_entries pushed from client
      // We use upsert via INSERT ... ON CONFLICT UPDATE
      // -----------------------------------------------------------------------
      const entryCreated = changes.daily_entries?.created ?? [];
      const entryUpdated = changes.daily_entries?.updated ?? [];
      const entryRefs = new Map<string, { id: string; entry_date: string }>();

      for (const row of [...entryCreated, ...entryUpdated]) {
        const requestedId = uuidOrNull(row.server_id) ?? uuidOrNull(row.id);
        const entryDate = row.entry_date as string;

        // Ensure the record belongs to this patient (never trust client patientId)
        const [entry] = await sql<{ id: string; entry_date: string }[]>`
          INSERT INTO daily_entries (
            id, patient_id, entry_date, mood, notes, completion_pct,
            core_complete, wellness_complete, triggers_complete, symptoms_complete,
            journal_complete,
            mania_score, racing_thoughts, decreased_sleep_need,
            anxiety_score, somatic_anxiety, anhedonia_score,
            suicidal_ideation, substance_use, substance_quantity,
            social_score, social_avoidance, cognitive_score,
            brain_fog, appetite_score, stress_score, life_event_note,
            submitted_at
          )
          VALUES (
            COALESCE(${requestedId}::UUID, gen_random_uuid()),
            ${patientId},
            ${entryDate},
            ${(row.mood_score as number | null) ?? null},
            ${(row.notes as string | null) ?? null},
            ${(row.completion_pct as number) ?? 0},
            ${Boolean(row.core_complete)},
            ${Boolean(row.wellness_complete)},
            ${Boolean(row.triggers_complete)},
            ${Boolean(row.symptoms_complete)},
            ${Boolean(row.journal_complete)},
            ${(row.mania_score as number | null) ?? null},
            ${(row.racing_thoughts as boolean | null) ?? null},
            ${(row.decreased_sleep_need as boolean | null) ?? null},
            ${(row.anxiety_score as number | null) ?? null},
            ${(row.somatic_anxiety as boolean | null) ?? null},
            ${(row.anhedonia_score as number | null) ?? null},
            ${(row.suicidal_ideation as number | null) ?? null},
            ${(row.substance_use as string | null) ?? null},
            ${(row.substance_quantity as number | null) ?? null},
            ${(row.social_score as number | null) ?? null},
            ${(row.social_avoidance as boolean | null) ?? null},
            ${(row.cognitive_score as number | null) ?? null},
            ${(row.brain_fog as boolean | null) ?? null},
            ${(row.appetite_score as number | null) ?? null},
            ${(row.stress_score as number | null) ?? null},
            ${(row.life_event_note as string | null) ?? null},
            ${(row.submitted_at as string | null) ?? null}
          )
          ON CONFLICT (patient_id, entry_date)
          DO UPDATE SET
            mood = EXCLUDED.mood,
            notes = EXCLUDED.notes,
            completion_pct = EXCLUDED.completion_pct,
            core_complete = EXCLUDED.core_complete,
            wellness_complete = EXCLUDED.wellness_complete,
            triggers_complete = EXCLUDED.triggers_complete,
            symptoms_complete = EXCLUDED.symptoms_complete,
            journal_complete = EXCLUDED.journal_complete,
            mania_score = EXCLUDED.mania_score,
            racing_thoughts = EXCLUDED.racing_thoughts,
            decreased_sleep_need = EXCLUDED.decreased_sleep_need,
            anxiety_score = EXCLUDED.anxiety_score,
            somatic_anxiety = EXCLUDED.somatic_anxiety,
            anhedonia_score = EXCLUDED.anhedonia_score,
            suicidal_ideation = EXCLUDED.suicidal_ideation,
            substance_use = EXCLUDED.substance_use,
            substance_quantity = EXCLUDED.substance_quantity,
            social_score = EXCLUDED.social_score,
            social_avoidance = EXCLUDED.social_avoidance,
            cognitive_score = EXCLUDED.cognitive_score,
            brain_fog = EXCLUDED.brain_fog,
            appetite_score = EXCLUDED.appetite_score,
            stress_score = EXCLUDED.stress_score,
            life_event_note = EXCLUDED.life_event_note,
            last_saved_at = NOW(),
            submitted_at = COALESCE(EXCLUDED.submitted_at, daily_entries.submitted_at)
          RETURNING id, entry_date::TEXT AS entry_date
        `;

        if (!entry) continue;

        const clientId = typeof row.id === 'string' ? row.id : null;
        const serverId = typeof row.server_id === 'string' ? row.server_id : null;
        if (clientId) entryRefs.set(clientId, entry);
        if (serverId) entryRefs.set(serverId, entry);
        entryRefs.set(entry.id, entry);

        if (typeof row.sleep_hours === 'number') {
          const sleep = roundSleepMinutes(row.sleep_hours);
          await sql`
            INSERT INTO sleep_logs (daily_entry_id, patient_id, entry_date, hours, minutes)
            VALUES (${entry.id}::UUID, ${patientId}, ${entry.entry_date}, ${sleep.hours}, ${sleep.minutes})
            ON CONFLICT (daily_entry_id) DO UPDATE
              SET hours = EXCLUDED.hours,
                  minutes = EXCLUDED.minutes
          `;
        }

        if (typeof row.exercise_minutes === 'number') {
          await sql`
            INSERT INTO exercise_logs (daily_entry_id, patient_id, entry_date, duration_minutes)
            VALUES (${entry.id}::UUID, ${patientId}, ${entry.entry_date}, ${row.exercise_minutes})
            ON CONFLICT (daily_entry_id) DO UPDATE
              SET duration_minutes = EXCLUDED.duration_minutes
          `;
        }
      }

      async function resolveEntry(ref: unknown): Promise<{ id: string; entry_date: string } | null> {
        if (typeof ref !== 'string') return null;
        const mapped = entryRefs.get(ref);
        if (mapped) return mapped;
        const serverId = uuidOrNull(ref);
        if (!serverId) return null;
        const [entry] = await sql<{ id: string; entry_date: string }[]>`
          SELECT id, entry_date::TEXT AS entry_date
          FROM daily_entries
          WHERE id = ${serverId}::UUID AND patient_id = ${patientId}
          LIMIT 1
        `;
        if (entry) entryRefs.set(ref, entry);
        return entry ?? null;
      }

      for (const row of [
        ...(changes.daily_entry_triggers?.created ?? []),
        ...(changes.daily_entry_triggers?.updated ?? []),
      ]) {
        const entry = await resolveEntry(row.daily_entry_id);
        if (!entry) continue;
        const logId = uuidOrNull(row.server_id) ?? uuidOrNull(row.id);
        await sql`
          INSERT INTO trigger_logs (id, daily_entry_id, patient_id, trigger_id, entry_date, is_active, severity)
          VALUES (
            COALESCE(${logId}::UUID, gen_random_uuid()),
            ${entry.id}::UUID,
            ${patientId},
            ${(row.trigger_id as string)}::UUID,
            ${entry.entry_date},
            TRUE,
            ${(row.severity as number) ?? null}
          )
          ON CONFLICT (daily_entry_id, trigger_id) DO UPDATE
            SET is_active = EXCLUDED.is_active,
                severity = EXCLUDED.severity
        `;
      }

      for (const row of [
        ...(changes.daily_entry_symptoms?.created ?? []),
        ...(changes.daily_entry_symptoms?.updated ?? []),
      ]) {
        const entry = await resolveEntry(row.daily_entry_id);
        if (!entry) continue;
        const logId = uuidOrNull(row.server_id) ?? uuidOrNull(row.id);
        await sql`
          INSERT INTO symptom_logs (id, daily_entry_id, patient_id, symptom_id, entry_date, is_present, intensity)
          VALUES (
            COALESCE(${logId}::UUID, gen_random_uuid()),
            ${entry.id}::UUID,
            ${patientId},
            ${(row.symptom_id as string)}::UUID,
            ${entry.entry_date},
            TRUE,
            ${(row.severity as number) ?? null}
          )
          ON CONFLICT (daily_entry_id, symptom_id) DO UPDATE
            SET is_present = EXCLUDED.is_present,
                intensity = EXCLUDED.intensity
        `;
      }

      for (const row of [
        ...(changes.daily_entry_strategies?.created ?? []),
        ...(changes.daily_entry_strategies?.updated ?? []),
      ]) {
        const entry = await resolveEntry(row.daily_entry_id);
        if (!entry) continue;
        const logId = uuidOrNull(row.server_id) ?? uuidOrNull(row.id);
        const state = row.helped === false ? 'no' : 'yes';
        await sql`
          INSERT INTO wellness_logs (id, daily_entry_id, patient_id, strategy_id, entry_date, state)
          VALUES (
            COALESCE(${logId}::UUID, gen_random_uuid()),
            ${entry.id}::UUID,
            ${patientId},
            ${(row.strategy_id as string)}::UUID,
            ${entry.entry_date},
            ${state}
          )
          ON CONFLICT (daily_entry_id, strategy_id) DO UPDATE
            SET state = EXCLUDED.state
        `;
      }

      // -----------------------------------------------------------------------
      // Process journal_entries
      // -----------------------------------------------------------------------
      const journalCreated = changes.journal_entries?.created ?? [];
      const journalUpdated = changes.journal_entries?.updated ?? [];

      for (const row of journalCreated) {
        const entry = await resolveEntry(row.daily_entry_id);

        await sql`
          INSERT INTO journal_entries (patient_id, daily_entry_id, body, word_count, is_shared_with_care_team)
          VALUES (
            ${patientId},
            ${entry?.id ?? null},
            ${(row.body as string)},
            ${(row.word_count as number) ?? 0},
            ${Boolean(row.is_shared_with_care_team)}
          )
          ON CONFLICT DO NOTHING
        `;
      }

      for (const row of journalUpdated) {
        if (!row.server_id) continue;
        await sql`
          UPDATE journal_entries
          SET body = ${(row.body as string)},
              word_count = ${(row.word_count as number) ?? 0},
              is_shared_with_care_team = ${Boolean(row.is_shared_with_care_team)}
          WHERE id = ${(row.server_id as string)} AND patient_id = ${patientId}
        `;
      }

      // -----------------------------------------------------------------------
      // Secure messaging (Phase 2, additive — only schema_version >= 3 clients
      // ever send these tables). Server-wins throughout:
      //   * threads: created only, forced to this patient / 'active' / patient-
      //     authored; client updates to status/subject are ignored.
      //   * messages: append-only; client updates/deletes are ignored; the
      //     client_message_id (or the client row id) is the idempotency key so
      //     replayed pushes never duplicate. Bodies are encrypted on write and
      //     patient-authored plaintext is crisis-screened BEFORE encryption
      //     (routing signal only — delivery is never blocked).
      // -----------------------------------------------------------------------
      const pushedThreads = changes.message_threads?.created ?? [];
      const pushedMessages = changes.messages?.created ?? [];

      if (pushedThreads.length > 0 || pushedMessages.length > 0) {
        const [patientRow] = await sql<{ organisation_id: string }[]>`
          SELECT organisation_id FROM patients WHERE id = ${patientId} LIMIT 1
        `;
        const orgId = patientRow?.organisation_id;

        // Rows the server cannot map (non-UUID ids, missing subject, or an
        // unresolvable/inactive thread) are dropped by design — the server
        // cannot invent client mappings — but the drop must be OBSERVABLE:
        // counts + table names are logged below. PHI-free: never log subjects
        // or bodies.
        let droppedThreads = 0;
        let droppedMessages = 0;

        if (orgId) {
          for (const row of pushedThreads) {
            const threadId = uuidOrNull(row.server_id) ?? uuidOrNull(row.id);
            const subject =
              typeof row.subject === 'string' && row.subject.trim().length > 0
                ? row.subject.trim().slice(0, MESSAGING.THREAD_SUBJECT_MAX_CHARS)
                : null;
            if (!threadId || !subject) {
              droppedThreads += 1;
              continue;
            }
            await sql`
              INSERT INTO message_threads (
                id, organisation_id, patient_id, subject, status,
                created_by_type, created_by_id, response_expectation_hours
              ) VALUES (
                ${threadId}::UUID, ${orgId}::UUID, ${patientId}::UUID, ${subject}, 'active',
                'patient', ${patientId}::UUID, ${MESSAGING.RESPONSE_TIME_EXPECTATION_HOURS}
              )
              ON CONFLICT (id) DO NOTHING
            `;
          }

          for (const row of pushedMessages) {
            const threadRef = uuidOrNull(row.thread_id);
            const rawBody = typeof row.body === 'string' ? row.body.trim() : '';
            if (!threadRef || rawBody.length === 0) {
              droppedMessages += 1;
              continue;
            }
            const body = rawBody.slice(0, MESSAGING.MESSAGE_BODY_MAX_CHARS);

            // Never trust the client's patient/thread pairing
            const [thread] = await sql<{ id: string; organisation_id: string; status: string }[]>`
              SELECT id, organisation_id, status FROM message_threads
              WHERE id = ${threadRef}::UUID AND patient_id = ${patientId}::UUID
              LIMIT 1
            `;
            if (!thread || thread.status !== 'active') {
              droppedMessages += 1;
              continue;
            }

            const messageId = uuidOrNull(row.id);
            const clientMessageId = uuidOrNull(row.client_message_id) ?? messageId;
            const messageType = row.message_type === 'checkin_response' ? 'checkin_response' : 'text';
            const crisis = detectCrisisLanguage(body);
            const bodyEncrypted = await encryptField(thread.organisation_id, body);

            // INSERT + last_message_at + (on crisis) clinical_alert are atomic:
            // a crisis-flagged message must never persist without its alert
            // (mirrors the REST path in routes/messages). WebSocket publishes
            // stay OUTSIDE the transaction, fire-and-forget.
            const txResult = await sql.begin(async (trx) => {
              // postgres.js's TransactionSql type is Omit<Sql, ...>, which drops
              // the tagged-template call signatures — runtime shape is identical.
              const tx = trx as unknown as typeof sql;

              // The client's UUID id is preserved as the primary key (mirrors
              // the daily_entries convention). A replayed push can therefore
              // conflict on EITHER the primary key OR the client_message_id
              // idempotency index — the targetless ON CONFLICT treats both as
              // an idempotent replay.
              const [inserted] = await tx<{ id: string; created_at: string }[]>`
                INSERT INTO messages (
                  id, thread_id, sender_type, sender_id, message_type,
                  body_encrypted, client_message_id, crisis_language_detected
                ) VALUES (
                  COALESCE(${messageId}::UUID, gen_random_uuid()),
                  ${thread.id}::UUID, 'patient', ${patientId}::UUID, ${messageType},
                  ${bodyEncrypted}, ${clientMessageId}, ${crisis.detected}
                )
                ON CONFLICT DO NOTHING
                RETURNING id, created_at
              `;
              if (!inserted) return null; // idempotent replay — already delivered

              await tx`
                UPDATE message_threads
                SET last_message_at = ${inserted.created_at}
                WHERE id = ${thread.id}::UUID
              `;

              let alertId: string | null = null;
              if (crisis.detected) {
                const [alert] = await tx<{ id: string }[]>`
                  INSERT INTO clinical_alerts (
                    patient_id, organisation_id, alert_type, severity,
                    title, body, source_table, source_id, rule_key, rule_context
                  ) VALUES (
                    ${patientId}::UUID, ${thread.organisation_id}::UUID, 'safety_flag', 'critical',
                    ${MSG_CRISIS_ALERT_TITLE}, ${MSG_CRISIS_ALERT_BODY},
                    'messages', ${inserted.id}::UUID, ${MSG_CRISIS_RULE_KEY},
                    ${JSON.stringify({ categories: crisis.categories })}::JSONB
                  )
                  RETURNING id
                `;
                alertId = alert?.id ?? null;
              }

              return { messageId: inserted.id, createdAt: inserted.created_at, alertId };
            });
            if (!txResult) continue; // idempotent replay — already delivered

            if (txResult.alertId) {
              try {
                await publishAlert(patientId, thread.organisation_id, {
                  alertId: txResult.alertId,
                  severity: 'critical',
                  title: MSG_CRISIS_ALERT_TITLE,
                  ruleKey: MSG_CRISIS_RULE_KEY,
                  patientId,
                });
              } catch (err) {
                request.log.warn({ err }, '[sync] crisis alert WS publish failed');
              }
            }

            try {
              // STRICTLY identifiers + timestamps — no body/subject/PHI.
              await publishMessageCreated(thread.organisation_id, {
                threadId: thread.id,
                messageId: txResult.messageId,
                patientId,
                senderType: 'patient',
                createdAt: String(txResult.createdAt),
              });
            } catch (err) {
              request.log.warn({ err }, '[sync] message WS publish failed');
            }
          }
        } else {
          // No org row for this patient — nothing can be mapped.
          droppedThreads = pushedThreads.length;
          droppedMessages = pushedMessages.length;
        }

        if (droppedThreads > 0 || droppedMessages > 0) {
          // PHI-free by design: counts + table names only, never content.
          request.log.warn(
            { dropped: { message_threads: droppedThreads, messages: droppedMessages } },
            '[sync] messaging push dropped rows it could not map (non-UUID ids or ' +
              'unresolvable thread refs) — v3 clients must use UUID record ids',
          );
        }
      }

      await auditLog({
        actor: user,
        action: 'create',
        resourceType: 'sync_push',
        resourceId: patientId,
      });

      return reply.send({ success: true });
    },
  );
}

export default syncRoutes;
