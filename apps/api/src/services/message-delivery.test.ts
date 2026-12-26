// =============================================================================
// COPE API — message-delivery service tests
// Pure-unit: '@cope/db', field-encryption, and the WebSocket publishers are
// mocked (stateful pattern-dispatching sql fake, mirroring messages.test.ts).
// The crisis-language screen runs for real — it is deterministic.
//
// Pinned pipeline guarantees:
//   * idempotent replay: ON CONFLICT DO NOTHING → the winner's row is
//     surfaced and NOTHING else runs (no last_message_at bump, no publishes)
//   * crisis path: the clinical_alert INSERT is atomic with the message
//     INSERT (inside BEGIN/COMMIT), PHI-free, and publishes an alert event
//   * non-crisis path: no alert insert, no alert publish
//   * WS publishes are fire-and-forget: a failed publish never fails delivery
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';

// ---------------------------------------------------------------------------
// Pattern-dispatching @cope/db mock (BEGIN/COMMIT sentinels for atomicity)
// ---------------------------------------------------------------------------

interface SqlCall {
  text: string;
  values: unknown[];
}

const db = vi.hoisted(() => {
  const handlers: { match: RegExp; result: (values: unknown[]) => unknown[] }[] = [];
  const calls: SqlCall[] = [];

  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> => {
    // sql.unsafe(...) fragments (the shared column list) are inlined into the
    // text, exactly as postgres.js renders them; other values are '$?' binds.
    let text = '';
    const binds: unknown[] = [];
    strings.forEach((part, i) => {
      text += part;
      if (i >= values.length) return;
      const v = values[i];
      if (v !== null && typeof v === 'object' && '__unsafe' in v) {
        text += (v as { __unsafe: string }).__unsafe;
      } else {
        text += '$?';
        binds.push(v);
      }
    });
    text = text.replace(/\s+/g, ' ').trim();
    calls.push({ text, values: binds });
    for (const h of handlers) {
      if (h.match.test(text)) return Promise.resolve(h.result(binds));
    }
    return Promise.resolve([]);
  };
  (sqlFake as unknown as { unsafe: unknown }).unsafe = (raw: string) => ({ __unsafe: raw });
  (sqlFake as unknown as { json: unknown }).json = (v: unknown) => v;
  (sqlFake as unknown as { begin: unknown }).begin = async (
    cb: (tx: typeof sqlFake) => Promise<unknown>,
  ) => {
    calls.push({ text: 'BEGIN', values: [] });
    const result = await cb(sqlFake);
    calls.push({ text: 'COMMIT', values: [] });
    return result;
  };

  return { handlers, calls, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));

// Reversible fake encryption so pipeline logic (not crypto) is under test.
vi.mock('./field-encryption.js', () => ({
  encryptField: vi.fn(async (orgId: string, plaintext: string) => `enc:${orgId}:${plaintext}`),
  decryptField: vi.fn(async (_orgId: string, envelope: string) =>
    envelope.split(':').slice(2).join(':'),
  ),
}));

const ws = vi.hoisted(() => ({
  publishAlert: vi.fn(() => Promise.resolve()),
  publishMessageCreated: vi.fn(() => Promise.resolve()),
}));
vi.mock('../plugins/websocket.js', () => ws);

const push = vi.hoisted(() => ({ dispatchPushToPatient: vi.fn(() => Promise.resolve({})) }));
vi.mock('./push-delivery.js', () => push);

import { deliverPatientMessage, findReplayedMessage } from './message-delivery.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const THREAD_ID = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const CLIENT_MSG_ID = '55555555-5555-4555-8555-555555555555';
const ALERT_ID = '66666666-6666-4666-8666-666666666666';

const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;

/** RETURNING row for the idempotent INSERT, built from its bind values. */
function insertedRow(values: unknown[]) {
  return {
    id: (values[0] as string | null) ?? MESSAGE_ID,
    thread_id: values[1],
    sender_type: values[2],
    sender_id: values[3],
    message_type: values[4],
    body_encrypted: values[5],
    structured_data: null,
    client_message_id: values[7],
    supersedes_message_id: null,
    crisis_language_detected: values[8],
    created_at: '2026-07-03T12:00:00Z',
  };
}

function baseOpts() {
  return {
    threadId: THREAD_ID,
    orgId: ORG_ID,
    patientId: PATIENT_ID,
    senderId: PATIENT_ID,
    senderType: 'patient' as const,
    body: 'checking in about my new dose',
    messageType: 'text',
    clientMessageId: CLIENT_MSG_ID,
    log,
  };
}

beforeEach(() => {
  db.handlers.length = 0;
  db.calls.length = 0;
  ws.publishAlert.mockClear();
  ws.publishMessageCreated.mockClear();
  (log.warn as ReturnType<typeof vi.fn>).mockClear();
});

// ---------------------------------------------------------------------------
// deliverPatientMessage
// ---------------------------------------------------------------------------

describe('deliverPatientMessage', () => {
  it('delivers a non-crisis message: no alert insert, message event published', async () => {
    db.handlers.push({
      match: /INSERT INTO messages/,
      result: (values) => [insertedRow(values)],
    });

    const result = await deliverPatientMessage(baseOpts());

    expect(result.replayed).toBe(false);
    expect(result.crisis.detected).toBe(false);
    expect(result.message?.id).toBe(MESSAGE_ID);
    expect(result.message?.body_encrypted).toBe(`enc:${ORG_ID}:checking in about my new dose`);

    // last_message_at bumped from the inserted row's timestamp
    const bump = db.calls.find((c) => c.text.includes('UPDATE message_threads'))!;
    expect(bump.values[0]).toBe('2026-07-03T12:00:00Z');

    expect(db.calls.some((c) => c.text.includes('INSERT INTO clinical_alerts'))).toBe(false);
    expect(ws.publishAlert).not.toHaveBeenCalled();
    expect(ws.publishMessageCreated).toHaveBeenCalledTimes(1);
    expect(ws.publishMessageCreated).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ threadId: THREAD_ID, messageId: MESSAGE_ID, senderType: 'patient' }),
    );
  });

  it('inserts the crisis alert atomically with the message and publishes it (PHI-free)', async () => {
    db.handlers.push(
      { match: /INSERT INTO messages/, result: (values) => [insertedRow(values)] },
      { match: /INSERT INTO clinical_alerts/, result: () => [{ id: ALERT_ID }] },
    );

    const result = await deliverPatientMessage({
      ...baseOpts(),
      body: 'I have been thinking about ending my life',
    });

    // Detection routes, never blocks: the message is still delivered.
    expect(result.replayed).toBe(false);
    expect(result.crisis.detected).toBe(true);
    expect(result.crisis.categories).toContain('active_si');

    // Message INSERT, last_message_at bump, and alert INSERT share ONE
    // transaction — a crisis-flagged message never persists without its alert.
    const seq = db.calls.map((c) => c.text);
    const begin = seq.indexOf('BEGIN');
    const commit = seq.indexOf('COMMIT');
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(commit).toBeGreaterThan(begin);
    for (const fragment of [
      'INSERT INTO messages', 'UPDATE message_threads', 'INSERT INTO clinical_alerts',
    ]) {
      const idx = seq.findIndex((t) => t.includes(fragment));
      expect(idx, `${fragment} inside the transaction`).toBeGreaterThan(begin);
      expect(idx, `${fragment} inside the transaction`).toBeLessThan(commit);
    }

    // Alert row: MSG-CRISIS rule key and NO message content in any bind.
    const alertCall = db.calls.find((c) => c.text.includes('INSERT INTO clinical_alerts'))!;
    expect(alertCall.values).toContain('MSG-CRISIS');
    for (const value of alertCall.values) {
      if (typeof value === 'string') expect(value).not.toContain('ending my life');
    }

    expect(ws.publishAlert).toHaveBeenCalledTimes(1);
    expect(ws.publishAlert).toHaveBeenCalledWith(
      PATIENT_ID, ORG_ID,
      expect.objectContaining({ alertId: ALERT_ID, severity: 'critical', ruleKey: 'MSG-CRISIS' }),
    );
    expect(ws.publishMessageCreated).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a stalled push provider, and logs a failed push', async () => {
    db.handlers.push({ match: /INSERT INTO messages/, result: (values) => [insertedRow(values)] });
    push.dispatchPushToPatient.mockReturnValueOnce(new Promise(() => {})); // never settles
    const result = await deliverPatientMessage({ ...baseOpts(), senderType: 'clinician' });
    expect(result.replayed).toBe(false);

    push.dispatchPushToPatient.mockRejectedValueOnce(new Error('provider down'));
    await deliverPatientMessage({ ...baseOpts(), senderType: 'clinician' });
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled());
  });

  it('never screens clinician-authored bodies for crisis language', async () => {
    db.handlers.push({ match: /INSERT INTO messages/, result: (values) => [insertedRow(values)] });

    const result = await deliverPatientMessage({
      ...baseOpts(),
      senderType: 'clinician',
      body: 'If you ever feel like you might hurt yourself, call me immediately.',
    });

    expect(result.crisis.detected).toBe(false);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO clinical_alerts'))).toBe(false);
    expect(ws.publishAlert).not.toHaveBeenCalled();
  });

  it('treats an ON CONFLICT no-op as an idempotent replay: winner surfaced, nothing else runs', async () => {
    const existing = {
      ...insertedRow([null, THREAD_ID, 'patient', PATIENT_ID, 'text',
        `enc:${ORG_ID}:already delivered`, null, CLIENT_MSG_ID, false]),
    };
    db.handlers.push(
      { match: /INSERT INTO messages/, result: () => [] }, // conflict → no row
      { match: /AND client_message_id = \$\?::UUID LIMIT 1/, result: () => [existing] },
    );

    const result = await deliverPatientMessage(baseOpts());

    expect(result.replayed).toBe(true);
    expect(result.message?.id).toBe(MESSAGE_ID);
    // The loser must not bump last_message_at, insert alerts, or publish.
    expect(db.calls.some((c) => c.text.includes('UPDATE message_threads'))).toBe(false);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO clinical_alerts'))).toBe(false);
    expect(ws.publishAlert).not.toHaveBeenCalled();
    expect(ws.publishMessageCreated).not.toHaveBeenCalled();
  });

  it('skips the replay lookup entirely when there is no client_message_id', async () => {
    db.handlers.push({ match: /INSERT INTO messages/, result: () => [] });

    const result = await deliverPatientMessage({ ...baseOpts(), clientMessageId: null });

    expect(result.replayed).toBe(true);
    expect(result.message).toBeNull();
    expect(db.calls.some((c) => c.text.includes('LIMIT 1'))).toBe(false);
  });

  it('preserves a sync client UUID as the row primary key (preserveMessageId)', async () => {
    db.handlers.push({ match: /INSERT INTO messages/, result: (values) => [insertedRow(values)] });

    const result = await deliverPatientMessage({
      ...baseOpts(),
      preserveMessageId: CLIENT_MSG_ID,
    });

    const insert = db.calls.find((c) => c.text.includes('INSERT INTO messages'))!;
    expect(insert.text).toContain('COALESCE($?::UUID, gen_random_uuid())');
    expect(insert.values[0]).toBe(CLIENT_MSG_ID);
    expect(result.message?.id).toBe(CLIENT_MSG_ID);
  });

  it('treats WS publishes as fire-and-forget: failures are logged, delivery still succeeds', async () => {
    db.handlers.push(
      { match: /INSERT INTO messages/, result: (values) => [insertedRow(values)] },
      { match: /INSERT INTO clinical_alerts/, result: () => [{ id: ALERT_ID }] },
    );
    ws.publishAlert.mockRejectedValueOnce(new Error('redis down'));
    ws.publishMessageCreated.mockRejectedValueOnce(new Error('redis down'));

    const result = await deliverPatientMessage({ ...baseOpts(), body: 'I want to hurt myself' });

    expect(result.replayed).toBe(false);
    expect(result.crisis.detected).toBe(true);
    // A failed alert publish never suppresses the message event.
    expect(ws.publishMessageCreated).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// findReplayedMessage
// ---------------------------------------------------------------------------

describe('findReplayedMessage', () => {
  it('scopes the lookup to thread + sender + client_message_id', async () => {
    db.handlers.push({
      match: /AND client_message_id = \$\?::UUID LIMIT 1/,
      result: () => [],
    });

    const found = await findReplayedMessage(THREAD_ID, PATIENT_ID, CLIENT_MSG_ID);

    expect(found).toBeNull();
    const lookup = db.calls.find((c) => c.text.includes('client_message_id = $?::UUID'))!;
    expect(lookup.text).toContain('WHERE thread_id = $?::UUID AND sender_id = $?::UUID');
    expect(lookup.values).toEqual([THREAD_ID, PATIENT_ID, CLIENT_MSG_ID]);
  });
});
