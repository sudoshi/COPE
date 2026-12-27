// =============================================================================
// COPE API — Notification preference routes (patient-facing + clinician)
// GET  /api/v1/notifications/prefs                  — read patient notification preferences
// PUT  /api/v1/notifications/prefs                  — update preferences + register push token
// POST /api/v1/notifications/send-assessment-request — clinician request + optional push
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import { ASSESSMENT_DISPLAY_COPY, ASSESSMENT_SCALE_VALUES, UuidSchema } from '@cope/shared';
import { decryptField, encryptField } from '../../services/field-encryption.js';
import { classifyPushToken } from '../../services/push-delivery.js';
import { canContactPatient, notifyPatient } from './care-team.js';
import {
  getNotificationPrefsRouteSchema,
  registerPushTokenRouteSchema,
  updateNotificationPrefsRouteSchema,
} from '../mobile-openapi-schemas.js';

const UpdatePrefsSchema = z.object({
  daily_reminder_enabled: z.boolean().optional(),
  daily_reminder_time: z
    .string()
    .regex(/^\d{2}:\d{2}$/, 'Must be HH:MM format')
    .optional(),
  medication_reminder_enabled: z.boolean().optional(),
  streak_notifications: z.boolean().optional(),
  appointment_reminders: z.boolean().optional(),
  push_token: z.string().max(512).nullable().optional(),
});
const RegisterPushTokenSchema = z.object({
  push_token: z.string().min(1).max(512),
});

type UpdatePrefs = z.infer<typeof UpdatePrefsSchema>;
type PatientNotificationPrefsRow = {
  id: string;
  daily_reminder_enabled: boolean;
  daily_reminder_time: string;
  medication_reminder_enabled: boolean;
  streak_notifications: boolean;
  appointment_reminders: boolean;
  push_token: string | null;
  updated_at: string;
};

async function syncPatientPushTokenRow(patientId: string, rawToken: string | null | undefined): Promise<void> {
  if (!rawToken) return;
  const classified = classifyPushToken(rawToken);
  if (classified.platform !== 'apns' && classified.platform !== 'expo') return;
  await sql`
    INSERT INTO patient_push_tokens (patient_id, platform, token, last_seen_at)
    VALUES (${patientId}::UUID, ${classified.platform}, ${classified.token}, NOW())
    ON CONFLICT (patient_id, platform, token) DO UPDATE
      SET last_seen_at = NOW()
  `;
}

async function upsertPatientNotificationPrefs(
  patientId: string,
  body: UpdatePrefs,
): Promise<PatientNotificationPrefsRow> {
  const tokenUpdatedAt = body.push_token != null ? new Date() : null;
  await syncPatientPushTokenRow(patientId, body.push_token);

  // Use UPDATE … WHERE + INSERT fallback pattern to avoid complex UPSERT
  const [existing] = await sql<{ id: string }[]>`
    SELECT id FROM patient_notification_preferences WHERE patient_id = ${patientId} LIMIT 1
  `;

  if (existing) {
    const [updated] = await sql<PatientNotificationPrefsRow[]>`
      UPDATE patient_notification_preferences SET
        daily_reminder_enabled      = COALESCE(${body.daily_reminder_enabled ?? null}, daily_reminder_enabled),
        daily_reminder_time         = COALESCE(${body.daily_reminder_time ?? null}::TIME, daily_reminder_time),
        medication_reminder_enabled = COALESCE(${body.medication_reminder_enabled ?? null}, medication_reminder_enabled),
        streak_notifications        = COALESCE(${body.streak_notifications ?? null}, streak_notifications),
        appointment_reminders       = COALESCE(${body.appointment_reminders ?? null}, appointment_reminders),
        push_token                  = COALESCE(${body.push_token ?? null}, push_token),
        push_token_updated_at       = COALESCE(${tokenUpdatedAt}, push_token_updated_at),
        updated_at                  = NOW()
      WHERE patient_id = ${patientId}
      RETURNING id, daily_reminder_enabled, daily_reminder_time::TEXT AS daily_reminder_time,
                medication_reminder_enabled, streak_notifications,
                appointment_reminders, push_token, updated_at
    `;
    return updated!;
  }

  const [created] = await sql<PatientNotificationPrefsRow[]>`
    INSERT INTO patient_notification_preferences (
      patient_id, daily_reminder_enabled, daily_reminder_time,
      medication_reminder_enabled, streak_notifications,
      appointment_reminders, push_token, push_token_updated_at
    )
    VALUES (
      ${patientId},
      ${body.daily_reminder_enabled ?? true},
      ${body.daily_reminder_time ?? '20:00'}::TIME,
      ${body.medication_reminder_enabled ?? true},
      ${body.streak_notifications ?? true},
      ${body.appointment_reminders ?? true},
      ${body.push_token ?? null},
      ${tokenUpdatedAt}
    )
    RETURNING id, daily_reminder_enabled, daily_reminder_time::TEXT AS daily_reminder_time,
              medication_reminder_enabled, streak_notifications,
              appointment_reminders, push_token, updated_at
  `;
  return created!;
}

