// =============================================================================
// COPE API — Secure messaging routes (Phase 2)
// GET    /api/v1/messages                      — list threads for the caller
// POST   /api/v1/messages                      — create thread + first message
// GET    /api/v1/messages/:threadId            — thread detail + paginated messages
// POST   /api/v1/messages/:threadId/messages   — post a message to a thread
// POST   /api/v1/messages/:threadId/read       — upsert read receipt
// PATCH  /api/v1/messages/:threadId            — update thread status (clinician/admin)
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
//     delivery.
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
import { publishAlert, publishMessageCreated } from '../../plugins/websocket.js';

// PHI-free by design: alert title/body must never include message content.
const CRISIS_ALERT_RULE_KEY = 'MSG-CRISIS';
const CRISIS_ALERT_TITLE = 'Crisis language detected in a secure message';
const CRISIS_ALERT_BODY =
  'The crisis-language screen flagged a patient message. Open the message thread and ' +
  'follow the crisis response protocol.';

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

interface ThreadRow {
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
  message_count: number;
  unread_count: number;
}

interface MessageRow {
  id: string;
  thread_id: string;
  sender_type: string;
  sender_id: string | null;
  message_type: string;
  body_encrypted: string;
  structured_data: Record<string, unknown> | null;
  client_message_id: string | null;
  supersedes_message_id: string | null;
  crisis_language_detected: boolean;
  created_at: string;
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
  return { ...rest, body: await decryptField(orgId, body_encrypted) };
}

