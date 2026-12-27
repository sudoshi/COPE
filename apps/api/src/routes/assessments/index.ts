// =============================================================================
// COPE API — Validated assessment routes
// POST /api/v1/assessments              — submit a completed scale (PHQ-9, GAD-7 …)
//                                         (score recomputed server-side; 422
//                                          SCORE_MISMATCH on divergence — DG-1)
// GET  /api/v1/assessments              — patient's history (latest per scale)
// GET  /api/v1/assessments/pending      — which scales are due for this patient
// GET  /api/v1/assessments/:id/fhir     — FHIR R4 QuestionnaireResponse export
// =============================================================================

import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  ASSESSMENT_DISPLAY_COPY,
  ASSESSMENT_SCALE_VALUES,
  SCALE_LOINC_MAP,
  ScoringError,
  scoreAssessment,
  type AssessmentScale,
  type ScoreResult,
} from '@cope/shared';
import { decryptField } from '../../services/field-encryption.js';
import {
  getPendingAssessmentsRouteSchema,
  submitAssessmentByScaleRouteSchema,
  submitAssessmentRouteSchema,
} from '../mobile-openapi-schemas.js';

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const VALID_SCALES = ASSESSMENT_SCALE_VALUES;
type Scale = AssessmentScale;

const SubmitAssessmentSchema = z.object({
  scale: z.enum(VALID_SCALES),
  score: z.number().int().min(0).max(100),
  item_responses: z.record(z.string(), z.number().int().min(0).max(9)),
  notes: z.string().max(2000).optional(),
  request_id: z.string().uuid().optional(),
});
const SubmitAssessmentByScaleSchema = SubmitAssessmentSchema.omit({ scale: true });
const ScaleParamSchema = z.object({ scale: z.enum(VALID_SCALES) });

type SubmitAssessment = z.infer<typeof SubmitAssessmentSchema>;

// Recommended reassessment interval (days) per scale
const REASSESS_INTERVAL_DAYS: Record<Scale, number> = {
  'PHQ-9': 7,
  'GAD-7': 7,
  ASRM: 7,
  ISI: 14,
  'C-SSRS': 7,
  WHODAS: 30,
  'QIDS-SR': 14,
};

// ---------------------------------------------------------------------------
// FHIR R4 QuestionnaireResponse transform
// ---------------------------------------------------------------------------

function toFhirQuestionnaireResponse(assessment: {
  id: string;
  scale: string;
  score: number;
  item_responses: Record<string, number>;
  completed_at: string;
  loinc_code: string | null;
}) {
  const loincCode = assessment.loinc_code;
  return {
    resourceType: 'QuestionnaireResponse',
    id: assessment.id,
    status: 'completed',
    // Questionnaire URI forms must match services/fhir/mappers.ts
    // (mapQuestionnaireResponse) — the canonical mapping. Emitting a second
    // identifier form for the same resource breaks EHR consumers that dedupe
    // on the questionnaire URI.
    questionnaire: loincCode
      ? `http://loinc.org/q/${loincCode}`
      : `urn:cope:assessment:${assessment.scale.toLowerCase()}`,
    authored: assessment.completed_at,
    extension: [
      {
        url: 'http://cope.app/fhir/StructureDefinition/totalScore',
        valueInteger: assessment.score,
      },
    ],
    item: Object.entries(assessment.item_responses).map(([linkId, answer]) => ({
      linkId,
      answer: [{ valueInteger: answer }],
    })),
  };
}

// ---------------------------------------------------------------------------
// Server-side score verification (plan Phase 0.2 / DG-1)
// The API must never trust a client-computed score blindly: a cross-platform
// scoring divergence is a patient-safety defect. When item_responses are
// well-formed for the scale we recompute server-side and reject on mismatch;
// legacy/partial payloads are accepted as-is with a structured warning so
// existing mobile clients keep working.
// ---------------------------------------------------------------------------

type ScoreVerification =
  | { status: 'verified'; scoring: ScoreResult }
  | { status: 'unverified' }
  | { status: 'mismatch'; server_total: number };

function verifyClientScore(body: SubmitAssessment, log: FastifyBaseLogger): ScoreVerification {
  let scoring: ScoreResult;
  try {
    scoring = scoreAssessment(body.scale, body.item_responses);
  } catch (err) {
    if (err instanceof ScoringError) {
      // Legacy/partial payload — accept the client score, but leave a trail.
      // Log ONLY the typed error code: ScoringError messages embed raw item
      // values (clinical answers — for C-SSRS, suicidal-ideation responses),
      // which must never reach server logs (no PHI in logs).
      log.warn(
        { scale: body.scale, scoring_error: err.code },
        'assessment item_responses are not conformant for scale; accepting client score unverified',
      );
      return { status: 'unverified' };
    }
    throw err;
  }

  if (scoring.total !== body.score) {
    // Scale + code only — score totals are clinical data keyed to the patient
    // and must not be logged. The 422 response body (to the authenticated
    // patient) carries the detail instead.
    log.warn(
      { scale: body.scale, code: 'SCORE_MISMATCH' },
      'SCORE_MISMATCH: client-computed score diverges from server recompute (DG-1 patient-safety defect)',
    );
    return { status: 'mismatch', server_total: scoring.total };
  }

  return { status: 'verified', scoring };
}

