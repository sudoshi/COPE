// =============================================================================
// COPE API — Patient self-management routes (patient-role only)
// All routes prefixed at /api/v1/patients/me
//
// GET    /patients/me                         — own profile
// PATCH  /patients/me                         — update preferred_name / timezone
// GET    /patients/me/symptoms                — tracked symptom list
// POST   /patients/me/symptoms                — add symptom to tracking list
// DELETE /patients/me/symptoms/:symptomId     — remove symptom
// GET    /patients/me/triggers                — tracked trigger list
// POST   /patients/me/triggers                — add trigger
// DELETE /patients/me/triggers/:triggerId     — remove trigger
// GET    /patients/me/strategies              — tracked wellness strategies
// POST   /patients/me/strategies              — add strategy
// DELETE /patients/me/strategies/:strategyId  — remove strategy
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  UuidSchema,
  IntakeSchema,
  PaginationSchema,
  TrackingProfilePatchSchema,
  type TrackingProfile,
} from '@cope/shared';
import {
  addPatientStrategyRouteSchema,
  addPatientSymptomRouteSchema,
  addPatientTriggerRouteSchema,
  createPatientDeleteRequestRouteSchema,
  createPatientExportRouteSchema,
  deletePatientStrategyRouteSchema,
  deletePatientSymptomRouteSchema,
  deletePatientTriggerRouteSchema,
  getPatientAccessLogRouteSchema,
  getPatientDeleteRequestRouteSchema,
  getPatientMeRouteSchema,
  listPatientExportsRouteSchema,
  listPatientStrategiesRouteSchema,
  listPatientSymptomsRouteSchema,
  listPatientTriggersRouteSchema,
  updatePatientIntakeRouteSchema,
  updatePatientMeRouteSchema,
} from '../mobile-openapi-schemas.js';

// Valid IANA timezone identifiers (Node 22: Intl.supportedValuesOf). Junk
// values stored here later throw inside SQL `AT TIME ZONE` expressions, so
// they must be rejected at the door. Computed once at module scope.
const SUPPORTED_TIMEZONES = new Set(Intl.supportedValuesOf('timeZone'));

const PatchMeSchema = z.object({
  preferred_name: z.string().max(100).optional(),
  timezone: z.string().max(60)
    .refine((tz) => SUPPORTED_TIMEZONES.has(tz), {
      message: 'timezone must be a valid IANA timezone identifier (e.g. "America/New_York")',
    })
    .optional(),
  tracking_profile: TrackingProfilePatchSchema.optional(),
}).strict();

const DeleteRequestBodySchema = z.object({
  reason: z.string().max(500).nullable().optional(),
}).strict().nullable().optional();

interface PatientMeRow {
  id: string;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  email: string | null;
  date_of_birth: string;
  status: string;
  risk_level: string;
  tracking_streak: number;
  longest_streak: number;
  last_checkin_at: string | null;
  timezone: string;
  onboarding_complete: boolean;
  created_at?: string | Date | null;
  bipolar_pole_care_plan?: boolean | null;
  bipolar_pole_opt_in?: boolean | null;
  check_in_mode_default?: 'quick' | 'full' | null;
  am_pm_split_enabled?: boolean | null;
  reminders_paused_until?: string | Date | null;
  tracking_profile_revision?: number | null;
}

