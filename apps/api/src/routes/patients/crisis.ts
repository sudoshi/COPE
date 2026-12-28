// =============================================================================
// COPE API — Crisis status: what it rests on, and ending it (audit L-01)
// GET  /api/v1/patients/:id/crisis-basis — why the patient is in Crisis now
// POST /api/v1/patients/:id/end-crisis   — clinician ends Crisis, with a reason
// GET  /api/v1/patients/crisis-review    — Crisis patients due a review
//
// A daily check-in with any suicidal ideation sets the patient to Crisis
// (trigger trg_daily_entry_si). Nothing sets it back, so the flag only ever
// accumulated. Leaving Crisis is a clinical judgement: this route records who
// made it and why. It does not decide for the clinician, with one guard: an
// unacknowledged critical alert must be reviewed first.
// =============================================================================

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import { UuidSchema } from '@cope/shared';
import { auditLog } from '../../middleware/audit.js';
import { publishPatientStatusChange } from '../../plugins/websocket.js';

/** Days without a check-in reporting ideation before Crisis is listed for review. */
export const CRISIS_REVIEW_DAYS = 30;

const EndCrisisSchema = z.object({
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters.').max(1000),
});

export interface CrisisBasis {
  status: string;
  /** Most recent check-in reporting any suicidal ideation, YYYY-MM-DD. */
  last_si_date: string | null;
  /** 1 passing thoughts, 2 frequent thoughts, 3 thoughts with a plan. */
  last_si_level: number | null;
  days_since_last_si: number | null;
  /** Critical alerts nobody has acknowledged. These block ending Crisis. */
  open_critical_alerts: number;
  /** Critical alerts acknowledged but not resolved. */
  acknowledged_critical_alerts: number;
}

interface BasisRow {
  status: string;
  last_si_date: string | null;
  last_si_level: number | null;
  days_since_last_si: number | null;
  open_critical_alerts: number;
  acknowledged_critical_alerts: number;
}

/**
 * The patient's Crisis basis, or null when the caller may not see the patient.
 * Always pinned to the caller's organisation; clinicians who are not
 * administrators must also be on the care team.
 */
async function loadBasis(request: FastifyRequest, patientId: string): Promise<CrisisBasis | null> {
  const [row] = await sql<BasisRow[]>`
    SELECT
      p.status,
      si.entry_date::TEXT                          AS last_si_date,
      si.suicidal_ideation::INT                    AS last_si_level,
      (CURRENT_DATE - si.entry_date)::INT          AS days_since_last_si,
      (SELECT COUNT(*)::INT FROM clinical_alerts ca
        WHERE ca.patient_id = p.id AND ca.severity = 'critical'
          AND ca.auto_resolved = FALSE AND ca.acknowledged_at IS NULL) AS open_critical_alerts,
      (SELECT COUNT(*)::INT FROM clinical_alerts ca
        WHERE ca.patient_id = p.id AND ca.severity = 'critical'
          AND ca.auto_resolved = FALSE AND ca.acknowledged_at IS NOT NULL) AS acknowledged_critical_alerts
    FROM patients p
    JOIN clinicians me ON me.id = ${request.user.sub}::UUID
    LEFT JOIN LATERAL (
      SELECT de.entry_date, de.suicidal_ideation
      FROM daily_entries de
      WHERE de.patient_id = p.id AND de.suicidal_ideation > 0
      ORDER BY de.entry_date DESC
      LIMIT 1
    ) si ON TRUE
    WHERE p.id = ${patientId}
      AND p.is_active = TRUE
      AND p.organisation_id = ${request.user.org_id}
      AND me.organisation_id = ${request.user.org_id}
      AND (
        me.role = 'admin'
        OR EXISTS (
          SELECT 1 FROM care_team_members ctm
          WHERE ctm.patient_id = p.id
            AND ctm.clinician_id = me.id
            AND ctm.unassigned_at IS NULL
        )
      )
    LIMIT 1
  `;
  return row ?? null;
}