function scoreMismatchResponse(body: SubmitAssessment, serverTotal: number) {
  return {
    success: false,
    error: {
      code: 'SCORE_MISMATCH',
      message:
        `Client-computed ${body.scale} score ${body.score} does not match ` +
        `the server-computed total ${serverTotal}; submission rejected`,
    },
  };
}

async function createValidatedAssessment(
  request: FastifyRequest,
  body: SubmitAssessment,
  verification: ScoreVerification,
) {
  const { sub: patientId, org_id: orgId } = request.user;
  const loincCode = SCALE_LOINC_MAP[body.scale] ?? null;
  const verified = verification.status === 'verified';
  const requestId = verified ? (body.request_id ?? null) : null;

  // Keep the insert and fulfillment atomic. A null ID cannot match any request.
  // Replacements get new IDs, even when the patient and scale stay the same.
  const [row] = await sql<{ id: string; completed_at: string; request_id: string | null }[]>`
    WITH pending AS MATERIALIZED (
      SELECT id FROM assessment_requests
      WHERE patient_id = ${patientId} AND organisation_id = ${orgId} AND scale = ${body.scale}
        AND id = ${requestId}::uuid
    ), completed AS (
      INSERT INTO validated_assessments
        (patient_id, scale, score, item_responses, loinc_code, notes, completed_at)
      SELECT p.id, ${body.scale}, ${body.score}, ${JSON.stringify(body.item_responses)}::TEXT::JSONB,
             ${loincCode}, ${body.notes ?? null}, NOW()
      FROM patients p
      WHERE p.id = ${patientId} AND p.organisation_id = ${orgId} AND p.is_active
      RETURNING id, completed_at, patient_id, scale
    ), fulfilled AS (
      DELETE FROM assessment_requests r USING completed, pending
      WHERE r.id = pending.id AND r.patient_id = completed.patient_id AND r.scale = completed.scale
      RETURNING r.id
    )
    SELECT completed.id, completed.completed_at, fulfilled.id AS request_id
    FROM completed LEFT JOIN fulfilled ON TRUE
  `;
  if (!row) return null;
  if (row.request_id) {
    await request.auditMutation('update', patientId, 'assessment_request', row.request_id);
  }

  return {
    id: row.id,
    scale: body.scale,
    score: body.score,
    completed_at: row.completed_at,
    loinc_code: loincCode,
    score_verified: verified,
    // A verified assessment may have been completed for a superseded request.
    // Only a matching, actually removed row is confirmation.
    request_fulfilled: !!row.request_id,
    severity_band: verified ? verification.scoring.band : null,
    flags: verified ? verification.scoring.flags : null,
  };
}

// ---------------------------------------------------------------------------
// Route plugin
// ---------------------------------------------------------------------------

