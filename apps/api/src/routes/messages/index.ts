// =============================================================================
// COPE API — Secure messaging routes (Phase 2)
// GET    /api/v1/messages                      — list threads for the caller
// POST   /api/v1/messages                      — create thread + first message
// GET    /api/v1/messages/:threadId            — thread detail + paginated messages
// POST   /api/v1/messages/:threadId/messages   — post a message to a thread
// POST   /api/v1/messages/:threadId/read       — upsert read receipt
// PATCH  /api/v1/messages/:threadId            — update thread status (clinician/admin)
// GET    /api/v1/messages/prompt-templates     — structured check-in prompts (clinician/admin)
//
// Visibility is care-team-scoped, matching the OQ-009 journal-sharing model:
// patients see their own threads; clinicians see threads for patients on their
// care team; org admins see all org threads. Scope is enforced in SQL here
// (RLS in migration 022 is defence-in-depth).
//
// Bodies are encrypted with the org DEK before INSERT and decrypted only at
// this service boundary (plan Phase 1.1 — nothing plaintext at rest).
//
// Guardrails:
//   * Every thread response carries response_expectation_hours + patient-facing
//     copy (messaging is NOT a crisis channel — MESSAGING constants).
//   * Every PATIENT-authored message is screened by detectCrisisLanguage()
//     BEFORE encryption. A hit routes (critical clinical_alert, rule MSG-CRISIS,
//     WebSocket publish, 988/741741 resources in the response) — it never blocks
//     delivery. The write pipeline itself (screen → encrypt → idempotent INSERT
//     → alert → publish) lives in services/message-delivery, shared with the
//     offline sync push.
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  CreateMessageThreadSchema,
  PostMessageSchema,
  MarkThreadReadSchema,
  ThreadFilterSchema,
  UpdateThreadStatusSchema,
  PaginationSchema,
  UuidSchema,
  MESSAGING,
} from '@cope/shared';
import type { JwtPayload } from '../../plugins/auth.js';
import { auditLog } from '../../middleware/audit.js';
import { detectCrisisLanguage, crisisResourcesPayload } from '../../services/crisis-language.js';
import { encryptField, decryptField } from '../../services/field-encryption.js';
import {
  deliverPatientMessage,
  findReplayedMessage,
  insertCrisisAlert,
  publishMessageDelivered,
  selectMessageColumns,
  type MessageRow,
} from '../../services/message-delivery.js';
import {
  PROMPT_TEMPLATES,
  openStructuredData,
  prepareStructuredMessage,
} from './structured-prompts.js';

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

interface ThreadRow {
  can_acknowledge?: boolean;
  id: string;
  organisation_id: string;
  patient_id: string;
  subject: string;
  status: string;
  created_by_type: string;
  created_by_id: string | null;
  response_expectation_hours: number;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ThreadListRow extends ThreadRow {
  /** Shown to clinicians so a thread can never be mistaken for another patient's. */
  patient_first_name: string;
  patient_last_name: string;
  message_count: number;
  unread_count: number;
}

/** Attaches the response-time-expectation contract to every thread payload. */
function presentThread<T extends { response_expectation_hours: number }>(thread: T) {
  return { ...thread, response_expectation_copy: MESSAGING.RESPONSE_TIME_EXPECTATION_COPY };
}

/**
 * Clamps a client-supplied message_type by sender role. 'system' is
 * server-generated ONLY and is never accepted from any client; patients may
 * not author clinician-style prompts and clinicians may not forge patient
 * responses. Anything outside the sender's allowlist is stored as 'text'.
 */
function clampMessageType(senderType: 'patient' | 'clinician', requested: string): string {
  const allowed: readonly string[] =
    senderType === 'patient' ? ['text', 'checkin_response'] : ['text', 'checkin_prompt'];
  return allowed.includes(requested) ? requested : 'text';
}

/** Decrypts a message row at the service boundary and drops the ciphertext. */
async function presentMessage(orgId: string, row: MessageRow) {
  const { body_encrypted, ...rest } = row;
  const [body, structured_data] = await Promise.all([
    decryptField(orgId, body_encrypted),
    openStructuredData(orgId, row),
  ]);
  return {
    ...rest,
    acknowledged_at: row.acknowledged_at ?? null,
    acknowledged_by: row.acknowledged_by ?? null,
    structured_data,
    body,
  };
}

export default async function messageRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  // Same admin detection as journal routes: JWT role may say 'clinician' while
  // the clinician row carries role 'admin' (org-wide access).
  async function isAdminUser(user: JwtPayload): Promise<boolean> {
    if (user.role !== 'clinician' && user.role !== 'admin') return false;
    const [clinician] = await sql<{ role: string }[]>`
      SELECT role FROM clinicians WHERE id = ${user.sub}::UUID
        AND organisation_id = ${user.org_id}::UUID AND is_active
      LIMIT 1
    `;
    return clinician?.role === 'admin';
  }

