// =============================================================================
// COPE API — Patient-message delivery service (Phase 2)
//
// Single implementation of the secure-message write pipeline, shared by the
// REST route (POST /messages/:threadId/messages) and the offline sync push
// (POST /sync/push, messaging block):
//
//   crisis screen on the PLAINTEXT (patient-authored only, BEFORE encryption)
//     → encrypt body with the org DEK
//     → idempotent INSERT (targetless ON CONFLICT DO NOTHING: a replay can
//       conflict on the client_message_id idempotency index OR — sync only,
//       where the client's UUID is preserved as the primary key — on the PK)
//     → thread last_message_at bump
//     → on crisis: PHI-free critical clinical_alert (rule MSG-CRISIS)
//   all inside ONE transaction (a crisis-flagged message must never persist
//   without its alert), then WebSocket publishes fire-and-forget OUTSIDE the
//   transaction — a failed publish never rolls back a delivered message.
//
// Thread lookup/validation stays with the CALLERS — each has its own scoping
// and failure semantics (REST 404s/409s, sync silently drops). This service
// trusts the validated thread identifiers it is handed. Body length policy is
// also the caller's: REST rejects oversize bodies via Zod before calling;
// sync truncates (offline pushes cannot be rejected per-row).
// =============================================================================

import type { FastifyBaseLogger } from 'fastify';
import { sql } from '@cope/db';
import { detectCrisisLanguage, type CrisisDetection } from './crisis-language.js';
import { encryptField } from './field-encryption.js';
import { publishAlert, publishMessageCreated } from '../plugins/websocket.js';
import { buildSecureMessagePushPayload } from './pushPayloadPolicy.js';
import { dispatchPushToPatient } from './push-delivery.js';

// PHI-free by design: alert title/body must never include message content.
// Single source of truth — both the REST and sync paths route through here.
export const CRISIS_ALERT_RULE_KEY = 'MSG-CRISIS';
export const CRISIS_ALERT_TITLE = 'Crisis language detected in a secure message';
export const CRISIS_ALERT_BODY =
  'The crisis-language screen flagged a patient message. Open the message thread and ' +
  'follow the crisis response protocol.';

export interface MessageRow {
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
  acknowledged_at?: string | null;
  acknowledged_by?: string | null;
  created_at: string;
}

// The full messages column list, used identically in SELECTs and RETURNING
// clauses. Column names only — safe for sql.unsafe (no client input).
const MESSAGE_COLUMNS =
  'id, thread_id, sender_type, sender_id, message_type, body_encrypted, ' +
  'structured_data, client_message_id, supersedes_message_id, ' +
  'crisis_language_detected, acknowledged_at, acknowledged_by, created_at';

/** Composable fragment carrying the canonical 11-column message list. */
export function selectMessageColumns() {
  return sql.unsafe(MESSAGE_COLUMNS);
}

/**
 * Looks up the original message for an idempotent client_message_id replay.
 * Used by the REST pre-insert fast path and by the post-ON-CONFLICT race
 * recovery inside deliverPatientMessage.
 */
export async function findReplayedMessage(
  threadId: string,
  senderId: string,
  clientMessageId: string | null,
): Promise<MessageRow | null> {
  const [existing] = await sql<MessageRow[]>`
    SELECT ${selectMessageColumns()}
    FROM messages
    WHERE thread_id = ${threadId}::UUID
      AND sender_id = ${senderId}::UUID
      AND client_message_id = ${clientMessageId}::UUID
    LIMIT 1
  `;
  return existing ?? null;
}

/**
 * Crisis routing (Phase 2.4) inside the write transaction: inserts a PHI-free
 * critical clinical_alert for a crisis-flagged message. Returns the alert id
 * for the post-commit WebSocket publish.
 */
