// An explicit review belongs to one shared revision. A clinician's focus is
// published separately and never requires the patient to share an agenda.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import { UuidSchema } from '@cope/shared';
import { decryptField, encryptField } from '../../services/field-encryption.js';
import { canContactPatient, notifyPatient } from '../notifications/care-team.js';

const PatientParams = z.object({ patientId: UuidSchema });
const ReviewBody = z.object({ revision: z.number().int().positive().max(2_147_483_647) }).strict();
const TakeawayBody = z
  .object({
    text: z.string().trim().min(1).max(280),
    client_mutation_id: UuidSchema,
  })
  .strict();

interface TakeawayMetadata {
  id: string;
  created_at: string;
  clinician_display: string | null;
}

type TakeawayRow = TakeawayMetadata & { text_encrypted: string };

const unavailable = (reply: FastifyReply) =>
  reply.status(404).send({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Care record unavailable' },
  });

function presentTakeaway(row: TakeawayMetadata, text: string) {
  return {
    id: row.id,
    text,
    created_at: row.created_at,
    clinician_display: row.clinician_display ?? 'Care team clinician',
  };
}

async function readTakeaway(request: FastifyRequest, reply: FastifyReply, patientId: string) {
  const { sub, org_id: orgId, role } = request.user;
  const [row] = await sql<(TakeawayRow | { id: null })[]>`
    SELECT t.id, t.text_encrypted, t.created_at,
           NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS clinician_display
    FROM patients p
    LEFT JOIN LATERAL (
      SELECT id, text_encrypted, created_at, clinician_id
      FROM pre_visit_takeaways
      WHERE patient_id = p.id AND organisation_id = p.organisation_id
      ORDER BY created_at DESC, id DESC LIMIT 1
    ) t ON TRUE
    LEFT JOIN clinicians c ON c.id = t.clinician_id AND c.organisation_id = p.organisation_id
    WHERE p.id = ${patientId} AND p.organisation_id = ${orgId} AND p.is_active
      AND (${role === 'patient' && sub === patientId}
           OR witness_care_team_member(p.id, p.organisation_id, ${sub}))
  `;
  if (!row) return unavailable(reply);
  await request.auditAccess(patientId, 'pre_visit_takeaway', row.id ?? undefined);
  const takeaway =
    row.id === null ? null : presentTakeaway(row, await decryptField(orgId, row.text_encrypted));
  return reply.send({ success: true, data: { takeaway } });
}

