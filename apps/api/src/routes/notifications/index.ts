// =============================================================================
// COPE API — Notification preference routes (patient-facing + clinician)
// GET  /api/v1/notifications/prefs                  — read patient notification preferences
// PUT  /api/v1/notifications/prefs                  — update preferences + register push token
// POST /api/v1/notifications/send-assessment-request — clinician → patient push
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import { config } from '../../config.js';
import { ASSESSMENT_DISPLAY_COPY, ASSESSMENT_SCALE_VALUES, UuidSchema } from '@cope/shared';
import {
  assertPhiSafePushPayload,
  buildAssessmentRequestPushPayload,
} from '../../services/pushPayloadPolicy.js';
import {
  getNotificationPrefsRouteSchema,
  registerPushTokenRouteSchema,
  updateNotificationPrefsRouteSchema,
} from '../mobile-openapi-schemas.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

async function sendPatientPush(
  pushToken: string,
  title: string,
  body: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  if (!config.expoPushAccessToken) {
    console.warn(
      '[notifications] EXPO_PUSH_ACCESS_TOKEN/EXPO_ACCESS_TOKEN not set — skipping push',
    );
    return;
  }
  await fetch(EXPO_PUSH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.expoPushAccessToken}`,
    },
    body: JSON.stringify([
      {
        to: pushToken,
        title,
        body,
        data,
        sound: 'default',
        priority: 'high',
        channelId: 'assessments',
      },
    ]),
  }).catch((err: unknown) => console.error('[notifications] Expo push error:', err));
}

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

async function upsertPatientNotificationPrefs(
  patientId: string,
  body: UpdatePrefs,
): Promise<PatientNotificationPrefsRow> {
  const tokenUpdatedAt = body.push_token != null ? new Date() : null;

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
  // POST /notifications/send-assessment-request — clinician sends assessment push
  // Clinician auth required; validates care-team membership.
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

      const { sub: clinicianId } = request.user as { sub: string };

      // Verify care-team membership
      const [access] = await sql<{ id: string }[]>`
      SELECT ctm.id FROM care_team_members ctm
      WHERE ctm.patient_id   = ${body.patient_id}
        AND ctm.clinician_id = ${clinicianId}::UUID
        AND ctm.unassigned_at IS NULL
    `;
      if (!access) {
        return reply
          .status(403)
          .send({
            success: false,
            error: { code: 'FORBIDDEN', message: "Not on this patient's care team" },
          });
      }

      // Fetch patient push token. The push body remains generic and PHI-safe.
      const [prefs] = await sql<{ push_token: string | null }[]>`
      SELECT push_token FROM patient_notification_preferences
      WHERE patient_id = ${body.patient_id} LIMIT 1
    `;

      const pushToken = prefs?.push_token;
      if (!pushToken) {
        return reply.status(422).send({
          success: false,
          error: {
            code: 'NO_PUSH_TOKEN',
            message: 'Patient does not have a registered push token',
          },
        });
      }

      const push = buildAssessmentRequestPushPayload();
      assertPhiSafePushPayload(push);
      await sendPatientPush(pushToken, push.title, push.body, push.data);

      const display = ASSESSMENT_DISPLAY_COPY[body.scale];
      return reply.status(200).send({
        success: true,
        data: {
          sent: true,
          scale: body.scale,
          patient_title: display.patientTitle,
          clinician_label: display.clinicianLabel,
        },
      });
    },
  );
}
