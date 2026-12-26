// =============================================================================
// COPE API — Structured between-visit prompts (plan Wave 4.5)
//
// Uses the existing message endpoints and types:
//   clinician  message_type 'checkin_prompt',   structured_data { template_key }
//   patient    message_type 'checkin_response', structured_data
//              { prompt_message_id, quick_reply_id }
//
// messages.structured_data is a PLAINTEXT column, and which question was asked
// or which chip was tapped is clinical information. So the payload is stored as
// a field-encrypted envelope ({ v, enc }) and opened only when presented.
//
// The chosen chip's label is also written into the (encrypted) body, so the
// crisis screen, push/sync clients and older UIs all see the whole reply.
// =============================================================================

import { z } from 'zod';
import { UuidSchema } from '@cope/shared';
import { sql } from '@cope/db';
import { encryptField, decryptField } from '../../services/field-encryption.js';
import { selectMessageColumns, type MessageRow } from '../../services/message-delivery.js';

export interface QuickReply {
  id: string;
  label: string;
}

/** ⚠ CLINICAL ADVISORY: provisional copy, needs clinical sign-off before pilot. */
export const PROMPT_TEMPLATES: ReadonlyArray<{
  key: string;
  suggested_body: string;
  quick_replies: readonly QuickReply[];
}> = [
  {
    key: 'medication_check',
    suggested_body: 'How is the new dose feeling this week?',
    quick_replies: [
      { id: 'better', label: 'Feeling better' },
      { id: 'same', label: 'About the same' },
      { id: 'harder', label: 'Feeling harder' },
      { id: 'side_effects', label: 'Noticing side effects' },
      { id: 'not_taking', label: 'Not taking it right now' },
    ],
  },
  {
    key: 'sleep_check',
    suggested_body: 'How has your sleep been since we last spoke?',
    quick_replies: [
      { id: 'better', label: 'Better' },
      { id: 'same', label: 'About the same' },
      { id: 'worse', label: 'Worse' },
      { id: 'varies', label: 'It varies a lot' },
    ],
  },
  {
    key: 'strategy_check',
    suggested_body: 'How is the strategy we talked about working for you?',
    quick_replies: [
      { id: 'helping', label: 'It is helping' },
      { id: 'mixed', label: 'Mixed so far' },
      { id: 'not_helping', label: 'Not helping' },
      { id: 'not_tried', label: 'Have not tried it yet' },
    ],
  },
  {
    key: 'week_check',
    suggested_body: 'How has this week been going?',
    quick_replies: [
      { id: 'good', label: 'Pretty good' },
      { id: 'okay', label: 'Okay' },
      { id: 'hard', label: 'Hard' },
      { id: 'talk', label: 'I would like to talk about it' },
    ],
  },
];

const PromptInputSchema = z.object({ template_key: z.string().min(1).max(64) }).strict();
const ReplyInputSchema = z
  .object({ prompt_message_id: UuidSchema, quick_reply_id: z.string().min(1).max(64) })
  .strict();

const StoredPromptSchema = z.object({
  template_key: z.string(),
  quick_replies: z.array(z.object({ id: z.string(), label: z.string() })),
});
const EnvelopeSchema = z.object({ v: z.literal(1), enc: z.string() });

type Structured = Record<string, unknown>;

export type StructuredResult =
  | { ok: true; body: string; stored: Structured | null; presented: Structured | null }
  | { ok: false; status: 403 | 404 | 422; code: string; message: string };

const isStructuredType = (type: string) => type === 'checkin_prompt' || type === 'checkin_response';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Opens an encrypted payload. Anything not written by this module is returned as is. */
export async function openStructuredData(
  orgId: string,
  row: Pick<MessageRow, 'message_type' | 'structured_data'>,
): Promise<Structured | null> {
  if (!isStructuredType(row.message_type)) return row.structured_data;
  // Rows written while the insert bound a JSON string as ::JSONB were stored
  // double-encoded, so the column can come back as a string holding the envelope.
  const raw: unknown = row.structured_data;
  const envelope = EnvelopeSchema.safeParse(typeof raw === 'string' ? parseJson(raw) : raw);
  if (!envelope.success) return row.structured_data;
  return JSON.parse(await decryptField(orgId, envelope.data.enc)) as Structured;
}