export async function insertCrisisAlert(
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
      ${JSON.stringify({ categories })}::TEXT::JSONB
    )
    RETURNING id
  `;
  return alert?.id ?? null;
}

export interface MessageDeliveryEvent {
  threadId: string;
  orgId: string;
  patientId: string;
  senderType: string;
  messageId: string;
  createdAt: string;
  alertId: string | null;
}

/**
 * Publishes crisis-alert + message-created events after commit. Each publish
 * is individually fire-and-forget: a failed alert publish never suppresses
 * the message event, and neither ever blocks delivery.
 */
export async function publishMessageDelivered(
  log: FastifyBaseLogger,
  event: MessageDeliveryEvent,
): Promise<void> {
  if (event.alertId) {
    try {
      await publishAlert(event.patientId, event.orgId, {
        alertId: event.alertId,
        severity: 'critical',
        title: CRISIS_ALERT_TITLE,
        ruleKey: CRISIS_ALERT_RULE_KEY,
        patientId: event.patientId,
      });
    } catch (err) {
      log.warn(
        { err },
        '[message-delivery] crisis-alert WS publish failed (message already delivered)',
      );
    }
  }
  try {
    // STRICTLY identifiers + timestamps — no body/subject/PHI (guardrail 7).
    await publishMessageCreated(event.orgId, {
      threadId: event.threadId,
      messageId: event.messageId,
      patientId: event.patientId,
      senderType: event.senderType,
      createdAt: String(event.createdAt),
    });
  } catch (err) {
    log.warn(
      { err },
      '[message-delivery] message WS publish failed (message already delivered)',
    );
  }
  if (event.senderType === 'clinician') {
    // Not awaited: a slow push provider must not delay the clinician's response.
    void dispatchPushToPatient(event.patientId, buildSecureMessagePushPayload()).catch(
      (err: unknown) => {
        log.warn(
          { err },
          '[message-delivery] patient push dispatch failed (message already delivered)',
        );
      },
    );
  }
}

export interface DeliverPatientMessageOptions {
  /** Thread identifiers, already validated against the caller's scope. */
  threadId: string;
  orgId: string;
  patientId: string;
  senderId: string;
  /** Crisis screening runs for patient-authored bodies only. */
  senderType: 'patient' | 'clinician';
  /** Plaintext body — length policy enforced by the caller (see header). */
  body: string;
  /** Already clamped by the caller (clampMessageType / sync allowlist). */
  messageType: string;
  clientMessageId: string | null;
  structuredData?: Record<string, unknown> | null;
  /**
   * Sync only: preserves the client's UUID as the row primary key (mirrors
   * the daily_entries convention). REST omits it — server-generated id.
   */
  preserveMessageId?: string | null;
  log: FastifyBaseLogger;
}

export type DeliverPatientMessageResult =
  | { replayed: false; message: MessageRow; crisis: CrisisDetection }
  /** message is the replay winner's row, or null when it cannot be located. */
  | { replayed: true; message: MessageRow | null; crisis: CrisisDetection };

/**
 * Runs the full secure-message delivery pipeline (see file header).
 * Guardrail: crisis detection is a routing signal, never a delivery gate.
 */
export async function deliverPatientMessage(
  opts: DeliverPatientMessageOptions,
): Promise<DeliverPatientMessageResult> {
  const { threadId, orgId, patientId, senderId, senderType, body, messageType, clientMessageId } =
    opts;

  // Crisis screen on the PLAINTEXT before encryption (patient-authored only).
  const crisis: CrisisDetection =
    senderType === 'patient' ? detectCrisisLanguage(body) : { detected: false, categories: [] };

  const bodyEncrypted = await encryptField(orgId, body);
  const structuredJson = opts.structuredData ? JSON.stringify(opts.structuredData) : null;
  const preserveMessageId = opts.preserveMessageId ?? null;

  const result = await sql.begin(async (trx) => {
    // postgres.js's TransactionSql type is Omit<Sql, ...>, which drops the
    // tagged-template call signatures — runtime shape is identical.
    const tx = trx as unknown as typeof sql;

    const [message] = await tx<MessageRow[]>`
      INSERT INTO messages (
        id, thread_id, sender_type, sender_id, message_type,
        body_encrypted, structured_data, client_message_id, crisis_language_detected
      ) VALUES (
        COALESCE(${preserveMessageId}::UUID, gen_random_uuid()),
        ${threadId}::UUID, ${senderType}, ${senderId}::UUID, ${messageType},
        ${bodyEncrypted}, ${structuredJson}::TEXT::JSONB, ${clientMessageId},
        ${crisis.detected}
      )
      ON CONFLICT DO NOTHING
      RETURNING ${selectMessageColumns()}
    `;
    if (!message) return { replayed: true as const };

    await tx`
      UPDATE message_threads
      SET last_message_at = ${message.created_at}
      WHERE id = ${threadId}::UUID
    `;

    const alertId = crisis.detected
      ? await insertCrisisAlert(tx, patientId, orgId, message.id, crisis.categories)
      : null;

    return { replayed: false as const, message, alertId };
  });

  // Lost a concurrent idempotency race — surface the winner's row (REST
  // returns it to the client; sync ignores it). With no client_message_id
  // there is nothing to look up.
  if (result.replayed) {
    const existing = clientMessageId
      ? await findReplayedMessage(threadId, senderId, clientMessageId)
      : null;
    return { replayed: true, message: existing, crisis };
  }

  await publishMessageDelivered(opts.log, {
    threadId,
    orgId,
    patientId,
    senderType,
    messageId: result.message.id,
    createdAt: String(result.message.created_at),
    alertId: result.alertId,
  });

  return { replayed: false, message: result.message, crisis };
}