function toRfc3339OrNull(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

/**
 * Resolves the canonical patient tracking_profile from DB columns.
 * Missing/null columns safely default to unknown ("none"), "quick", and no inferred diagnosis.
 * Care-plan bipolar enablement ALWAYS takes precedence and is read-only to patients.
 */
export function resolveTrackingProfile(row: Partial<PatientMeRow>): TrackingProfile {
  const carePlan = Boolean(row.bipolar_pole_care_plan);
  const optIn = Boolean(row.bipolar_pole_opt_in);
  const source: TrackingProfile['bipolar_pole_source'] = carePlan
    ? 'care_plan'
    : optIn
      ? 'patient'
      : 'none';
  const modeDefault: TrackingProfile['check_in_mode_default'] =
    row.check_in_mode_default === 'full' ? 'full' : 'quick';
  const revision =
    typeof row.tracking_profile_revision === 'number' && row.tracking_profile_revision >= 1
      ? row.tracking_profile_revision
      : 1;

  return {
    bipolar_pole_enabled: carePlan || optIn,
    bipolar_pole_source: source,
    bipolar_pole_opt_in: optIn,
    check_in_mode_default: modeDefault,
    am_pm_split_enabled: Boolean(row.am_pm_split_enabled),
    reminders_paused_until: toRfc3339OrNull(row.reminders_paused_until),
    revision,
  };
}

function formatPatientMeResponse(row: PatientMeRow) {
  return {
    id: row.id,
    first_name: row.first_name,
    last_name: row.last_name,
    preferred_name: row.preferred_name,
    email: row.email,
    date_of_birth: row.date_of_birth,
    status: row.status,
    risk_level: row.risk_level,
    tracking_streak: row.tracking_streak,
    longest_streak: row.longest_streak,
    last_checkin_at: row.last_checkin_at,
    timezone: row.timezone,
    onboarding_complete: row.onboarding_complete,
    created_at: toRfc3339OrNull(row.created_at),
    tracking_profile: resolveTrackingProfile(row),
    role: 'patient' as const,
  };
}

const SURFACE_LABELS: Record<string, string> = {
  patient_record: 'Patient profile',
  daily_entries: 'Daily check-ins',
  daily_entry: 'Daily check-ins',
  journal: 'Journal',
  journal_entry: 'Journal',
  messages: 'Care team messages',
  message: 'Care team messages',
  assessments: 'Clinical assessments',
  assessment: 'Clinical assessments',
  medications: 'Medications',
  safety_plan: 'Safety plan',
  insights: 'Insights & trends',
  consent: 'Consent & privacy',
};

function friendlySurfaceLabel(resourceType: string): string {
  const normalized = resourceType.trim().toLowerCase();
  return SURFACE_LABELS[normalized] ?? 'Care record';
}

const HIPAA_RETENTION_NOTICE =
  'Your account access, refresh tokens, push tokens, and active patient session have been revoked and queued for purge. Append-only HIPAA compliance audit logs are retained as required by law.';

const AddItemSchema = z.object({
  id: UuidSchema,  // catalogue item id
});

export default async function patientMeRoutes(fastify: FastifyInstance): Promise<void> {
  // All routes in this plugin require auth — patient role enforced per route
  const auth = { preHandler: [fastify.authenticate] };

  // ---------------------------------------------------------------------------
  // GET /patients/me — own profile + server-resolved tracking_profile
  // ---------------------------------------------------------------------------
  fastify.get('', { ...auth, schema: getPatientMeRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const [patient] = await sql<PatientMeRow[]>`
      SELECT id, first_name, last_name, preferred_name, email, date_of_birth,
             status, risk_level, tracking_streak, longest_streak,
             last_checkin_at, timezone, onboarding_complete, created_at,
             bipolar_pole_care_plan, bipolar_pole_opt_in,
             check_in_mode_default, am_pm_split_enabled,
             reminders_paused_until, tracking_profile_revision
      FROM patients
      WHERE id = ${request.user.sub}
        AND is_active = TRUE
      LIMIT 1
    `;

    if (!patient) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
    }

    return reply.send({ success: true, data: formatPatientMeResponse(patient) });
  });

  // ---------------------------------------------------------------------------
  // PATCH /patients/me — update preferred_name, timezone, and/or partial
  // tracking_profile preferences (server resolves care-plan flags; 409 on
  // tracking_profile.base_revision conflict with canonical state).
  // ---------------------------------------------------------------------------
  fastify.patch('', { ...auth, schema: updatePatientMeRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const updates = PatchMeSchema.parse(request.body);
    const tp = updates.tracking_profile;
    const hasTopLevelUpdate = updates.preferred_name !== undefined || updates.timezone !== undefined;
    const hasTrackingPrefUpdate =
      tp !== undefined &&
      (tp.bipolar_pole_opt_in !== undefined ||
        tp.check_in_mode_default !== undefined ||
        tp.am_pm_split_enabled !== undefined ||
        tp.reminders_paused_until !== undefined);

    if (!hasTopLevelUpdate && !hasTrackingPrefUpdate) {
      return reply.status(400).send({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No fields to update' } });
    }

    const [current] = await sql<PatientMeRow[]>`
      SELECT id, first_name, last_name, preferred_name, email, date_of_birth,
             status, risk_level, tracking_streak, longest_streak,
             last_checkin_at, timezone, onboarding_complete, created_at,
             bipolar_pole_care_plan, bipolar_pole_opt_in,
             check_in_mode_default, am_pm_split_enabled,
             reminders_paused_until, tracking_profile_revision
      FROM patients
      WHERE id = ${request.user.sub}
        AND is_active = TRUE
      LIMIT 1
    `;

    if (!current) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
    }

    const currentProfile = resolveTrackingProfile(current);
    if (tp?.base_revision !== undefined && tp.base_revision !== currentProfile.revision) {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Tracking profile revision conflict',
          canonical: formatPatientMeResponse(current),
        },
      });
    }

    const nextPreferredName =
      updates.preferred_name !== undefined ? updates.preferred_name : current.preferred_name;
    const nextTimezone =
      updates.timezone !== undefined ? updates.timezone : current.timezone;
    const nextBipolarOptIn =
      tp?.bipolar_pole_opt_in !== undefined ? tp.bipolar_pole_opt_in : currentProfile.bipolar_pole_opt_in;
    const nextModeDefault =
      tp?.check_in_mode_default !== undefined ? tp.check_in_mode_default : currentProfile.check_in_mode_default;
    const nextAmPmSplit =
      tp?.am_pm_split_enabled !== undefined ? tp.am_pm_split_enabled : currentProfile.am_pm_split_enabled;
    // Omit preserves; explicit null clears reminders_paused_until
    const nextPausedUntil =
      tp !== undefined && Object.prototype.hasOwnProperty.call(tp, 'reminders_paused_until')
        ? tp.reminders_paused_until ?? null
        : currentProfile.reminders_paused_until;
    const nextRevision = hasTrackingPrefUpdate ? currentProfile.revision + 1 : currentProfile.revision;

    const [updated] = await sql<PatientMeRow[]>`
      UPDATE patients
      SET preferred_name            = ${nextPreferredName},
          timezone                  = ${nextTimezone},
          bipolar_pole_opt_in       = ${nextBipolarOptIn},
          check_in_mode_default     = ${nextModeDefault},
          am_pm_split_enabled       = ${nextAmPmSplit},
          reminders_paused_until    = ${nextPausedUntil},
          tracking_profile_revision = ${nextRevision},
          updated_at                = NOW()
      WHERE id = ${request.user.sub}
        AND is_active = TRUE
        AND tracking_profile_revision = ${currentProfile.revision}
      RETURNING id, first_name, last_name, preferred_name, email, date_of_birth,
                status, risk_level, tracking_streak, longest_streak,
                last_checkin_at, timezone, onboarding_complete, created_at,
                bipolar_pole_care_plan, bipolar_pole_opt_in,
                check_in_mode_default, am_pm_split_enabled,
                reminders_paused_until, tracking_profile_revision
    `;

    if (!updated) {
      // Concurrent writer bumped revision between read and update
      const [latest] = await sql<PatientMeRow[]>`
        SELECT id, first_name, last_name, preferred_name, email, date_of_birth,
               status, risk_level, tracking_streak, longest_streak,
               last_checkin_at, timezone, onboarding_complete,
               bipolar_pole_care_plan, bipolar_pole_opt_in,
               check_in_mode_default, am_pm_split_enabled,
               reminders_paused_until, tracking_profile_revision
        FROM patients
        WHERE id = ${request.user.sub}
          AND is_active = TRUE
        LIMIT 1
      `;
      if (!latest) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
      }
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Tracking profile revision conflict',
          canonical: formatPatientMeResponse(latest),
        },
      });
    }

    return reply.send({ success: true, data: formatPatientMeResponse(updated) });
  });

  // ---------------------------------------------------------------------------
  // GET /patients/me/access-log — patient-facing "Who viewed your data"
  // Paginated, strictly redacted read model over append-only audit_log.
  // Never exposes IP, User-Agent, session_id, actor_id, old/new payloads, or errors.
  // ---------------------------------------------------------------------------
  fastify.get('/access-log', { ...auth, schema: getPatientAccessLogRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const query = PaginationSchema.parse(request.query);
    const limit = query.limit;
    const offset = (query.page - 1) * limit;

    const rows = await sql<{
      id: string | number;
      actor_type: string;
      action: string;
      resource_type: string;
      occurred_at: string;
      clinician_first_name: string | null;
      clinician_last_name: string | null;
      clinician_title: string | null;
    }[]>`
      SELECT al.id, al.actor_type, al.action, al.resource_type, al.occurred_at,
             c.first_name AS clinician_first_name,
             c.last_name AS clinician_last_name,
             c.title AS clinician_title
      FROM audit_log al
      LEFT JOIN clinicians c ON c.id = al.actor_id AND al.actor_type = 'clinician'
      WHERE al.patient_id = ${request.user.sub}
        AND al.success = TRUE
      ORDER BY al.occurred_at DESC, al.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const [countRow] = await sql<{ count: string }[]>`
      SELECT COUNT(*) AS count
      FROM audit_log
      WHERE patient_id = ${request.user.sub}
        AND success = TRUE
    `;
    const total = Number(countRow?.count ?? '0');

    const items = rows.map((row) => {
      let actorDisplay = 'Care team system';
      if (row.actor_type === 'patient') {
        actorDisplay = 'You';
      } else if (row.actor_type === 'clinician') {
        const fullName = [row.clinician_title, row.clinician_first_name, row.clinician_last_name]
          .filter((part): part is string => Boolean(part && part.trim().length > 0))
          .join(' ');
        actorDisplay = fullName || 'Care team clinician';
      } else if (row.actor_type === 'admin') {
        actorDisplay = 'Clinic administrator';
      }

      return {
        id: String(row.id),
        actor_role: row.actor_type,
        actor_display: actorDisplay,
        action: row.action,
        surface: friendlySurfaceLabel(row.resource_type),
        occurred_at: row.occurred_at,
      };
    });

    return reply.send({
      success: true,
      data: {
        items,
        total,
        page: query.page,
        limit,
        has_next: offset + items.length < total,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // POST /patients/me/export — generate redacted portable patient data bundle
  // ---------------------------------------------------------------------------
  fastify.post('/export', { ...auth, schema: createPatientExportRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const patientId = request.user.sub;

    const [patient] = await sql<PatientMeRow[]>`
      SELECT id, first_name, last_name, preferred_name, email, date_of_birth,
             status, risk_level, tracking_streak, longest_streak,
             last_checkin_at, timezone, onboarding_complete, created_at,
             bipolar_pole_care_plan, bipolar_pole_opt_in,
             check_in_mode_default, am_pm_split_enabled,
             reminders_paused_until, tracking_profile_revision
      FROM patients
      WHERE id = ${patientId}
        AND is_active = TRUE
      LIMIT 1
    `;

    if (!patient) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
    }

    const [dailyEntries, medications, consents, safetyPlans, requestRow] = await Promise.all([
      sql`
        SELECT id, entry_date, check_in_mode, mood, anxiety_score, mania_score,
               energy_score, anhedonia_score, notes, core_complete, submitted_at, revision
        FROM daily_entries
        WHERE patient_id = ${patientId}
        ORDER BY entry_date DESC
        LIMIT 365
      `,
      sql`
        SELECT id, medication_name AS name, dose, dose_unit, frequency,
               discontinued_at IS NULL AS is_active, discontinued_at, created_at
        FROM patient_medications
        WHERE patient_id = ${patientId}
        ORDER BY created_at DESC
      `,
      sql`
        SELECT consent_type, granted, granted_at, expires_at, revoked_at
        FROM consent_records
        WHERE patient_id = ${patientId}
        ORDER BY granted_at DESC
      `,
      sql`
        SELECT id, version, warning_signs, internal_coping_strategies,
               social_distractions, support_contacts,
               professional_contact_name, professional_contact_phone, professional_contact_agency,
               means_restriction_notes, reasons_for_living,
               patient_signature_at, clinician_signature_at, updated_at
        FROM crisis_safety_plans
        WHERE patient_id = ${patientId}
          AND is_active = TRUE
        ORDER BY version DESC
        LIMIT 1
      `,
      sql<{ id: string; status: string; requested_at: string; completed_at: string | null }[]>`
        INSERT INTO patient_data_requests (
          organisation_id, patient_id, request_type, status, completed_at
        )
        VALUES (${request.user.org_id}, ${patientId}, 'export', 'completed', NOW())
        RETURNING id, status, requested_at, completed_at
      `,
    ]);

    if (typeof request.auditMutation === 'function') {
      await request.auditMutation('export', patientId, 'patient_record', requestRow[0]?.id);
    }

    return reply.send({
      success: true,
      data: {
        request: requestRow[0] ?? {
          id: null,
          status: 'completed',
          requested_at: new Date().toISOString(),
          completed_at: new Date().toISOString(),
        },
        exported_at: new Date().toISOString(),
        profile: {
          first_name: patient.first_name,
          last_name: patient.last_name,
          preferred_name: patient.preferred_name,
          email: patient.email,
          date_of_birth: patient.date_of_birth,
          timezone: patient.timezone,
          tracking_profile: resolveTrackingProfile(patient),
        },
        daily_entries: dailyEntries,
        medications,
        consents,
        safety_plan: safetyPlans[0] ?? null,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // GET /patients/me/export — list patient export requests & statuses
  // ---------------------------------------------------------------------------
  fastify.get('/export', { ...auth, schema: listPatientExportsRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const query = PaginationSchema.parse(request.query);
    const limit = query.limit;
    const offset = (query.page - 1) * limit;

    const items = await sql<{
      id: string;
      status: string;
      requested_at: string;
      completed_at: string | null;
    }[]>`
      SELECT id, status, requested_at, completed_at
      FROM patient_data_requests
      WHERE patient_id = ${request.user.sub}
        AND request_type = 'export'
      ORDER BY requested_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const [countRow] = await sql<{ count: string }[]>`
      SELECT COUNT(*) AS count
      FROM patient_data_requests
      WHERE patient_id = ${request.user.sub}
        AND request_type = 'export'
    `;
    const total = Number(countRow?.count ?? '0');

    return reply.send({
      success: true,
      data: {
        items,
        total,
        page: query.page,
        limit,
        has_next: offset + items.length < total,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // POST /patients/me/delete-request — App Store 5.1.1 in-app account deletion
  // Idempotent: revokes active refresh/push tokens, deactivates patient account,
  // records deletion request status, and preserves HIPAA append-only audit log.
  // ---------------------------------------------------------------------------
  fastify.post('/delete-request', { ...auth, schema: createPatientDeleteRequestRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const parsedBody = DeleteRequestBodySchema.parse(request.body);
    const patientId = request.user.sub;

    const result = await sql.begin(async (trx) => {
      const tx = trx as unknown as typeof sql;
      const [existingActive] = await tx<{
        id: string;
        status: string;
        requested_at: string;
        purged_at: string | null;
      }[]>`
        SELECT id, status, requested_at, purged_at
        FROM patient_data_requests
        WHERE patient_id = ${patientId}
          AND request_type = 'delete'
          AND status IN ('pending', 'processing')
        ORDER BY requested_at DESC
        LIMIT 1
      `;

      if (existingActive) {
        return { existing: true, record: existingActive };
      }

      const [deactivated] = await tx<{ id: string }[]>`
        UPDATE patients
        SET is_active      = FALSE,
            deactivated_at = COALESCE(deactivated_at, NOW()),
            updated_at     = NOW()
        WHERE id = ${patientId}
          AND is_active = TRUE
        RETURNING id
      `;

      if (!deactivated) {
        return null;
      }

      // Purge active credentials & push tokens immediately
      await tx`
        UPDATE refresh_tokens
        SET revoked_at = COALESCE(revoked_at, NOW())
        WHERE user_id = ${patientId}
          AND revoked_at IS NULL
      `;

      await tx`
        DELETE FROM patient_push_tokens
        WHERE patient_id = ${patientId}
      `;

      const [created] = await tx<{
        id: string;
        status: string;
        requested_at: string;
        purged_at: string | null;
      }[]>`
        INSERT INTO patient_data_requests (
          organisation_id, patient_id, request_type, status, reason, purged_at
        )
        VALUES (${request.user.org_id}, ${patientId}, 'delete', 'pending', ${parsedBody?.reason ?? null}, NOW())
        RETURNING id, status, requested_at, purged_at
      `;

      return { existing: false, record: created! };
    });

    if (!result) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
    }

    if (!result.existing && typeof request.auditMutation === 'function') {
      await request.auditMutation('delete', patientId, 'patient_record', result.record.id);
    }

    return reply.status(result.existing ? 200 : 202).send({
      success: true,
      data: {
        id: result.record.id,
        status: result.record.status,
        requested_at: result.record.requested_at,
        tokens_purged: true,
        purged_at: result.record.purged_at,
        hipaa_retention_notice: HIPAA_RETENTION_NOTICE,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // GET /patients/me/delete-request — inspect latest deletion request status
  // ---------------------------------------------------------------------------
  fastify.get('/delete-request', { ...auth, schema: getPatientDeleteRequestRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const [latest] = await sql<{
      id: string;
      status: string;
      requested_at: string;
      completed_at: string | null;
      purged_at: string | null;
    }[]>`
      SELECT id, status, requested_at, completed_at, purged_at
      FROM patient_data_requests
      WHERE patient_id = ${request.user.sub}
        AND request_type = 'delete'
      ORDER BY requested_at DESC
      LIMIT 1
    `;

    return reply.send({
      success: true,
      data: latest
        ? {
            ...latest,
            hipaa_retention_notice: HIPAA_RETENTION_NOTICE,
          }
        : {
            status: 'none',
            requested_at: null,
            completed_at: null,
            purged_at: null,
            hipaa_retention_notice: HIPAA_RETENTION_NOTICE,
          },
    });
  });

  // ---------------------------------------------------------------------------
  // PATCH /patients/me/intake — update clinical intake fields
  // Called during the post-registration onboarding wizard (Phase 7).
  // ---------------------------------------------------------------------------
  fastify.patch('/intake', { ...auth, schema: updatePatientIntakeRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const updates = IntakeSchema.parse(request.body);

    if (Object.keys(updates).length === 0) {
      return reply.status(400).send({ success: false, error: { code: 'VALIDATION_ERROR', message: 'No fields to update' } });
    }

    const [updated] = await sql<{ id: string; intake_complete: boolean; onboarding_complete: boolean }[]>`
      UPDATE patients
      SET
        primary_concern                = COALESCE(${updates.primary_concern ?? null}, primary_concern),
        emergency_contact_name         = COALESCE(${updates.emergency_contact_name ?? null}, emergency_contact_name),
        emergency_contact_phone        = COALESCE(${updates.emergency_contact_phone ?? null}, emergency_contact_phone),
        emergency_contact_relationship = COALESCE(${updates.emergency_contact_relationship ?? null}, emergency_contact_relationship),
        intake_complete                = CASE WHEN ${updates.mark_complete ?? false} THEN TRUE ELSE intake_complete END,
        onboarding_complete            = CASE WHEN ${updates.mark_complete ?? false} THEN TRUE ELSE onboarding_complete END,
        updated_at                     = NOW()
      WHERE id = ${request.user.sub}
        AND is_active = TRUE
      RETURNING id, intake_complete, onboarding_complete
    `;

    if (!updated) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } });
    }

    return reply.send({ success: true, data: updated });
  });

  // ===========================================================================
  // Symptoms
  // ===========================================================================

  // GET /patients/me/symptoms
  fastify.get('/symptoms', { ...auth, schema: listPatientSymptomsRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const rows = await sql<{ id: string; symptom_id: string; name: string; is_safety_symptom: boolean; display_order: number; added_at: string }[]>`
      SELECT ps.id, ps.symptom_id, sc.name, sc.is_safety_symptom, ps.display_order, ps.added_at
      FROM patient_symptoms ps
      JOIN symptom_catalogue sc ON sc.id = ps.symptom_id
      WHERE ps.patient_id = ${request.user.sub}
        AND ps.removed_at IS NULL
      ORDER BY ps.display_order ASC, sc.name ASC
    `;

    return reply.send({ success: true, data: rows });
  });

  // POST /patients/me/symptoms
  fastify.post('/symptoms', { ...auth, schema: addPatientSymptomRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { id: symptomId } = AddItemSchema.parse(request.body);

    // Verify symptom exists in catalogue
    const [symptom] = await sql<{ id: string; name: string }[]>`
      SELECT id, name FROM symptom_catalogue WHERE id = ${symptomId} LIMIT 1
    `;
    if (!symptom) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Symptom not found in catalogue' } });
    }

    const [row] = await sql<{ id: string; symptom_id: string; added_at: string }[]>`
      INSERT INTO patient_symptoms (patient_id, symptom_id)
      VALUES (${request.user.sub}, ${symptomId})
      ON CONFLICT (patient_id, symptom_id) DO UPDATE
        SET removed_at = NULL, added_at = NOW()
      RETURNING id, symptom_id, added_at
    `;

    return reply.status(201).send({ success: true, data: row });
  });

  // DELETE /patients/me/symptoms/:symptomId
  fastify.delete('/symptoms/:symptomId', { ...auth, schema: deletePatientSymptomRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { symptomId } = z.object({ symptomId: UuidSchema }).parse(request.params);

    await sql`
      UPDATE patient_symptoms
      SET removed_at = NOW()
      WHERE patient_id = ${request.user.sub}
        AND symptom_id = ${symptomId}
        AND removed_at IS NULL
    `;

    return reply.status(204).send();
  });

  // ===========================================================================
  // Triggers
  // ===========================================================================

  // GET /patients/me/triggers
  fastify.get('/triggers', { ...auth, schema: listPatientTriggersRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const rows = await sql<{ id: string; trigger_id: string; name: string; category: string | null; display_order: number; added_at: string }[]>`
      SELECT pt.id, pt.trigger_id, tc.name, tc.category, pt.display_order, pt.added_at
      FROM patient_triggers pt
      JOIN trigger_catalogue tc ON tc.id = pt.trigger_id
      WHERE pt.patient_id = ${request.user.sub}
        AND pt.removed_at IS NULL
      ORDER BY pt.display_order ASC, tc.name ASC
    `;

    return reply.send({ success: true, data: rows });
  });

  // POST /patients/me/triggers
  fastify.post('/triggers', { ...auth, schema: addPatientTriggerRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { id: triggerId } = AddItemSchema.parse(request.body);

    const [trigger] = await sql<{ id: string }[]>`
      SELECT id FROM trigger_catalogue WHERE id = ${triggerId} LIMIT 1
    `;
    if (!trigger) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Trigger not found in catalogue' } });
    }

    const [row] = await sql<{ id: string; trigger_id: string; added_at: string }[]>`
      INSERT INTO patient_triggers (patient_id, trigger_id)
      VALUES (${request.user.sub}, ${triggerId})
      ON CONFLICT (patient_id, trigger_id) DO UPDATE
        SET removed_at = NULL, added_at = NOW()
      RETURNING id, trigger_id, added_at
    `;

    return reply.status(201).send({ success: true, data: row });
  });

  // DELETE /patients/me/triggers/:triggerId
  fastify.delete('/triggers/:triggerId', { ...auth, schema: deletePatientTriggerRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { triggerId } = z.object({ triggerId: UuidSchema }).parse(request.params);

    await sql`
      UPDATE patient_triggers
      SET removed_at = NOW()
      WHERE patient_id = ${request.user.sub}
        AND trigger_id = ${triggerId}
        AND removed_at IS NULL
    `;

    return reply.status(204).send();
  });

  // ===========================================================================
  // Wellness Strategies
  // ===========================================================================

  // GET /patients/me/strategies
  fastify.get('/strategies', { ...auth, schema: listPatientStrategiesRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const rows = await sql<{ id: string; strategy_id: string; name: string; category: string | null; display_order: number; added_at: string }[]>`
      SELECT pws.id, pws.strategy_id, ws.name, ws.category, pws.display_order, pws.added_at
      FROM patient_wellness_strategies pws
      JOIN wellness_strategies ws ON ws.id = pws.strategy_id
      WHERE pws.patient_id = ${request.user.sub}
        AND pws.removed_at IS NULL
      ORDER BY pws.display_order ASC, ws.name ASC
    `;

    return reply.send({ success: true, data: rows });
  });

  // POST /patients/me/strategies
  fastify.post('/strategies', { ...auth, schema: addPatientStrategyRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { id: strategyId } = AddItemSchema.parse(request.body);

    const [strategy] = await sql<{ id: string }[]>`
      SELECT id FROM wellness_strategies WHERE id = ${strategyId} LIMIT 1
    `;
    if (!strategy) {
      return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Strategy not found in catalogue' } });
    }

    const [row] = await sql<{ id: string; strategy_id: string; added_at: string }[]>`
      INSERT INTO patient_wellness_strategies (patient_id, strategy_id)
      VALUES (${request.user.sub}, ${strategyId})
      ON CONFLICT (patient_id, strategy_id) DO UPDATE
        SET removed_at = NULL, added_at = NOW()
      RETURNING id, strategy_id, added_at
    `;

    return reply.status(201).send({ success: true, data: row });
  });

  // DELETE /patients/me/strategies/:strategyId
  fastify.delete('/strategies/:strategyId', { ...auth, schema: deletePatientStrategyRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { strategyId } = z.object({ strategyId: UuidSchema }).parse(request.params);

    await sql`
      UPDATE patient_wellness_strategies
      SET removed_at = NOW()
      WHERE patient_id = ${request.user.sub}
        AND strategy_id = ${strategyId}
        AND removed_at IS NULL
    `;

    return reply.status(204).send();
  });
}