export default async function messageRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  // Same admin detection as journal routes: JWT role may say 'clinician' while
  // the clinician row carries role 'admin' (org-wide access).
  async function isAdminUser(user: JwtPayload): Promise<boolean> {
    if (user.role === 'admin') return true;
    if (user.role !== 'clinician') return false;
    const [clinician] = await sql<{ role: string }[]>`
      SELECT role FROM clinicians WHERE id = ${user.sub}::UUID LIMIT 1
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
        LIMIT 1
      `;
      return thread ?? null;
    }

    if (await isAdminUser(user)) {
      const [thread] = await sql<ThreadRow[]>`
        SELECT id, organisation_id, patient_id, subject, status, created_by_type, created_by_id,
               response_expectation_hours, last_message_at, created_at, updated_at
        FROM message_threads
        WHERE id = ${threadId}::UUID AND organisation_id = ${user.org_id}::UUID
        LIMIT 1
      `;
      return thread ?? null;
    }

    const [thread] = await sql<ThreadRow[]>`
      SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
             t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
             t.updated_at
      FROM message_threads t
      JOIN care_team_members ctm
        ON ctm.patient_id = t.patient_id
       AND ctm.clinician_id = ${user.sub}::UUID
       AND ctm.unassigned_at IS NULL
      WHERE t.id = ${threadId}::UUID AND t.organisation_id = ${user.org_id}::UUID
      LIMIT 1
    `;
    return thread ?? null;
  }

  /**
   * Crisis routing (Phase 2.4) inside the write transaction: flags the message,
   * inserts a PHI-free critical clinical_alert. Returns the alert id for the
   * post-commit WebSocket publish.
   */
  async function insertCrisisAlert(
    tx: typeof sql,
    patientId: string,
    orgId: string,
    messageId: string,
    categories: string[],
  ): Promise<string | null> {
    const [alert] = await tx<{ id: string }[]>`
      INSERT INTO clinical_alerts (
        patient_id, organisation_id, alert_type, severity,
        title, body, source_table, source_id, rule_key, rule_context
      ) VALUES (
        ${patientId}::UUID, ${orgId}::UUID, 'safety_flag', 'critical',
        ${CRISIS_ALERT_TITLE}, ${CRISIS_ALERT_BODY},
        'messages', ${messageId}::UUID, ${CRISIS_ALERT_RULE_KEY},
        ${JSON.stringify({ categories })}::JSONB
      )
      RETURNING id
    `;
    return alert?.id ?? null;
  }

  /** Publishes crisis alert + message-created events; never blocks delivery. */
  async function publishAfterCommit(
    log: FastifyInstance['log'],
    thread: { id: string; organisation_id: string; patient_id: string },
    message: { id: string; created_at: string },
    senderType: string,
    alertId: string | null,
  ): Promise<void> {
    try {
      if (alertId) {
        await publishAlert(thread.patient_id, thread.organisation_id, {
          alertId,
          severity: 'critical',
          title: CRISIS_ALERT_TITLE,
          ruleKey: CRISIS_ALERT_RULE_KEY,
          patientId: thread.patient_id,
        });
      }
      // STRICTLY identifiers + timestamps — no body/subject/PHI (guardrail 7).
      await publishMessageCreated(thread.organisation_id, {
        threadId: thread.id,
        messageId: message.id,
        patientId: thread.patient_id,
        senderType,
        createdAt: String(message.created_at),
      });
    } catch (err) {
      log.warn({ err }, '[messages] WebSocket publish failed (message already delivered)');
    }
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

      let threads: ThreadListRow[];
      let total: number;

      if (user.role === 'patient') {
        threads = await sql<ThreadListRow[]>`
          SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
                 t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
                 t.updated_at,
                 (SELECT COUNT(*)::INT FROM messages m WHERE m.thread_id = t.id) AS message_count,
                 u.unread_count
          FROM message_threads t
          CROSS JOIN LATERAL (
            SELECT COUNT(*)::INT AS unread_count
            FROM messages m
            WHERE m.thread_id = t.id
              AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
              AND m.created_at > COALESCE((
                SELECT m2.created_at
                FROM message_read_receipts r
                JOIN messages m2 ON m2.id = r.last_read_message_id
                WHERE r.thread_id = t.id
                  AND r.reader_type = ${readerType}
                  AND r.reader_id = ${user.sub}::UUID
              ), 'epoch'::TIMESTAMPTZ)
          ) u
          WHERE t.patient_id = ${user.sub}::UUID
            AND (${status}::TEXT IS NULL OR t.status = ${status})
            AND (${filter.unread_only}::BOOLEAN = FALSE OR u.unread_count > 0)
          ORDER BY t.last_message_at DESC NULLS LAST, t.created_at DESC
          LIMIT ${limit} OFFSET ${offset}
        `;
        // The count must apply the same unread predicate as the page query,
        // or total/has_next lie under unread_only and clients page forever.
        const [countRow] = await sql<{ count: string }[]>`
          SELECT COUNT(*) AS count FROM message_threads t
          WHERE t.patient_id = ${user.sub}::UUID
            AND (${status}::TEXT IS NULL OR t.status = ${status})
            AND (${filter.unread_only}::BOOLEAN = FALSE OR EXISTS (
              SELECT 1 FROM messages m
              WHERE m.thread_id = t.id
                AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
                AND m.created_at > COALESCE((
                  SELECT m2.created_at
                  FROM message_read_receipts r
                  JOIN messages m2 ON m2.id = r.last_read_message_id
                  WHERE r.thread_id = t.id
                    AND r.reader_type = ${readerType}
                    AND r.reader_id = ${user.sub}::UUID
                ), 'epoch'::TIMESTAMPTZ)
            ))
        `;
        total = Number(countRow?.count ?? 0);
      } else {
        const admin = await isAdminUser(user);
        const patientFilter = filter.patient_id ?? null;

        if (admin) {
          threads = await sql<ThreadListRow[]>`
            SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
                   t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
                   t.updated_at,
                   (SELECT COUNT(*)::INT FROM messages m WHERE m.thread_id = t.id) AS message_count,
                   u.unread_count
            FROM message_threads t
            CROSS JOIN LATERAL (
              SELECT COUNT(*)::INT AS unread_count
              FROM messages m
              WHERE m.thread_id = t.id
                AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
                AND m.created_at > COALESCE((
                  SELECT m2.created_at
                  FROM message_read_receipts r
                  JOIN messages m2 ON m2.id = r.last_read_message_id
                  WHERE r.thread_id = t.id
                    AND r.reader_type = ${readerType}
                    AND r.reader_id = ${user.sub}::UUID
                ), 'epoch'::TIMESTAMPTZ)
            ) u
            WHERE t.organisation_id = ${user.org_id}::UUID
              AND (${patientFilter}::UUID IS NULL OR t.patient_id = ${patientFilter}::UUID)
              AND (${status}::TEXT IS NULL OR t.status = ${status})
              AND (${filter.unread_only}::BOOLEAN = FALSE OR u.unread_count > 0)
            ORDER BY t.last_message_at DESC NULLS LAST, t.created_at DESC
            LIMIT ${limit} OFFSET ${offset}
          `;
          // Same unread predicate as the page query (see patient branch note).
          const [countRow] = await sql<{ count: string }[]>`
            SELECT COUNT(*) AS count FROM message_threads t
            WHERE t.organisation_id = ${user.org_id}::UUID
              AND (${patientFilter}::UUID IS NULL OR t.patient_id = ${patientFilter}::UUID)
              AND (${status}::TEXT IS NULL OR t.status = ${status})
              AND (${filter.unread_only}::BOOLEAN = FALSE OR EXISTS (
                SELECT 1 FROM messages m
                WHERE m.thread_id = t.id
                  AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
                  AND m.created_at > COALESCE((
                    SELECT m2.created_at
                    FROM message_read_receipts r
                    JOIN messages m2 ON m2.id = r.last_read_message_id
                    WHERE r.thread_id = t.id
                      AND r.reader_type = ${readerType}
                      AND r.reader_id = ${user.sub}::UUID
                  ), 'epoch'::TIMESTAMPTZ)
              ))
          `;
          total = Number(countRow?.count ?? 0);
        } else {
          threads = await sql<ThreadListRow[]>`
            SELECT t.id, t.organisation_id, t.patient_id, t.subject, t.status, t.created_by_type,
                   t.created_by_id, t.response_expectation_hours, t.last_message_at, t.created_at,
                   t.updated_at,
                   (SELECT COUNT(*)::INT FROM messages m WHERE m.thread_id = t.id) AS message_count,
                   u.unread_count
            FROM message_threads t
            JOIN care_team_members ctm
              ON ctm.patient_id = t.patient_id
             AND ctm.clinician_id = ${user.sub}::UUID
             AND ctm.unassigned_at IS NULL
            CROSS JOIN LATERAL (
              SELECT COUNT(*)::INT AS unread_count
              FROM messages m
              WHERE m.thread_id = t.id
                AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
                AND m.created_at > COALESCE((
                  SELECT m2.created_at
                  FROM message_read_receipts r
                  JOIN messages m2 ON m2.id = r.last_read_message_id
                  WHERE r.thread_id = t.id
                    AND r.reader_type = ${readerType}
                    AND r.reader_id = ${user.sub}::UUID
                ), 'epoch'::TIMESTAMPTZ)
            ) u
            WHERE t.organisation_id = ${user.org_id}::UUID
              AND (${patientFilter}::UUID IS NULL OR t.patient_id = ${patientFilter}::UUID)
              AND (${status}::TEXT IS NULL OR t.status = ${status})
              AND (${filter.unread_only}::BOOLEAN = FALSE OR u.unread_count > 0)
            ORDER BY t.last_message_at DESC NULLS LAST, t.created_at DESC
            LIMIT ${limit} OFFSET ${offset}
          `;
          // Same unread predicate as the page query (see patient branch note).
          const [countRow] = await sql<{ count: string }[]>`
            SELECT COUNT(*) AS count FROM message_threads t
            JOIN care_team_members ctm
              ON ctm.patient_id = t.patient_id
             AND ctm.clinician_id = ${user.sub}::UUID
             AND ctm.unassigned_at IS NULL
            WHERE t.organisation_id = ${user.org_id}::UUID
              AND (${patientFilter}::UUID IS NULL OR t.patient_id = ${patientFilter}::UUID)
              AND (${status}::TEXT IS NULL OR t.status = ${status})
              AND (${filter.unread_only}::BOOLEAN = FALSE OR EXISTS (
                SELECT 1 FROM messages m
                WHERE m.thread_id = t.id
                  AND NOT (m.sender_type = ${readerType} AND m.sender_id = ${user.sub}::UUID)
                  AND m.created_at > COALESCE((
                    SELECT m2.created_at
                    FROM message_read_receipts r
                    JOIN messages m2 ON m2.id = r.last_read_message_id
                    WHERE r.thread_id = t.id
                      AND r.reader_type = ${readerType}
                      AND r.reader_id = ${user.sub}::UUID
                  ), 'epoch'::TIMESTAMPTZ)
              ))
          `;
          total = Number(countRow?.count ?? 0);
        }
      }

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
        SELECT id, organisation_id FROM patients WHERE id = ${patientId}::UUID LIMIT 1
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
          SELECT id FROM care_team_members
          WHERE patient_id = ${patientId}::UUID
            AND clinician_id = ${user.sub}::UUID
            AND unassigned_at IS NULL
          LIMIT 1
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

      // Crisis screen on the PLAINTEXT before encryption (patient-authored only)
      const crisis =
        senderType === 'patient'
          ? detectCrisisLanguage(input.body)
          : { detected: false, categories: [] };

      const bodyEncrypted = await encryptField(orgId, input.body);
      const structuredJson = input.structured_data ? JSON.stringify(input.structured_data) : null;

      const result = await sql.begin(async (trx) => {
        // postgres.js's TransactionSql type is Omit<Sql, ...>, which drops the
        // tagged-template call signatures — runtime shape is identical.
        const tx = trx as unknown as typeof sql;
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
            ${bodyEncrypted}, ${structuredJson}::JSONB, ${input.client_message_id ?? null},
            ${crisis.detected}
          )
          RETURNING id, thread_id, sender_type, sender_id, message_type, body_encrypted,
                    structured_data, client_message_id, supersedes_message_id,
                    crisis_language_detected, created_at
        `;
        if (!message) throw new Error('Failed to create first message');

        const alertId = crisis.detected
          ? await insertCrisisAlert(tx, patientId, orgId, message.id, crisis.categories)
          : null;

        return { thread, message, alertId };
      });

      await publishAfterCommit(
        fastify.log, result.thread, result.message, senderType, result.alertId,
      );
      await request.auditMutation('create', patientId, 'message_threads', result.thread.id);

      const { body_encrypted: _ct, ...messageRest } = result.message;
      return reply.status(201).send({
        success: true,
        data: {
          thread: presentThread(result.thread),
          message: { ...messageRest, body: input.body },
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
          SELECT id, thread_id, sender_type, sender_id, message_type, body_encrypted,
                 structured_data, client_message_id, supersedes_message_id,
                 crisis_language_detected, created_at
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
        const [existing] = await sql<MessageRow[]>`
          SELECT id, thread_id, sender_type, sender_id, message_type, body_encrypted,
                 structured_data, client_message_id, supersedes_message_id,
                 crisis_language_detected, created_at
          FROM messages
          WHERE thread_id = ${threadId}::UUID
            AND sender_id = ${user.sub}::UUID
            AND client_message_id = ${input.client_message_id}::UUID
          LIMIT 1
        `;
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

      // Crisis screen on the PLAINTEXT before encryption (patient-authored only)
      const crisis =
        senderType === 'patient'
          ? detectCrisisLanguage(input.body)
          : { detected: false, categories: [] };

      const bodyEncrypted = await encryptField(thread.organisation_id, input.body);
      const structuredJson = input.structured_data ? JSON.stringify(input.structured_data) : null;

      const result = await sql.begin(async (trx) => {
        // See note above: TransactionSql's typing drops the call signatures.
        const tx = trx as unknown as typeof sql;
        const [message] = await tx<MessageRow[]>`
          INSERT INTO messages (
            thread_id, sender_type, sender_id, message_type,
            body_encrypted, structured_data, client_message_id, crisis_language_detected
          ) VALUES (
            ${threadId}::UUID, ${senderType}, ${user.sub}::UUID, ${messageType},
            ${bodyEncrypted}, ${structuredJson}::JSONB, ${input.client_message_id ?? null},
            ${crisis.detected}
          )
          ON CONFLICT (thread_id, sender_id, client_message_id)
            WHERE client_message_id IS NOT NULL
            DO NOTHING
          RETURNING id, thread_id, sender_type, sender_id, message_type, body_encrypted,
                    structured_data, client_message_id, supersedes_message_id,
                    crisis_language_detected, created_at
        `;
        if (!message) return { replay: true as const };

        await tx`
          UPDATE message_threads
          SET last_message_at = ${message.created_at}
          WHERE id = ${threadId}::UUID
        `;

        const alertId = crisis.detected
          ? await insertCrisisAlert(
              tx, thread.patient_id, thread.organisation_id, message.id, crisis.categories,
            )
          : null;

        return { replay: false as const, message, alertId };
      });

      // Lost a concurrent idempotency race — return the winner's row.
      if (result.replay) {
        const [existing] = await sql<MessageRow[]>`
          SELECT id, thread_id, sender_type, sender_id, message_type, body_encrypted,
                 structured_data, client_message_id, supersedes_message_id,
                 crisis_language_detected, created_at
          FROM messages
          WHERE thread_id = ${threadId}::UUID
            AND sender_id = ${user.sub}::UUID
            AND client_message_id = ${input.client_message_id ?? null}::UUID
          LIMIT 1
        `;
        if (!existing) throw new Error('Idempotent insert returned no row and no existing row');
        return reply.send({
          success: true,
          data: {
            message: await presentMessage(thread.organisation_id, existing),
            idempotent_replay: true,
          },
        });
      }

      await publishAfterCommit(fastify.log, thread, result.message, senderType, result.alertId);
      await request.auditMutation('create', thread.patient_id, 'messages', result.message.id);

      const { body_encrypted: _ct, ...messageRest } = result.message;
      return reply.status(201).send({
        success: true,
        data: {
          message: { ...messageRest, body: input.body },
          // Guardrail: 988/741741 resources surface immediately on detection.
          ...(crisis.detected ? { crisis_resources: crisisResourcesPayload() } : {}),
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
          SET last_read_message_id = EXCLUDED.last_read_message_id,
              read_at = NOW()
        RETURNING thread_id, reader_type, reader_id, last_read_message_id, read_at
      `;

      await request.auditMutation('update', thread.patient_id, 'message_read_receipts', threadId);

      return reply.send({ success: true, data: receipt });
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

      const thread = await fetchThreadScoped(user, threadId);
      if (!thread) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Thread not found' },
        });
      }

      const [updated] = await sql<ThreadRow[]>`
        UPDATE message_threads
        SET status = ${input.status}, updated_at = NOW()
        WHERE id = ${threadId}::UUID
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

      await request.auditMutation('update', thread.patient_id, 'message_threads', threadId);

      return reply.send({ success: true, data: presentThread(updated) });
    },
  );
}
