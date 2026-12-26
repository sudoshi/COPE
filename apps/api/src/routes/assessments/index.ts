// =============================================================================
// COPE API — Validated assessment routes
// POST /api/v1/assessments              — submit a completed scale (PHQ-9, GAD-7 …)
//                                         (score recomputed server-side; 422
//                                          SCORE_MISMATCH on divergence — DG-1)
// GET  /api/v1/assessments              — patient's history (latest per scale)
// GET  /api/v1/assessments/pending      — which scales are due for this patient
// GET  /api/v1/assessments/:id/fhir     — FHIR R4 QuestionnaireResponse export
// =============================================================================

import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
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
  patientId: string,
  body: SubmitAssessment,
  verification: ScoreVerification,
) {
  const loincCode = SCALE_LOINC_MAP[body.scale] ?? null;

  const [row] = await sql<{ id: string; completed_at: string }[]>`
    INSERT INTO validated_assessments
      (patient_id, scale, score, item_responses, loinc_code, notes, completed_at)
    VALUES
      (${patientId}, ${body.scale}, ${body.score}, ${JSON.stringify(body.item_responses)}::TEXT::JSONB,
       ${loincCode}, ${body.notes ?? null}, NOW())
    RETURNING id, completed_at
  `;

  const verified = verification.status === 'verified';
  return {
    id: row!.id,
    scale: body.scale,
    score: body.score,
    completed_at: row!.completed_at,
    loinc_code: loincCode,
    score_verified: verified,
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
    const patientId = request.user.sub;

    const verification = verifyClientScore(body, request.log);
    if (verification.status === 'mismatch') {
      return reply.status(422).send(scoreMismatchResponse(body, verification.server_total));
    }

    const assessment = await createValidatedAssessment(patientId, body, verification);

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
      const patientId = request.user.sub;
      const submission: SubmitAssessment = { ...body, scale };

      const verification = verifyClientScore(submission, request.log);
      if (verification.status === 'mismatch') {
        return reply.status(422).send(scoreMismatchResponse(submission, verification.server_total));
      }

      const assessment = await createValidatedAssessment(patientId, submission, verification);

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

      const patientId = request.user.sub;

      // Most recent submission per scale
      const latest = await sql<{ scale: string; completed_at: string }[]>`
      SELECT DISTINCT ON (scale) scale, completed_at
      FROM validated_assessments
      WHERE patient_id = ${patientId}
      ORDER BY scale, completed_at DESC
    `;

      const latestMap = new Map(latest.map((r) => [r.scale, new Date(r.completed_at)]));
      const now = new Date();

      const due: Array<{
        scale: Scale;
        days_overdue: number;
        interval_days: number;
        patient_title: string;
        patient_description: string;
        clinician_label: string;
        clinician_description: string;
        sensitive_intro: string | null;
      }> = [];

      for (const scale of VALID_SCALES) {
        // Only surface core clinical scales as "pending" prompts (not WHODAS/QIDS-SR by default)
        if (!['PHQ-9', 'GAD-7', 'ASRM', 'C-SSRS'].includes(scale)) continue;

        const lastDate = latestMap.get(scale);
        const intervalDays = REASSESS_INTERVAL_DAYS[scale];

        if (!lastDate) {
          const display = ASSESSMENT_DISPLAY_COPY[scale];
          due.push({
            scale,
            days_overdue: intervalDays,
            interval_days: intervalDays,
            patient_title: display.patientTitle,
            patient_description: display.patientDescription,
            clinician_label: display.clinicianLabel,
            clinician_description: display.clinicianDescription,
            sensitive_intro: display.sensitiveIntro,
          });
        } else {
          const daysSince = Math.floor(
            (now.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24),
          );
          if (daysSince >= intervalDays) {
            const display = ASSESSMENT_DISPLAY_COPY[scale];
            due.push({
              scale,
              days_overdue: daysSince - intervalDays,
              interval_days: intervalDays,
              patient_title: display.patientTitle,
              patient_description: display.patientDescription,
              clinician_label: display.clinicianLabel,
              clinician_description: display.clinicianDescription,
              sensitive_intro: display.sensitiveIntro,
            });
          }
        }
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

    const patientId = request.user.sub;

    const rows = await sql<
      {
        id: string;
        scale: string;
        score: number;
        completed_at: string;
        loinc_code: string | null;
        notes: string | null;
      }[]
    >`
      SELECT id, scale, score, completed_at, loinc_code, notes
      FROM validated_assessments
      WHERE patient_id = ${patientId}
      ORDER BY completed_at DESC
      LIMIT 50
    `;

    return reply.send({ success: true, data: rows });
  });

  // ── GET /assessments/:id/fhir — FHIR R4 export ───────────────────────────
  fastify.get('/:id/fhir', auth, async (request, reply) => {
    const { id } = request.params as { id: string };
    const patientId = request.user.sub;

    const [row] = await sql<
      {
        id: string;
        scale: string;
        score: number;
        item_responses: Record<string, number>;
        completed_at: string;
        loinc_code: string | null;
      }[]
    >`
      SELECT id, scale, score, item_responses, completed_at, loinc_code
      FROM validated_assessments
      WHERE id = ${id}
        AND patient_id = ${patientId}
      LIMIT 1
    `;

    if (!row) {
      return reply
        .status(404)
        .send({ success: false, error: { code: 'NOT_FOUND', message: 'Assessment not found' } });
    }

    const fhir = toFhirQuestionnaireResponse(row);
    return reply.header('Content-Type', 'application/fhir+json').send(fhir);
  });
}
