// =============================================================================
// COPE API — Pre-Visit Story & Shared Agenda routes (Wave 3.1)
// GET /api/v1/pre-visit/current              — patient's 14-day digest + agenda
// PUT /api/v1/pre-visit/current/agenda       — update & optionally share agenda
// GET /api/v1/pre-visit/patient/:patientId   — clinician view (only if shared!)
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  UuidSchema,
  UpdatePreVisitAgendaSchema,
  type PreVisitAgendaItem,
} from '@cope/shared';
import {
  getPreVisitCurrentRouteSchema,
  updatePreVisitAgendaRouteSchema,
} from '../mobile-openapi-schemas.js';
import { formatDateInTimezone } from '../daily-entries/index.js';
import { registerClinicianResponses } from './responses.js';

interface SummaryRow {
  entry_date: string;
  check_in_mode: string | null;
  mood: number | null;
  anxiety_score: number | null;
  mania_score: number | null;
  sleep_total_minutes: number | null;
}

interface AgendaRow {
  id: string;
  window_days: number;
  agenda_items: PreVisitAgendaItem[];
  shared_with_care_team: boolean;
  shared_at: string | null;
  revision: number;
  updated_at: string;
  acknowledged_at?: string | null;
  acknowledged_by_display?: string | null;
  can_review?: boolean;
}

export function buildPreVisitDigest(entries: SummaryRow[]) {
  const daysPresent = new Set(entries.map((e) => String(e.entry_date).slice(0, 10))).size;
  const heavyDays = entries.filter((e) => e.check_in_mode === 'heavy_day').length;

  const moods = entries.map((e) => e.mood).filter((v): v is number => typeof v === 'number');
  const anxieties = entries.map((e) => e.anxiety_score).filter((v): v is number => typeof v === 'number');
  const sleeps = entries
    .map((e) => (typeof e.sleep_total_minutes === 'number' ? e.sleep_total_minutes / 60 : null))
    .filter((v): v is number => v !== null);

  const avg = (nums: number[]) =>
    nums.length === 0 ? null : Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;

  const avgMood = avg(moods);
  const avgAnxiety = avg(anxieties);
  const avgSleep = avg(sleeps);

  const sleepDropNights =
    avgSleep === null
      ? 0
      : sleeps.filter((h) => h <= avgSleep - 2 || h < 5).length;

  const notableShifts: string[] = [];
  if (daysPresent > 0) {
    notableShifts.push(`You showed up on ${daysPresent} of the last 14 days.`);
  }
  if (sleepDropNights > 0) {
    notableShifts.push(
      `Sleep dropped noticeably on ${sleepDropNights} ${sleepDropNights === 1 ? 'night' : 'nights'}.`,
    );
  }
  if (heavyDays > 0) {
    notableShifts.push(
      `${heavyDays} ${heavyDays === 1 ? 'day felt' : 'days felt'} especially heavy.`,
    );
  }

  return {
    window_days: 14,
    days_present: daysPresent,
    heavy_day_count: heavyDays,
    avg_mood: avgMood,
    mood_min: moods.length ? Math.min(...moods) : null,
    mood_max: moods.length ? Math.max(...moods) : null,
    avg_anxiety: avgAnxiety,
    avg_sleep_hours: avgSleep,
    sleep_drop_nights: sleepDropNights,
    notable_shifts: notableShifts,
  };
}

function defaultStarterAgenda(notableShifts: string[]): PreVisitAgendaItem[] {
  const items: PreVisitAgendaItem[] = [];
  if (notableShifts.some((s) => s.includes('Sleep dropped'))) {
    items.push({
      id: 'auto-sleep',
      text: 'Talk through recent changes in my sleep rhythm',
      included: true,
      source: 'auto',
    });
  }
  if (notableShifts.some((s) => s.includes('heavy'))) {
    items.push({
      id: 'auto-heavy',
      text: 'Check in on the heavier days I had recently',
      included: true,
      source: 'auto',
    });
  }
  items.push({
    id: 'auto-meds',
    text: 'Review how my current plan or medications are feeling',
    included: true,
    source: 'auto',
  });
  return items;
}