export default async function patientCrisisRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };
  const notFound = { success: false, error: { code: 'NOT_FOUND', message: 'Patient not found' } };

  // Patients whose Crisis status no longer has anything current behind it:
  // no check-in reporting ideation in the review window and no unacknowledged
  // critical alert. COPE never clears Crisis itself (owner's decision,
  // 2026-12-28); it lists these for a clinician to review.
  fastify.get('/crisis-review', auth, async (request, reply) => {
    if (request.user.role === 'patient') return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Clinicians only' } });
    const items = await sql<{
      patient_id: string; first_name: string; last_name: string; mrn: string | null;
      last_si_date: string | null; days_since_last_si: number | null;
    }[]>`
      SELECT p.id AS patient_id, p.first_name, p.last_name, p.mrn,
             si.entry_date::TEXT AS last_si_date,
             (CURRENT_DATE - si.entry_date)::INT AS days_since_last_si
      FROM patients p
      JOIN clinicians me ON me.id = ${request.user.sub}::UUID
      LEFT JOIN LATERAL (
        SELECT MAX(de.entry_date) AS entry_date
        FROM daily_entries de
        WHERE de.patient_id = p.id AND de.suicidal_ideation > 0
      ) si ON TRUE
      WHERE p.status = 'crisis'
        AND p.is_active = TRUE
        AND p.organisation_id = ${request.user.org_id}
        AND me.organisation_id = ${request.user.org_id}
        AND (
          me.role = 'admin'
          OR EXISTS (
            SELECT 1 FROM care_team_members ctm
            WHERE ctm.patient_id = p.id AND ctm.clinician_id = me.id AND ctm.unassigned_at IS NULL
          )
        )
        AND (si.entry_date IS NULL OR si.entry_date < CURRENT_DATE - ${CRISIS_REVIEW_DAYS}::INT)
        AND NOT EXISTS (
          SELECT 1 FROM clinical_alerts ca
          WHERE ca.patient_id = p.id AND ca.severity = 'critical'
            AND ca.auto_resolved = FALSE AND ca.acknowledged_at IS NULL
        )
      ORDER BY si.entry_date ASC NULLS FIRST, p.last_name, p.first_name
      LIMIT 200
    `;
    return reply.send({ success: true, data: { review_after_days: CRISIS_REVIEW_DAYS, items } });
  });

  fastify.get('/:id/crisis-basis', auth, async (request, reply) => {
    const { id } = z.object({ id: UuidSchema }).parse(request.params);
    if (request.user.role === 'patient') return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Clinicians only' } });
    const basis = await loadBasis(request, id);
    if (!basis) return reply.status(404).send(notFound);
    return reply.send({ success: true, data: basis });
  });

  fastify.post('/:id/end-crisis', auth, async (request, reply) => {
    const { id } = z.object({ id: UuidSchema }).parse(request.params);
    if (request.user.role === 'patient') return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Clinicians only' } });
    const { reason } = EndCrisisSchema.parse(request.body);

    const basis = await loadBasis(request, id);
    if (!basis) return reply.status(404).send(notFound);

    if (basis.status !== 'crisis') {
      return reply.status(409).send({
        success: false,
        error: { code: 'NOT_IN_CRISIS', message: 'This patient is not in Crisis status.' },
      });
    }
    if (basis.open_critical_alerts > 0) {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'OPEN_CRITICAL_ALERTS',
          message: `There ${basis.open_critical_alerts === 1 ? 'is 1 critical alert' : `are ${basis.open_critical_alerts} critical alerts`} nobody has acknowledged. Review ${basis.open_critical_alerts === 1 ? 'it' : 'them'} before ending Crisis status.`,
        },
      });
    }

    // status = 'crisis' in the WHERE: a check-in that arrives between the
    // read above and this write keeps the patient in Crisis.
    const [updated] = await sql<{ id: string; status: string; risk_level: string | null }[]>`
      UPDATE patients
      SET status = 'active', updated_at = NOW()
      WHERE id = ${id}
        AND organisation_id = ${request.user.org_id}
        AND status = 'crisis'
        AND NOT EXISTS (
          SELECT 1 FROM clinical_alerts ca
          WHERE ca.patient_id = patients.id AND ca.severity = 'critical'
            AND ca.auto_resolved = FALSE AND ca.acknowledged_at IS NULL
        )
      RETURNING id, status, risk_level
    `;
    if (!updated) {
      return reply.status(409).send({
        success: false,
        error: { code: 'STATE_CHANGED', message: 'The patient record changed while you were deciding. Reload and review it again.' },
      });
    }

    await auditLog({
      actor: request.user,
      action: 'update',
      resourceType: 'patients',
      resourceId: id,
      patientId: id,
      oldValues: { status: 'crisis' },
      newValues: {
        status: 'active',
        crisis_ended_reason: reason,
        last_si_date: basis.last_si_date,
        last_si_level: basis.last_si_level,
        acknowledged_critical_alerts: basis.acknowledged_critical_alerts,
      },
      ipAddress: request.ip,
    });

    void publishPatientStatusChange(id, request.user.org_id, updated.status);

    return reply.send({ success: true, data: updated });
  });
}