export default async function notificationRoutes(fastify: FastifyInstance): Promise<void> {
  const patientOnly = { preHandler: [fastify.requireRole(['patient'])] };

  // ---------------------------------------------------------------------------
  // GET /notifications/prefs — patient reads their notification prefs
  // ---------------------------------------------------------------------------
  fastify.get(
    '/prefs',
    { ...patientOnly, schema: getNotificationPrefsRouteSchema },
    async (request, reply) => {
      const patientId = request.user.sub;

      const [prefs] = await sql`
      SELECT id, daily_reminder_enabled, daily_reminder_time,
             medication_reminder_enabled, streak_notifications,
             appointment_reminders, push_token, updated_at
      FROM patient_notification_preferences
      WHERE patient_id = ${patientId}
      LIMIT 1
    `;

      if (!prefs) {
        // Insert defaults and return
        const [created] = await sql`
        INSERT INTO patient_notification_preferences (patient_id)
        VALUES (${patientId})
        ON CONFLICT (patient_id) DO UPDATE SET updated_at = NOW()
        RETURNING id, daily_reminder_enabled, daily_reminder_time,
                  medication_reminder_enabled, streak_notifications,
                  appointment_reminders, push_token, updated_at
      `;
        return reply.send({ success: true, data: created });
      }

      return reply.send({ success: true, data: prefs });
    },
  );

  // ---------------------------------------------------------------------------
  // PUT /notifications/prefs — patient updates notification prefs
  // ---------------------------------------------------------------------------
  fastify.put(
    '/prefs',
    { ...patientOnly, schema: updateNotificationPrefsRouteSchema },
    async (request, reply) => {
      const patientId = request.user.sub;
      const body = UpdatePrefsSchema.parse(request.body);
      const prefs = await upsertPatientNotificationPrefs(patientId, body);

      return reply.send({ success: true, data: prefs });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /notifications/push-token — patient registers or replaces push token
  // ---------------------------------------------------------------------------
  fastify.post(
    '/push-token',
    { ...patientOnly, schema: registerPushTokenRouteSchema },
    async (request, reply) => {
      const patientId = request.user.sub;
      const body = RegisterPushTokenSchema.parse(request.body);
      const prefs = await upsertPatientNotificationPrefs(patientId, body);

      return reply.send({
        success: true,
        data: {
          push_token: prefs.push_token,
          updated_at: prefs.updated_at,
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /notifications/send-assessment-request — one pending request per scale.
  // ---------------------------------------------------------------------------
  fastify.post(
    '/send-assessment-request',
    { preHandler: [fastify.requireRole(['clinician', 'admin'])] },
    async (request, reply) => {
      const body = z
        .object({
          patient_id: UuidSchema,
          scale: z.enum(ASSESSMENT_SCALE_VALUES),
          message: z.string().max(200).optional(),
        })
        .parse(request.body);

      const { sub: clinicianId, org_id: orgId } = request.user;
      const { patient_id: patientId, scale } = body;
      const forbidden = () => reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: "Not on this patient's care team" },
      });
      if (!(await canContactPatient(request.user, patientId))) return forbidden();

      const note = body.message?.trim() || null;
      const encrypted = note ? await encryptField(orgId, note) : null;
      const saved = await sql.begin(async (trx) => {
        const tx = trx as unknown as typeof sql;
        // Serialize even the first request. Retry equality is checked under the
        // lock because two encryptions of an identical note differ on disk.
        const key = `assessment_request:${patientId.toLowerCase()}:${scale}`;
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        const [current] = await tx<{
          id: string; requested_by: string; clinician_note_encrypted: string | null;
        }[]>`
          SELECT id, requested_by, clinician_note_encrypted
          FROM assessment_requests
          WHERE patient_id = ${patientId} AND organisation_id = ${orgId} AND scale = ${scale}
            AND witness_care_team_member(patient_id, organisation_id, ${clinicianId})
          FOR UPDATE
        `;
        if (current?.requested_by === clinicianId) {
          const same = note && current.clinician_note_encrypted
            ? note === await decryptField(orgId, current.clinician_note_encrypted)
            : !note && !current.clinician_note_encrypted;
          if (same) return { id: current.id, duplicate: true };
        }

        const [row] = await tx<{ id: string }[]>`
          INSERT INTO assessment_requests
            (organisation_id, patient_id, scale, requested_by, clinician_note_encrypted)
          SELECT ${orgId}, ${patientId}, ${scale}, ${clinicianId}, ${encrypted}
          WHERE witness_care_team_member(${patientId}, ${orgId}, ${clinicianId})
          ON CONFLICT (patient_id, scale) DO UPDATE
          SET id = EXCLUDED.id,
              requested_at = EXCLUDED.requested_at,
              requested_by = EXCLUDED.requested_by,
              clinician_note_encrypted = EXCLUDED.clinician_note_encrypted
          WHERE assessment_requests.organisation_id = EXCLUDED.organisation_id
          RETURNING id
        `;
        return row ? { id: row.id, duplicate: false } : null;
      });
      if (!saved) return forbidden();
      if (saved.duplicate) {
        await request.auditAccess(patientId, 'assessment_request', saved.id);
      } else {
        await request.auditMutation('create', patientId, 'assessment_request', saved.id);
      }
      const delivery = saved.duplicate
        ? { sent: false, suppressed_reason: 'already_requested' }
        : await notifyPatient(patientId, 'request');

      const display = ASSESSMENT_DISPLAY_COPY[body.scale];
      return reply.status(200).send({
        success: true,
        data: {
          ...delivery,
          scale: body.scale,
          patient_title: display.patientTitle,
          clinician_label: display.clinicianLabel,
        },
      });
    },
  );
}