/**
 * Validates and seals structured_data for one outgoing message. Messages that
 * are not structured check-ins pass through unchanged. `threadId` is null when
 * the message opens a new thread. Malformed payloads throw ZodError (422).
 */
export async function prepareStructuredMessage(opts: {
  orgId: string;
  threadId: string | null;
  senderType: 'patient' | 'clinician';
  /** As sent by the client, BEFORE clamping, so a wrong role is refused, not relabelled. */
  requestedType: string;
  body: string;
  structuredData: Structured | null;
}): Promise<StructuredResult> {
  const { orgId, threadId, senderType, requestedType, body, structuredData } = opts;
  if (!structuredData || !isStructuredType(requestedType)) {
    return { ok: true, body, stored: structuredData, presented: structuredData };
  }

  if (requestedType === 'checkin_prompt') {
    if (senderType !== 'clinician') {
      return {
        ok: false, status: 403, code: 'FORBIDDEN',
        message: 'Only the care team can send check-in prompts',
      };
    }
    const input = PromptInputSchema.parse(structuredData);
    const template = PROMPT_TEMPLATES.find((t) => t.key === input.template_key);
    if (!template) {
      return {
        ok: false, status: 422, code: 'UNKNOWN_PROMPT_TEMPLATE', message: 'Unknown prompt template',
      };
    }
    // Snapshot the chips so later copy changes never alter a prompt already sent.
    return seal(orgId, body, {
      template_key: template.key,
      quick_replies: template.quick_replies,
    });
  }

  if (senderType !== 'patient') {
    return {
      ok: false, status: 403, code: 'FORBIDDEN',
      message: 'Only the patient can answer a check-in prompt',
    };
  }
  const input = ReplyInputSchema.parse(structuredData);
  const [prompt] = threadId
    ? await sql<MessageRow[]>`
        SELECT ${selectMessageColumns()}
        FROM messages
        WHERE id = ${input.prompt_message_id}::UUID
          AND thread_id = ${threadId}::UUID
          AND sender_type = 'clinician'
          AND message_type = 'checkin_prompt'
        LIMIT 1
      `
    : [];
  const sent = prompt
    ? StoredPromptSchema.safeParse(await openStructuredData(orgId, prompt))
    : null;
  if (!sent?.success) {
    return {
      ok: false, status: 404, code: 'PROMPT_NOT_FOUND', message: 'Prompt not found in this thread',
    };
  }
  const choice = sent.data.quick_replies.find((q) => q.id === input.quick_reply_id);
  if (!choice) {
    return {
      ok: false, status: 422, code: 'INVALID_QUICK_REPLY',
      message: 'That reply is not one of the options for this prompt',
    };
  }
  const fullBody = body.trim() === choice.label ? choice.label : `${choice.label}\n\n${body}`;
  return seal(orgId, fullBody, {
    prompt_message_id: input.prompt_message_id,
    quick_reply_id: choice.id,
    quick_reply_label: choice.label,
  });
}

/**
 * Offline counterpart for /sync/push, which cannot reject single rows: when the
 * prompt link is missing or invalid, the patient's text is delivered without it.
 */
export async function prepareOfflineReply(opts: {
  orgId: string;
  threadId: string;
  body: string;
  /** Untrusted. Offline databases may hold JSON columns as strings. */
  structuredData: unknown;
}): Promise<{ body: string; stored: Structured | null }> {
  const { structuredData, ...message } = opts;
  const raw = typeof structuredData === 'string' ? parseJson(structuredData) : structuredData;
  // Not strict, unlike REST: a synced row may also carry the label we sent it.
  const link = ReplyInputSchema.strip().safeParse(raw);
  if (!link.success) return { body: opts.body, stored: null };
  const result = await prepareStructuredMessage({
    ...message,
    senderType: 'patient',
    requestedType: 'checkin_response',
    structuredData: link.data,
  });
  return result.ok ? result : { body: opts.body, stored: null };
}

async function seal(orgId: string, body: string, payload: Structured): Promise<StructuredResult> {
  return {
    ok: true,
    body,
    stored: { v: 1, enc: await encryptField(orgId, JSON.stringify(payload)) },
    presented: payload,
  };
}