  /** Fetches one thread with the caller's visibility scope enforced in SQL. */
  async function fetchThreadScoped(user: JwtPayload, threadId: string): Promise<ThreadRow | null> {
    if (user.role === 'patient') {
      const [thread] = await sql<ThreadRow[]>`
        SELECT id, organisation_id, patient_id, subject, status, created_by_type, created_by_id,
               response_expectation_hours, last_message_at, created_at, updated_at
        FROM message_threads
        WHERE id = ${threadId}::UUID AND patient_id = ${user.sub}::UUID
          AND organisation_id = ${user.org_id}::UUID
          AND EXISTS (
            SELECT 1 FROM patients p
            WHERE p.id = message_threads.patient_id AND p.organisation_id = message_threads.organisation_id
              AND p.is_active
          )
        LIMIT 1
      `;
      return thread ?? null;
    }

    if (await isAdminUser(user)) {
      const [thread] = await sql<ThreadRow[]>`
        SELECT id, organisation_id, patient_id, subject, status, created_by_type, created_by_id,
               response_expectation_hours, last_message_at, created_at, updated_at,
               witness_care_team_member(patient_id, organisation_id, ${user.sub}::UUID) AS can_acknowledge
        FROM message_threads
        WHERE id = ${threadId}::UUID AND organisation_id = ${user.org_id}::UUID
          AND EXISTS (
            SELECT 1 FROM patients p
            WHERE p.id = message_threads.patient_id AND p.organisation_id = message_threads.organisation_id
              AND p.is_active
          )
        LIMIT 1
      `;
      return thread ?? null;
    }

    const [thread] = await sql<ThreadRow[]>`
      SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
             t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
             t.updated_at, TRUE AS can_acknowledge
      FROM message_threads t
      WHERE t.id = ${threadId}::UUID AND t.organisation_id = ${user.org_id}::UUID
        AND witness_care_team_member(t.patient_id, t.organisation_id, ${user.sub}::UUID)
      LIMIT 1
    `;
    return thread ?? null;
  }