export default async function preVisitRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };
  registerClinicianResponses(fastify);

  // ---------------------------------------------------------------------------
  // GET /api/v1/pre-visit/current — patient's 14-day digest + editable agenda
  // ---------------------------------------------------------------------------
  fastify.get('/current', { ...auth, schema: getPreVisitCurrentRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Patient access only' },
      });
    }

    const patientId = request.user.sub;

    const [patientRow] = await sql<{ timezone: string | null }[]>`
      SELECT timezone FROM patients
      WHERE id = ${patientId} AND organisation_id = ${request.user.org_id} AND is_active = TRUE
    `;
    if (!patientRow) {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
    }
    const now = new Date();
    const today = formatDateInTimezone(patientRow?.timezone, now);
    // Exact 14-calendar-day inclusive window [today - 13d, today]
    const since = formatDateInTimezone(patientRow?.timezone, new Date(now.getTime() - 13 * 24 * 60 * 60 * 1000));

    const [entries, medStats, latestAssessments, agendaRows] = await Promise.all([
      sql<SummaryRow[]>`
        SELECT de.entry_date, de.check_in_mode, de.mood, de.anxiety_score, de.mania_score,
               sl.total_minutes AS sleep_total_minutes
        FROM daily_entries de
        LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
        WHERE de.patient_id = ${patientId}
          AND de.entry_date >= ${since}
          AND de.entry_date <= ${today}
          AND de.submitted_at IS NOT NULL
        ORDER BY de.entry_date DESC
      `,
      sql<{ total: string; taken: string }[]>`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE taken = TRUE) AS taken
        FROM medication_adherence_logs
        WHERE patient_id = ${patientId}
          AND entry_date >= ${since}
          AND entry_date <= ${today}
      `,
      sql<{ scale: string; total_score: number; completed_at: string }[]>`
        SELECT DISTINCT ON (scale) scale, score AS total_score, completed_at
        FROM validated_assessments
        WHERE patient_id = ${patientId}
        ORDER BY scale, completed_at DESC
      `,
      sql<AgendaRow[]>`
        SELECT a.id, a.window_days, a.agenda_items, a.shared_with_care_team, a.shared_at,
               a.revision, a.updated_at, r.acknowledged_at,
               NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS acknowledged_by_display
        FROM pre_visit_agendas a
        LEFT JOIN pre_visit_agenda_reviews r
          ON r.agenda_id = a.id AND r.revision = a.revision AND a.shared_with_care_team
        LEFT JOIN clinicians c ON c.id = r.acknowledged_by AND c.organisation_id = a.organisation_id
        WHERE a.patient_id = ${patientId} AND a.organisation_id = ${request.user.org_id}
        LIMIT 1
      `,
    ]);

    const digest = buildPreVisitDigest(entries);
    const totalMeds = Number(medStats[0]?.total ?? '0');
    const takenMeds = Number(medStats[0]?.taken ?? '0');
    const medicationAdherencePct =
      totalMeds > 0 ? Math.round((takenMeds / totalMeds) * 100) : null;

    const savedAgenda = agendaRows[0];
    const agenda = savedAgenda
      ? {
          id: savedAgenda.id,
          items: Array.isArray(savedAgenda.agenda_items) ? savedAgenda.agenda_items : [],
          shared_with_care_team: Boolean(savedAgenda.shared_with_care_team),
          shared_at: savedAgenda.shared_at,
          revision: savedAgenda.revision,
          updated_at: savedAgenda.updated_at,
          acknowledged_at: savedAgenda.shared_with_care_team ? savedAgenda.acknowledged_at ?? null : null,
          acknowledged_by_display: savedAgenda.shared_with_care_team ? savedAgenda.acknowledged_by_display ?? null : null,
        }
      : {
          id: null,
          items: defaultStarterAgenda(digest.notable_shifts),
          shared_with_care_team: false,
          shared_at: null,
          revision: 0,
          updated_at: null,
          acknowledged_at: null,
          acknowledged_by_display: null,
        };

    return reply.send({
      success: true,
      data: {
        summary: {
          ...digest,
          medication_adherence_pct: medicationAdherencePct,
          latest_assessments: latestAssessments,
        },
        agenda,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // PUT /api/v1/pre-visit/current/agenda — save editable agenda & share toggle
  // ---------------------------------------------------------------------------
  fastify.put('/current/agenda', { ...auth, schema: updatePreVisitAgendaRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Patient access only' },
      });
    }

    const body = UpdatePreVisitAgendaSchema.parse(request.body);
    const patientId = request.user.sub;

    const txResult = await sql.begin(async (trx) => {
      const tx = trx as unknown as typeof sql;

      // Serialize concurrent agenda writes per patient (incl. first create with base_revision=0)
      await tx`
        SELECT pg_advisory_xact_lock(hashtextextended(${`pre_visit:${patientId}`}, 0))
      `;

      const [existing] = await tx<AgendaRow[]>`
        SELECT id, window_days, agenda_items, shared_with_care_team, shared_at, revision, updated_at
        FROM pre_visit_agendas
        WHERE patient_id = ${patientId}
          AND organisation_id = ${request.user.org_id}
          AND EXISTS (
            SELECT 1 FROM patients p
            WHERE p.id = pre_visit_agendas.patient_id
              AND p.organisation_id = pre_visit_agendas.organisation_id AND p.is_active
          )
        LIMIT 1
        FOR UPDATE
      `;

      const currentRevision = existing?.revision ?? 0;
      if (body.base_revision !== undefined && body.base_revision !== currentRevision) {
        return { kind: 'conflict' as const, existing };
      }

      const nextShared =
        body.shared_with_care_team !== undefined
          ? body.shared_with_care_team
          : Boolean(existing?.shared_with_care_team);
      const newlyShared = nextShared && !existing?.shared_with_care_team;
      const nextRevision = currentRevision + 1;

      const [saved] = await tx<AgendaRow[]>`
        INSERT INTO pre_visit_agendas (
          organisation_id, patient_id, agenda_items, shared_with_care_team, shared_at, revision, updated_at
        )
        SELECT
          p.organisation_id, p.id, ${JSON.stringify(body.items)}::text::jsonb,
          ${nextShared}, ${nextShared ? new Date().toISOString() : null}, ${nextRevision}, NOW()
        FROM patients p
        WHERE p.id = ${patientId} AND p.organisation_id = ${request.user.org_id} AND p.is_active
        ON CONFLICT (patient_id) DO UPDATE
          SET agenda_items          = EXCLUDED.agenda_items,
              shared_with_care_team = EXCLUDED.shared_with_care_team,
              shared_at             = CASE
                                        WHEN EXCLUDED.shared_with_care_team AND pre_visit_agendas.shared_at IS NULL THEN NOW()
                                        WHEN NOT EXCLUDED.shared_with_care_team THEN NULL
                                        ELSE pre_visit_agendas.shared_at
                                      END,
              revision              = ${nextRevision},
              updated_at            = NOW()
        WHERE pre_visit_agendas.organisation_id = EXCLUDED.organisation_id
        RETURNING id, window_days, agenda_items, shared_with_care_team, shared_at, revision, updated_at
      `;
      if (!saved) return { kind: 'missing' as const };

      if (newlyShared) {
        await tx`
          INSERT INTO stickiness_telemetry_events (organisation_id, event_type)
          VALUES (${request.user.org_id}, 'pre_visit_shared')
        `;
      }

      return { kind: 'ok' as const, saved, newlyShared };
    });

    if (txResult.kind === 'missing') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
    }
    if (txResult.kind === 'conflict') {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Pre-visit agenda revision conflict',
          canonical: txResult.existing ?? null,
        },
      });
    }

    if (txResult.newlyShared && typeof request.auditMutation === 'function') {
      await request.auditMutation('share', patientId, 'pre_visit_agenda', txResult.saved.id);
    }

    return reply.send({
      success: true,
      data: {
        id: txResult.saved.id,
        items: Array.isArray(txResult.saved.agenda_items) ? txResult.saved.agenda_items : body.items,
        shared_with_care_team: Boolean(txResult.saved.shared_with_care_team),
        shared_at: txResult.saved.shared_at,
        revision: txResult.saved.revision,
        updated_at: txResult.saved.updated_at,
        acknowledged_at: null,
        acknowledged_by_display: null,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/v1/pre-visit/patient/:patientId — clinician view (only if shared!)
  // ---------------------------------------------------------------------------
  fastify.get('/patient/:patientId', auth, async (request, reply) => {
    if (request.user.role !== 'clinician' && request.user.role !== 'admin') {
      return reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Clinician access only' },
      });
    }

    const { patientId } = z.object({ patientId: UuidSchema }).parse(request.params);

    // "Shared with my care team" means exactly that: active care-team members and
    // org admins only (OQ-009). Everyone else gets the same 404 as "not shared".
    const [agenda] = await sql<AgendaRow[]>`
      SELECT a.id, a.window_days, a.agenda_items, a.shared_with_care_team, a.shared_at,
             a.revision, a.updated_at, r.acknowledged_at,
             witness_care_team_member(a.patient_id, a.organisation_id, viewer.id) AS can_review,
             NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS acknowledged_by_display
      FROM pre_visit_agendas a
      JOIN patients p ON p.id = a.patient_id AND p.organisation_id = a.organisation_id AND p.is_active
      JOIN clinicians viewer ON viewer.id = ${request.user.sub}::UUID
        AND viewer.organisation_id = a.organisation_id AND viewer.is_active
      LEFT JOIN pre_visit_agenda_reviews r ON r.agenda_id = a.id AND r.revision = a.revision
      LEFT JOIN clinicians c ON c.id = r.acknowledged_by AND c.organisation_id = a.organisation_id
      WHERE a.patient_id = ${patientId}
        AND a.organisation_id = ${request.user.org_id}
        AND a.shared_with_care_team = TRUE
        AND (
          viewer.role = 'admin'
          OR EXISTS (
            SELECT 1 FROM care_team_members ctm
            WHERE ctm.patient_id = a.patient_id AND ctm.clinician_id = viewer.id
              AND ctm.assigned_at <= NOW() AND ctm.unassigned_at IS NULL
          )
        )
      LIMIT 1
    `;

    if (!agenda) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'No shared pre-visit agenda for this patient' },
      });
    }

    if (typeof request.auditAccess === 'function') {
      await request.auditAccess(patientId, 'pre_visit_agenda', agenda.id);
    }

    const includedOnly = (Array.isArray(agenda.agenda_items) ? agenda.agenda_items : []).filter(
      (item) => item.included,
    );

    return reply.send({
      success: true,
      data: {
        id: agenda.id,
        patient_id: patientId,
        items: includedOnly,
        can_review: agenda.can_review === true && includedOnly.length > 0,
        shared_at: agenda.shared_at,
        revision: agenda.revision,
        updated_at: agenda.updated_at,
        acknowledged_at: agenda.acknowledged_at ?? null,
        acknowledged_by_display: agenda.acknowledged_by_display ?? null,
      },
    });
  });
}