export function registerClinicianResponses(fastify: FastifyInstance) {
  const clinician = { preHandler: [fastify.requireRole(['clinician', 'admin'])] };
  const patient = { preHandler: [fastify.requireRole(['patient'])] };

  fastify.post('/patient/:patientId/acknowledge', clinician, async (request, reply) => {
    const { patientId } = PatientParams.parse(request.params);
    const { revision } = ReviewBody.parse(request.body);
    const { sub, org_id: orgId } = request.user;
    const result = await sql.begin(async (trx) => {
      const tx = trx as unknown as typeof sql;
      // Serialize against patient edits, unsharing and competing reviewers.
      // A stale revision cannot result in a receipt for the new contents.
      const [agenda] = await tx<{ id: string; revision: number }[]>`
        SELECT id, revision FROM pre_visit_agendas
        WHERE patient_id = ${patientId} AND organisation_id = ${orgId}
          AND shared_with_care_team = TRUE
          AND witness_care_team_member(patient_id, organisation_id, ${sub})
        FOR UPDATE
      `;
      if (!agenda) return { kind: 'missing' as const };
      if (agenda.revision !== revision) return { kind: 'stale' as const };

      const [created] = await tx`
        INSERT INTO pre_visit_agenda_reviews (agenda_id, revision, acknowledged_by)
        VALUES (${agenda.id}, ${revision}, ${sub})
        ON CONFLICT (agenda_id) DO NOTHING
        RETURNING agenda_id
      `;
      const [receipt] = await tx<
        {
          acknowledged_at: string;
          acknowledged_by_display: string | null;
        }[]
      >`
        SELECT r.acknowledged_at,
               NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS acknowledged_by_display
        FROM pre_visit_agenda_reviews r
        LEFT JOIN clinicians c ON c.id = r.acknowledged_by AND c.organisation_id = ${orgId}
        WHERE r.agenda_id = ${agenda.id} AND r.revision = ${revision}
      `;
      if (!receipt) throw new Error('Missing agenda review after acknowledgement');
      return { kind: 'ok' as const, created: Boolean(created), data: { ...agenda, ...receipt } };
    });
    if (result.kind === 'missing') return unavailable(reply);
    if (result.kind === 'stale') {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'This agenda changed. Review the latest version first.',
        },
      });
    }
    if (result.created) {
      await request.auditMutation('acknowledge', patientId, 'pre_visit_agenda', result.data.id);
    } else {
      await request.auditAccess(patientId, 'pre_visit_agenda', result.data.id);
    }
    return reply.send({ success: true, data: result.data });
  });

  fastify.get('/current/takeaway', patient, (request, reply) =>
    readTakeaway(request, reply, request.user.sub),
  );

  fastify.get('/patient/:patientId/takeaway', clinician, (request, reply) =>
    readTakeaway(request, reply, PatientParams.parse(request.params).patientId),
  );

  fastify.post('/patient/:patientId/takeaway', clinician, async (request, reply) => {
    const { patientId } = PatientParams.parse(request.params);
    const { text, client_mutation_id: mutationId } = TakeawayBody.parse(request.body);
    const { sub, org_id: orgId } = request.user;
    if (!(await canContactPatient(request.user, patientId))) return unavailable(reply);

    const encrypted = await encryptField(orgId, text);
    const [created] = await sql<TakeawayMetadata[]>`
      WITH published AS (
        INSERT INTO pre_visit_takeaways
          (organisation_id, patient_id, clinician_id, client_mutation_id, text_encrypted)
        SELECT ${orgId}, ${patientId}, ${sub}, ${mutationId}, ${encrypted}
        WHERE witness_care_team_member(${patientId}, ${orgId}, ${sub})
        ON CONFLICT (clinician_id, client_mutation_id) DO NOTHING
        RETURNING id, created_at, clinician_id, organisation_id
      )
      SELECT t.id, t.created_at,
             NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS clinician_display
      FROM published t
      JOIN clinicians c ON c.id = t.clinician_id AND c.organisation_id = t.organisation_id
    `;
    if (created) {
      await request.auditMutation('create', patientId, 'pre_visit_takeaway', created.id);
      await notifyPatient(patientId, 'takeaway');
      return reply.send({ success: true, data: { takeaway: presentTakeaway(created, text) } });
    }

    // Use a fresh snapshot after ON CONFLICT waits for a concurrent winner.
    // Never return a different patient's note for a reused mutation key.
    const [original] = await sql<TakeawayRow[]>`
      SELECT t.id, t.text_encrypted, t.created_at,
             NULLIF(BTRIM(CONCAT_WS(' ', c.title, c.first_name, c.last_name)), '') AS clinician_display
      FROM pre_visit_takeaways t
      JOIN clinicians c ON c.id = t.clinician_id AND c.organisation_id = t.organisation_id
      WHERE t.clinician_id = ${sub} AND t.client_mutation_id = ${mutationId}
        AND t.patient_id = ${patientId} AND t.organisation_id = ${orgId}
        AND witness_care_team_member(t.patient_id, t.organisation_id, ${sub})
    `;
    if (!original || (await decryptField(orgId, original.text_encrypted)) !== text) {
      return reply.status(409).send({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'Publication could not be replayed. Refresh and try again.',
        },
      });
    }
    await request.auditAccess(patientId, 'pre_visit_takeaway', original.id);
    return reply.send({ success: true, data: { takeaway: presentTakeaway(original, text) } });
  });
}