  // ---------------------------------------------------------------------------
  // GET /messages — list threads for the caller
  // ---------------------------------------------------------------------------
  fastify.get(
    '/',
    { ...auth, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const user = request.user;
      const filter = ThreadFilterSchema.parse(request.query);
      const limit = Math.min(filter.limit, MESSAGING.MAX_PAGE_SIZE);
      const offset = (filter.page - 1) * limit;
      const readerType = user.role === 'patient' ? 'patient' : 'clinician';
      const status = filter.status ?? null;
      const admin = user.role === 'patient' ? false : await isAdminUser(user);
      const patientFilter = filter.patient_id ?? null;

      // The page and count queries below are built from three composable
      // fragments so the three visibility scopes (patient / admin / care-team
      // clinician) share ONE query shape. Factories (not shared instances)
      // keep each interpolation independent.

      // A clinician may have several roles for the same patient. Membership
      // is a predicate, so it cannot duplicate threads or inflate pagination.
      const scopeJoin = () => sql`JOIN patients p
        ON p.id = t.patient_id AND p.organisation_id = t.organisation_id AND p.is_active`;

      /** Per-role WHERE: patients see own threads; clinicians org threads. */
      const scopeWhere = () =>
        user.role === 'patient'
          ? sql`t.patient_id = ${user.sub}::UUID AND t.organisation_id = ${user.org_id}::UUID`
          : sql`t.organisation_id = ${user.org_id}::UUID
              AND (${admin}::BOOLEAN OR witness_care_team_member(t.patient_id, t.organisation_id, ${user.sub}::UUID))
              AND (${patientFilter}::UUID IS NULL OR t.patient_id = ${patientFilter}::UUID)`;

      /**
       * Unread predicate for one thread (alias t) and this reader: messages
       * authored by someone else, created after the reader's high-water-mark
       * receipt. Shared by the page query's LATERAL count and the count
       * query's EXISTS — the two MUST stay in lockstep, or total/has_next lie
       * under unread_only and clients page forever.
       */
      const unreadPredicate = () => sql`
        NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
        AND NOT EXISTS (
          SELECT 1
          FROM message_read_receipts r
          JOIN messages m2 ON m2.id = r.last_read_message_id AND m2.thread_id = r.thread_id
          WHERE r.thread_id = t.id
            AND r.reader_type = ${readerType}
            AND r.reader_id = ${user.sub}::UUID
            AND (m.created_at, m.id) <= (m2.created_at, m2.id)
        )`;

      const threads = await sql<ThreadListRow[]>`
        SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
               t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
               t.updated_at,
               p.first_name AS patient_first_name, p.last_name AS patient_last_name,
               (SELECT COUNT(*)::INT FROM messages m WHERE m.thread_id = t.id) AS message_count,
               u.unread_count
        FROM message_threads t
        ${scopeJoin()}
        CROSS JOIN LATERAL (
          SELECT COUNT(*)::INT AS unread_count
          FROM messages m
          WHERE m.thread_id = t.id
            AND ${unreadPredicate()}
        ) u
        WHERE ${scopeWhere()}
          AND (${status}::TEXT IS NULL OR t.status = ${status})
          AND (${filter.unread_only}::BOOLEAN = FALSE OR u.unread_count > 0)
        ORDER BY t.last_message_at DESC NULLS LAST, t.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
      const [countRow] = await sql<{ count: string }[]>`
        SELECT COUNT(*) AS count FROM message_threads t
        ${scopeJoin()}
        WHERE ${scopeWhere()}
          AND (${status}::TEXT IS NULL OR t.status = ${status})
          AND (${filter.unread_only}::BOOLEAN = FALSE OR EXISTS (
            SELECT 1 FROM messages m
            WHERE m.thread_id = t.id
              AND ${unreadPredicate()}
          ))
      `;
      const total = Number(countRow?.count ?? 0);

      // Disclosure accounting: patients audit as themselves; clinicians/admins
      // audit the filtered patient when one is given, otherwise NO patient_id
      // (org-level access spans many patients — recording the clinician's own
      // UUID as the patient corrupted the audit trail).
      const auditPatientId = user.role === 'patient' ? user.sub : filter.patient_id;
      if (auditPatientId) {
        await request.auditAccess(auditPatientId, 'message_threads');
      } else {
        await auditLog({
          actor: user,
          action: 'read',
          resourceType: 'message_threads',
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
        });
      }

      return reply.send({
        success: true,
        data: {
          items: threads.map(presentThread),
          total,
          page: filter.page,
          limit,
          has_next: offset + threads.length < total,
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // GET /messages/prompt-templates — structured check-in prompts for composers
  // ---------------------------------------------------------------------------
  fastify.get(
    '/prompt-templates',
    { ...auth, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (request.user.role === 'patient') {
        return reply.status(403).send({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Only the care team can send check-in prompts' },
        });
      }
      return reply.send({ success: true, data: { items: PROMPT_TEMPLATES } });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /messages — create thread + first message (atomic)
  // ---------------------------------------------------------------------------
  fastify.post(
    '/',
    { ...auth, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const user = request.user;
      const input = CreateMessageThreadSchema.parse(request.body);

      // Resolve the thread's patient
      let patientId: string;
      if (user.role === 'patient') {
        if (input.patient_id && input.patient_id !== user.sub) {
          return reply.status(403).send({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Patients may only open threads for themselves' },
          });
        }
        patientId = user.sub;
      } else {
        if (!input.patient_id) {
          return reply.status(400).send({
            success: false,
            error: { code: 'PATIENT_ID_REQUIRED', message: 'patient_id is required for clinicians' },
          });
        }
        patientId = input.patient_id;
      }

      // Patient must exist in the caller's organisation
      const [patient] = await sql<{ id: string; organisation_id: string }[]>`
        SELECT id, organisation_id FROM patients WHERE id = ${patientId}::UUID
          AND organisation_id = ${user.org_id}::UUID AND is_active LIMIT 1
      `;
      if (!patient || patient.organisation_id !== user.org_id) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Patient not found' },
        });
      }

      // Non-admin clinicians must be on the patient's care team (OQ-009)
      if (user.role !== 'patient' && !(await isAdminUser(user))) {
        const [membership] = await sql<{ id: string }[]>`
          SELECT ${patientId}::UUID AS id WHERE
            witness_care_team_member(${patientId}::UUID, ${user.org_id}::UUID, ${user.sub}::UUID)
        `;
        if (!membership) {
          return reply.status(403).send({
            success: false,
            error: { code: 'FORBIDDEN', message: "Not on this patient's care team" },
          });
        }
      }

      const orgId = patient.organisation_id;
      const senderType = user.role === 'patient' ? 'patient' : 'clinician';
      // Never trust the client's message_type — clamp by sender role.
      const messageType = clampMessageType(senderType, input.message_type);
      const normalizedClientMsgId = input.client_message_id?.toLowerCase() ?? null;

      // Fast-path idempotent thread-create replay (also re-checked under xact lock below)
      if (normalizedClientMsgId) {
        const [replayedMsg] = await sql<MessageRow[]>`
          SELECT ${selectMessageColumns()}
          FROM messages
          WHERE sender_id = ${user.sub}::UUID
            AND LOWER(client_message_id::text) = ${normalizedClientMsgId}
          LIMIT 1
        `;
        if (replayedMsg) {
          const [replayedThread] = await sql<ThreadRow[]>`
            SELECT id, organisation_id, patient_id, subject, status, created_by_type, created_by_id,
                   response_expectation_hours, last_message_at, created_at, updated_at
            FROM message_threads
            WHERE id = ${replayedMsg.thread_id}::UUID
              AND patient_id = ${patientId}::UUID
            LIMIT 1
          `;
          if (replayedThread) {
            return reply.status(200).send({
              success: true,
              data: {
                thread: presentThread(replayedThread),
                message: await presentMessage(orgId, replayedMsg),
                idempotent_replay: true,
              },
            });
          }
        }
      }

      const structured = await prepareStructuredMessage({
        orgId: orgId,
        threadId: null,
        senderType,
        requestedType: input.message_type,
        body: input.body,
        structuredData: input.structured_data ?? null,
      });
      if (!structured.ok) {
        return reply.status(structured.status).send({
          success: false,
          error: { code: structured.code, message: structured.message },
        });
      }

      // Crisis screen on the PLAINTEXT before encryption (patient-authored only)
      const crisis =
        senderType === 'patient'
          ? detectCrisisLanguage(structured.body)
          : { detected: false, categories: [] };

      const bodyEncrypted = await encryptField(orgId, structured.body);
      const structuredJson = structured.stored ? JSON.stringify(structured.stored) : null;

      const result = await sql.begin(async (trx) => {
        // postgres.js's TransactionSql type is Omit<Sql, ...>, which drops the
        // tagged-template call signatures — runtime shape is identical.
        const tx = trx as unknown as typeof sql;

        // Serialize concurrent duplicate POST /messages for the same sender + client_message_id
        if (normalizedClientMsgId) {
          await tx`
            SELECT pg_advisory_xact_lock(hashtextextended(${`${user.sub}:${normalizedClientMsgId}`}, 0))
          `;
          const [replayedMsg] = await tx<MessageRow[]>`
            SELECT ${selectMessageColumns()}
            FROM messages
            WHERE sender_id = ${user.sub}::UUID
              AND LOWER(client_message_id::text) = ${normalizedClientMsgId}
            LIMIT 1
          `;
          if (replayedMsg) {
            const [replayedThread] = await tx<ThreadRow[]>`
              SELECT id, organisation_id, patient_id, subject, status, created_by_type, created_by_id,
                     response_expectation_hours, last_message_at, created_at, updated_at
              FROM message_threads
              WHERE id = ${replayedMsg.thread_id}::UUID
                AND patient_id = ${patientId}::UUID
              LIMIT 1
            `;
            if (replayedThread) {
              return { replayed: true as const, thread: replayedThread, message: replayedMsg, alertId: null };
            }
            // Same id, different patient: refuse rather than guess the recipient.
            return { idReused: true as const };
          }
        }

        const [thread] = await tx<ThreadRow[]>`
          INSERT INTO message_threads (
            organisation_id, patient_id, subject, status,
            created_by_type, created_by_id, response_expectation_hours, last_message_at
          ) VALUES (
            ${orgId}::UUID, ${patientId}::UUID, ${input.subject}, 'active',
            ${senderType}, ${user.sub}::UUID,
            ${MESSAGING.RESPONSE_TIME_EXPECTATION_HOURS}, NOW()
          )
          RETURNING id, organisation_id, patient_id, subject, status, created_by_type,
                    created_by_id, response_expectation_hours, last_message_at, created_at,
                    updated_at
        `;
        if (!thread) throw new Error('Failed to create message thread');

        const [message] = await tx<MessageRow[]>`
          INSERT INTO messages (
            thread_id, sender_type, sender_id, message_type,
            body_encrypted, structured_data, client_message_id, crisis_language_detected
          ) VALUES (
            ${thread.id}::UUID, ${senderType}, ${user.sub}::UUID, ${messageType},
            ${bodyEncrypted}, ${structuredJson}::TEXT::JSONB, ${normalizedClientMsgId},
            ${crisis.detected}
          )
          RETURNING ${selectMessageColumns()}
        `;
        if (!message) throw new Error('Failed to create first message');

        const alertId = crisis.detected
          ? await insertCrisisAlert(tx, patientId, orgId, message.id, crisis.categories)
          : null;

        return { replayed: false as const, thread, message, alertId };
      });

      if ('idReused' in result) {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'This message id was already used in another conversation',
          },
        });
      }

      if (result.replayed) {
        return reply.status(200).send({
          success: true,
          data: {
            thread: presentThread(result.thread),
            message: await presentMessage(orgId, result.message),
            idempotent_replay: true,
          },
        });
      }

      await publishMessageDelivered(fastify.log, {
        threadId: result.thread.id,
        orgId: result.thread.organisation_id,
        patientId: result.thread.patient_id,
        senderType,
        messageId: result.message.id,
        createdAt: String(result.message.created_at),
        alertId: result.alertId,
      });
      await request.auditMutation('create', patientId, 'message_threads', result.thread.id);

      const { body_encrypted: _ct, ...messageRest } = result.message;
      return reply.status(201).send({
        success: true,
        data: {
          thread: presentThread(result.thread),
          message: {
            ...messageRest,
            acknowledged_at: result.message.acknowledged_at ?? null,
            acknowledged_by: result.message.acknowledged_by ?? null,
            structured_data: structured.presented,
            body: structured.body,
          },
          // Guardrail: crisis resources surface immediately, delivery unaffected.
          ...(crisis.detected ? { crisis_resources: crisisResourcesPayload() } : {}),
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // GET /messages/:threadId — thread detail + paginated messages (oldest→newest)
  // ---------------------------------------------------------------------------
  fastify.get(
    '/:threadId',
    { ...auth, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { threadId } = z.object({ threadId: UuidSchema }).parse(request.params);
      const query = PaginationSchema.parse(request.query);
      const user = request.user;

      const thread = await fetchThreadScoped(user, threadId);
      if (!thread) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      const limit = Math.min(query.limit, MESSAGING.MAX_PAGE_SIZE);
      const offset = (query.page - 1) * limit;

      // The page, receipts, and count queries are independent — run in parallel.
      const [rows, receipts, countRows] = await Promise.all([
        sql<MessageRow[]>`
          SELECT ${selectMessageColumns()}
          FROM messages
          WHERE thread_id = ${threadId}::UUID
          ORDER BY created_at ASC, id ASC
          LIMIT ${limit} OFFSET ${offset}
        `,
        sql`
          SELECT thread_id, reader_type, reader_id, last_read_message_id, read_at
          FROM message_read_receipts
          WHERE thread_id = ${threadId}::UUID
        `,
        sql<{ count: string }[]>`
          SELECT COUNT(*) AS count FROM messages WHERE thread_id = ${threadId}::UUID
        `,
      ]);
      // Decrypt at the service boundary — ciphertext never leaves the API.
      const messages = await Promise.all(
        rows.map((row) => presentMessage(thread.organisation_id, row)),
      );
      const total = Number(countRows[0]?.count ?? 0);

      await request.auditAccess(thread.patient_id, 'message_threads', threadId);

      return reply.send({
        success: true,
        data: {
          thread: presentThread(thread),
          can_acknowledge: user.role !== 'patient' && thread.can_acknowledge === true && thread.status === 'active',
          messages,
          read_receipts: receipts,
          total,
          page: query.page,
          limit,
          has_next: offset + messages.length < total,
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /messages/:threadId/messages — post a message
  // ---------------------------------------------------------------------------
  fastify.post(
    '/:threadId/messages',
    { ...auth, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { threadId } = z.object({ threadId: UuidSchema }).parse(request.params);
      const input = PostMessageSchema.parse(request.body);
      const user = request.user;

      const thread = await fetchThreadScoped(user, threadId);
      if (!thread) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      const senderType = user.role === 'patient' ? 'patient' : 'clinician';
      // Never trust the client's message_type — clamp by sender role.
      const messageType = clampMessageType(senderType, input.message_type);

      // Offline idempotency: a replayed client_message_id returns the original
      // message with 200 — never a duplicate (checked before the status gate so
      // replays of already-delivered messages stay idempotent post-close).
      if (input.client_message_id) {
        const existing = await findReplayedMessage(threadId, user.sub, input.client_message_id);
        if (existing) {
          return reply.send({
            success: true,
            data: {
              message: await presentMessage(thread.organisation_id, existing),
              idempotent_replay: true,
            },
          });
        }
      }

      if (thread.status !== 'active') {
        return reply.status(409).send({
          success: false,
          error: {
            code: 'THREAD_NOT_ACTIVE',
            message: `Cannot post to a ${thread.status} thread`,
          },
        });
      }

      const structured = await prepareStructuredMessage({
        orgId: thread.organisation_id,
        threadId,
        senderType,
        requestedType: input.message_type,
        body: input.body,
        structuredData: input.structured_data ?? null,
      });
      if (!structured.ok) {
        return reply.status(structured.status).send({
          success: false,
          error: { code: structured.code, message: structured.message },
        });
      }

      // Shared delivery pipeline (services/message-delivery): crisis screen →
      // encrypt → idempotent INSERT → last_message_at → atomic crisis alert →
      // fire-and-forget WS publishes. Oversize bodies were already rejected by
      // PostMessageSchema above.
      const result = await deliverPatientMessage({
        threadId,
        orgId: thread.organisation_id,
        patientId: thread.patient_id,
        senderId: user.sub,
        senderType,
        body: structured.body,
        messageType,
        clientMessageId: input.client_message_id ?? null,
        structuredData: structured.stored,
        log: fastify.log,
      });

      // Lost a concurrent idempotency race — return the winner's row.
      if (result.replayed) {
        if (!result.message) {
          throw new Error('Idempotent insert returned no row and no existing row');
        }
        return reply.send({
          success: true,
          data: {
            message: await presentMessage(thread.organisation_id, result.message),
            idempotent_replay: true,
          },
        });
      }

      await request.auditMutation('create', thread.patient_id, 'messages', result.message.id);

      const { body_encrypted: _ct, ...messageRest } = result.message;
      return reply.status(201).send({
        success: true,
        data: {
          message: {
            ...messageRest,
            structured_data: structured.presented,
            body: structured.body,
          },
          // Guardrail: 988/741741 resources surface immediately on detection.
          ...(result.crisis.detected ? { crisis_resources: crisisResourcesPayload() } : {}),
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /messages/:threadId/read — upsert read receipt
  // ---------------------------------------------------------------------------
  fastify.post(
    '/:threadId/read',
    { ...auth, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { threadId } = z.object({ threadId: UuidSchema }).parse(request.params);
      const input = MarkThreadReadSchema.parse(request.body);
      const user = request.user;

      const thread = await fetchThreadScoped(user, threadId);
      if (!thread) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      // The high-water-mark message must belong to this thread
      const [marker] = await sql<{ id: string }[]>`
        SELECT id FROM messages
        WHERE id = ${input.last_read_message_id}::UUID AND thread_id = ${threadId}::UUID
        LIMIT 1
      `;
      if (!marker) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Message not found in this thread' },
        });
      }

      const readerType = user.role === 'patient' ? 'patient' : 'clinician';
      const [receipt] = await sql`
        INSERT INTO message_read_receipts (
          thread_id, reader_type, reader_id, last_read_message_id, read_at
        ) VALUES (
          ${threadId}::UUID, ${readerType}, ${user.sub}::UUID,
          ${input.last_read_message_id}::UUID, NOW()
        )
        ON CONFLICT (thread_id, reader_type, reader_id) DO UPDATE
          SET (last_read_message_id, read_at) = (
            SELECT candidate.id,
                   CASE WHEN candidate.id = message_read_receipts.last_read_message_id
                     THEN message_read_receipts.read_at ELSE clock_timestamp() END
            FROM messages candidate
            WHERE candidate.thread_id = EXCLUDED.thread_id
              AND candidate.id IN (message_read_receipts.last_read_message_id, EXCLUDED.last_read_message_id)
            ORDER BY candidate.created_at DESC, candidate.id DESC
            LIMIT 1
          )
        RETURNING thread_id, reader_type, reader_id, last_read_message_id, read_at
      `;

      await request.auditMutation('update', thread.patient_id, 'message_read_receipts', threadId);

      return reply.send({ success: true, data: receipt });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /messages/:threadId/messages/:messageId/acknowledge
  // Explicit clinician acknowledgement (canonical acknowledged_at; NEVER inferred
  // from read receipts). Clinician/admin on care team only.
  // ---------------------------------------------------------------------------
  fastify.post(
    '/:threadId/messages/:messageId/acknowledge',
    { ...auth, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { threadId, messageId } = z
        .object({ threadId: UuidSchema, messageId: UuidSchema })
        .parse(request.params);
      const user = request.user;

      if (user.role !== 'clinician' && user.role !== 'admin') {
        return reply.status(403).send({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Only the care team can acknowledge messages' },
        });
      }

      const thread = await fetchThreadScoped(user, threadId);
      if (!thread) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      // A receipt is a clinician action on a specific incoming patient message.
      // Recheck membership and thread state in the write, even for org admins.
      const [updated] = await sql<MessageRow[]>`
        UPDATE messages
        SET acknowledged_at = COALESCE(acknowledged_at, NOW()),
            acknowledged_by = COALESCE(acknowledged_by, ${user.sub}::UUID)
        WHERE id = ${messageId}::UUID
          AND thread_id = ${threadId}::UUID
          AND sender_type = 'patient'
          AND message_type IN ('text', 'checkin_response')
          AND EXISTS (
            SELECT 1 FROM message_threads AS t
            WHERE t.id = messages.thread_id AND t.status = 'active'
              AND t.organisation_id = ${user.org_id}::UUID
              AND t.patient_id = messages.sender_id
              AND witness_care_team_member(t.patient_id, t.organisation_id, ${user.sub}::UUID)
          )
        RETURNING ${selectMessageColumns()}
      `;

      if (!updated) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Message not found in this thread' },
        });
      }

      await request.auditMutation('acknowledge', thread.patient_id, 'messages', messageId);

      return reply.send({
        success: true,
        data: {
          message: await presentMessage(thread.organisation_id, updated),
        },
      });
    },
  );

  // ---------------------------------------------------------------------------
  // PATCH /messages/:threadId — update thread status (clinician/admin only)
  // ---------------------------------------------------------------------------
  fastify.patch(
    '/:threadId',
    { ...auth, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { threadId } = z.object({ threadId: UuidSchema }).parse(request.params);
      const input = UpdateThreadStatusSchema.parse(request.body);
      const user = request.user;

      if (user.role === 'patient') {
        return reply.status(403).send({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Only the care team can change thread status' },
        });
      }

      // ONE scoped UPDATE: the write itself enforces visibility (org for
      // admins, care-team membership for clinicians), so a thread outside the
      // caller's scope is indistinguishable from a missing one — zero rows is
      // the single 404 path.
      const admin = await isAdminUser(user);
      const [updated] = await sql<ThreadRow[]>`
        UPDATE message_threads SET status = ${input.status}, updated_at = NOW()
        WHERE id = ${threadId}::UUID
          AND organisation_id = ${user.org_id}::UUID
          AND (${admin}::BOOLEAN OR witness_care_team_member(patient_id, organisation_id, ${user.sub}::UUID))
          AND EXISTS (
            SELECT 1 FROM patients p WHERE p.id = message_threads.patient_id
              AND p.organisation_id = message_threads.organisation_id AND p.is_active
          )
        RETURNING id, organisation_id, patient_id, subject, status, created_by_type,
                  created_by_id, response_expectation_hours, last_message_at, created_at,
                  updated_at
      `;
      if (!updated) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      await request.auditMutation('update', updated.patient_id, 'message_threads', threadId);

      return reply.send({ success: true, data: presentThread(updated) });
    },
  );
}