export default async function assessmentRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  // ── POST /assessments — submit a completed scale ─────────────────────────
  fastify.post('/', { ...auth, schema: submitAssessmentRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply
        .status(403)
        .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const body = SubmitAssessmentSchema.parse(request.body);

    const verification = verifyClientScore(body, request.log);
    if (verification.status === 'mismatch') {
      return reply.status(422).send(scoreMismatchResponse(body, verification.server_total));
    }

    const assessment = await createValidatedAssessment(request, body, verification);
    if (!assessment) {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
    }

    return reply.status(201).send({
      success: true,
      data: assessment,
    });
  });

  // ── POST /assessments/:scale/responses — native-friendly compatibility alias
  fastify.post(
    '/:scale/responses',
    { ...auth, schema: submitAssessmentByScaleRouteSchema },
    async (request, reply) => {
      if (request.user.role !== 'patient') {
        return reply
          .status(403)
          .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
      }

      const { scale } = ScaleParamSchema.parse(request.params);
      const body = SubmitAssessmentByScaleSchema.parse(request.body);
      const submission: SubmitAssessment = { ...body, scale };

      const verification = verifyClientScore(submission, request.log);
      if (verification.status === 'mismatch') {
        return reply.status(422).send(scoreMismatchResponse(submission, verification.server_total));
      }

      const assessment = await createValidatedAssessment(request, submission, verification);
      if (!assessment) {
        return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
      }

      return reply.status(201).send({
        success: true,
        data: assessment,
      });
    },
  );

  // ── GET /assessments/pending — which scales are due ───────────────────────
  fastify.get(
    '/pending',
    { ...auth, schema: getPendingAssessmentsRouteSchema },
    async (request, reply) => {
      if (request.user.role !== 'patient') {
        return reply
          .status(403)
          .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
      }

      const { sub: patientId, org_id: orgId } = request.user;
      // Read history and requests in one snapshot so a just-completed scale
      // cannot be offered from stale history after its request is fulfilled.
      const rows = await sql<{
        scale: Scale | null;
        completed_at: string | null;
        request_id: string | null;
        requested_at: string | null;
        requested_by_display: string | null;
        clinician_note_encrypted: string | null;
      }[]>`
        WITH latest AS (
          SELECT DISTINCT ON (scale) scale, completed_at
          FROM validated_assessments
          WHERE patient_id = ${patientId}
          ORDER BY scale, completed_at DESC
        ), requested AS (
          SELECT r.scale, r.id AS request_id, r.requested_at, r.clinician_note_encrypted,
                 NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS requested_by_display
          FROM assessment_requests r
          LEFT JOIN clinicians c ON c.id = r.requested_by AND c.organisation_id = r.organisation_id
          WHERE r.patient_id = ${patientId} AND r.organisation_id = ${orgId}
        )
        SELECT state.*
        FROM patients p
        LEFT JOIN (
          SELECT scale, completed_at, request_id, requested_at, requested_by_display, clinician_note_encrypted
          FROM latest FULL JOIN requested USING (scale)
        ) state ON TRUE
        WHERE p.id = ${patientId} AND p.organisation_id = ${orgId} AND p.is_active
      `;
      if (!rows.length) {
        return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
      }

      const byScale = new Map(rows.map((row) => [row.scale, row]));
      const now = Date.now();
      const due = [];
      for (const scale of VALID_SCALES) {
        const row = byScale.get(scale);
        const core = ['PHQ-9', 'GAD-7', 'ASRM', 'C-SSRS'].includes(scale);
        const intervalDays = REASSESS_INTERVAL_DAYS[scale];
        const daysSince = row?.completed_at
          ? Math.floor((now - new Date(row.completed_at).getTime()) / 86_400_000)
          : null;
        if (!row?.requested_at && (!core || (daysSince !== null && daysSince < intervalDays))) continue;

        const display = ASSESSMENT_DISPLAY_COPY[scale];
        due.push({
          scale,
          days_overdue: daysSince === null ? (core ? intervalDays : 0) : Math.max(0, daysSince - intervalDays),
          interval_days: intervalDays,
          patient_title: display.patientTitle,
          patient_description: display.patientDescription,
          clinician_label: display.clinicianLabel,
          clinician_description: display.clinicianDescription,
          sensitive_intro: display.sensitiveIntro,
          request_id: row?.request_id ?? null,
          requested_at: row?.requested_at ?? null,
          requested_by_display: row?.requested_by_display ?? null,
          clinician_note: row?.clinician_note_encrypted
            ? await decryptField(orgId, row.clinician_note_encrypted)
            : null,
        });
      }
      if (rows.some((r) => r.requested_at)) {
        await request.auditAccess(patientId, 'assessment_request');
      }
      return reply.send({ success: true, data: due });
    },
  );

  // ── GET /assessments — patient's assessment history ───────────────────────
  fastify.get('/', auth, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply
        .status(403)
        .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }

    const { sub: patientId, org_id: orgId } = request.user;

    const rows = await sql<
      ({
        id: string;
        scale: string;
        score: number;
        completed_at: string;
        loinc_code: string | null;
        notes: string | null;
      } | { id: null })[]
    >`
      SELECT a.id, a.scale, a.score, a.completed_at, a.loinc_code, a.notes
      FROM patients p
      LEFT JOIN validated_assessments a ON a.patient_id = p.id
      WHERE p.id = ${patientId} AND p.organisation_id = ${orgId} AND p.is_active
      ORDER BY a.completed_at DESC
      LIMIT 50
    `;
    if (!rows.length) {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
    }
    // Active patients with no history have one null row from the left join.
    return reply.send({ success: true, data: rows[0]?.id ? rows : [] });
  });

  // ── GET /assessments/:id/fhir — FHIR R4 export ───────────────────────────
  fastify.get('/:id/fhir', auth, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply
        .status(403)
        .send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access only' } });
    }
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const { sub: patientId, org_id: orgId } = request.user;

    const [row] = await sql<
      ({
        id: string;
        scale: string;
        score: number;
        item_responses: Record<string, number>;
        completed_at: string;
        loinc_code: string | null;
      } | { id: null })[]
    >`
      SELECT a.id, a.scale, a.score, a.item_responses, a.completed_at, a.loinc_code
      FROM patients p
      LEFT JOIN validated_assessments a ON a.patient_id = p.id AND a.id = ${id}
      WHERE p.id = ${patientId} AND p.organisation_id = ${orgId} AND p.is_active
      LIMIT 1
    `;

    if (!row) {
      return reply.status(403).send({ success: false, error: { code: 'FORBIDDEN', message: 'Patient access unavailable' } });
    }
    if (!row.id) {
      return reply
        .status(404)
        .send({ success: false, error: { code: 'NOT_FOUND', message: 'Assessment not found' } });
    }

    const fhir = toFhirQuestionnaireResponse(row);
    return reply.header('Content-Type', 'application/fhir+json').send(fhir);
  });
}
