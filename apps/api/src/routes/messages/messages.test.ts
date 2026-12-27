// =============================================================================
// COPE API — Secure messaging route tests
// Pure-unit: '@cope/db', the field-encryption service, and the WebSocket
// publishers are mocked — these tests need NO live Postgres or Redis.
//
// Covered guardrails:
//   * patient/clinician visibility scoping (in SQL, not just RLS)
//   * offline idempotent replay via client_message_id (200, never a duplicate)
//   * crisis-language routing: PHI-free critical alert + 988 resources in the
//     response, message still delivered
//   * closed-thread rejection
//   * { success, data|error } response envelope shape
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { JwtPayload } from '../../plugins/auth.js';

// ---------------------------------------------------------------------------
// Pattern-dispatching @cope/db mock
// ---------------------------------------------------------------------------

interface SqlCall {
  text: string;
  values: unknown[];
}

const db = vi.hoisted(() => {
  const handlers: { match: RegExp; result: (values: unknown[]) => unknown[] }[] = [];
  const calls: SqlCall[] = [];

  interface SqlFragment {
    __sqlFragment: true;
    text: string;
    values: unknown[];
    then: (resolve: (rows: unknown[]) => unknown, reject: (err: unknown) => unknown) => unknown;
  }
  const isFragment = (v: unknown): v is SqlFragment =>
    v !== null && typeof v === 'object' && '__sqlFragment' in v;

  // Mirrors postgres.js laziness: CALLING the tag builds a fragment (text +
  // binds, with nested fragments / sql.unsafe flattened inline); only
  // AWAITING it records the call and dispatches to a handler. A fragment that
  // is merely interpolated into a parent query never shows up in `calls`.
  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]): SqlFragment => {
    let text = '';
    const binds: unknown[] = [];
    strings.forEach((part, i) => {
      text += part;
      if (i >= values.length) return;
      const v = values[i];
      if (isFragment(v)) {
        text += v.text;
        binds.push(...v.values);
      } else {
        text += '$?';
        binds.push(v);
      }
    });
    text = text.replace(/\s+/g, ' ').trim();
    return {
      __sqlFragment: true,
      text,
      values: binds,
      then: (resolve, reject) => {
        calls.push({ text, values: binds });
        for (const h of handlers) {
          if (h.match.test(text)) return Promise.resolve(h.result(binds)).then(resolve, reject);
        }
        return Promise.resolve([]).then(resolve, reject);
      },
    };
  };
  (sqlFake as unknown as { begin: unknown }).begin = (
    cb: (tx: typeof sqlFake) => Promise<unknown>,
  ) => Promise.resolve(cb(sqlFake));
  (sqlFake as unknown as { json: unknown }).json = (v: unknown) => v;
  (sqlFake as unknown as { unsafe: unknown }).unsafe = (raw: string): SqlFragment => ({
    __sqlFragment: true,
    text: raw,
    values: [],
    then: () => {
      throw new Error('sql.unsafe fragments are interpolation-only in this mock');
    },
  });

  return { handlers, calls, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));

// Reversible fake encryption so route logic (not crypto) is under test.
vi.mock('../../services/field-encryption.js', () => ({
  encryptField: vi.fn(
    async (orgId: string, plaintext: string) => `enc:${orgId}:${plaintext}`,
  ),
  decryptField: vi.fn(async (_orgId: string, envelope: string) =>
    envelope.split(':').slice(2).join(':'),
  ),
}));

const ws = vi.hoisted(() => ({
  publishAlert: vi.fn(() => Promise.resolve()),
  publishMessageCreated: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../plugins/websocket.js', () => ws);

import messageRoutes from './index.js';
import { PROMPT_TEMPLATES } from './structured-prompts.js';
import { detectCrisisLanguage } from '../../services/crisis-language.js';
import errorHandlerPlugin from '../../plugins/error-handler.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const PATIENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PATIENT_ID = '99999999-9999-4999-8999-999999999999';
const CLINICIAN_ID = '22222222-2222-4222-8222-222222222222';
const THREAD_ID = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const CLIENT_MSG_ID = '55555555-5555-4555-8555-555555555555';
const ALERT_ID = '66666666-6666-4666-8666-666666666666';

const patientUser: JwtPayload = {
  sub: PATIENT_ID, email: 'p@example.com', role: 'patient', org_id: ORG_ID,
};
const clinicianUser: JwtPayload = {
  sub: CLINICIAN_ID, email: 'c@example.com', role: 'clinician', org_id: ORG_ID,
};

function threadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: THREAD_ID,
    organisation_id: ORG_ID,
    patient_id: PATIENT_ID,
    subject: 'Question about my medication',
    status: 'active',
    created_by_type: 'patient',
    created_by_id: PATIENT_ID,
    response_expectation_hours: 72,
    last_message_at: '2026-07-01T12:00:00Z',
    created_at: '2026-07-01T12:00:00Z',
    updated_at: '2026-07-01T12:00:00Z',
    ...overrides,
  };
}

/** Builds the RETURNING row for the create-thread first-message INSERT. */
function insertedMessageRow(values: unknown[]) {
  return {
    id: MESSAGE_ID,
    thread_id: values[0],
    sender_type: values[1],
    sender_id: values[2],
    message_type: values[3],
    body_encrypted: values[4],
    structured_data: null,
    client_message_id: values[6],
    supersedes_message_id: null,
    crisis_language_detected: values[7],
    created_at: '2026-07-03T12:00:00Z',
  };
}

/**
 * Builds the RETURNING row for the message-delivery service's idempotent
 * INSERT — same columns, but with a leading COALESCE'd id bind
 * (preserveMessageId, null on the REST path).
 */
function deliveredMessageRow(values: unknown[]) {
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

async function makeApp(user: JwtPayload, withErrorHandler = false): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  if (withErrorHandler) await app.register(errorHandlerPlugin);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as { user: JwtPayload }).user = user;
  });
  app.decorateRequest('auditAccess', async function () {});
  app.decorateRequest('auditMutation', async function () {});
  await app.register(messageRoutes, { prefix: '/messages' });
  await app.ready();
  return app;
}

beforeEach(() => {
  db.handlers.length = 0;
  db.calls.length = 0;
  ws.publishAlert.mockClear();
  ws.publishMessageCreated.mockClear();
});

// ---------------------------------------------------------------------------
// Thread listing + visibility scoping
// ---------------------------------------------------------------------------

describe('GET /messages', () => {
  it('patient list is scoped to own threads and carries the response-time contract', async () => {
    db.handlers.push(
      {
        match: /CROSS JOIN LATERAL/,
        result: () => [{ ...threadRow(), message_count: 3, unread_count: 1 }],
      },
      {
        match: /SELECT COUNT\(\*\) AS count FROM message_threads/,
        result: () => [{ count: '1' }],
      },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({ method: 'GET', url: '/messages' });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.items).toHaveLength(1);
    expect(body.data.total).toBe(1);
    expect(body.data.items[0].unread_count).toBe(1);
    expect(body.data.items[0].response_expectation_hours).toBe(72);
    expect(body.data.items[0].response_expectation_copy).toContain('988');

    // Scoping enforced in SQL: patient branch filters on patient_id and never
    // touches care_team_members.
    const listCall = db.calls.find((c) => c.text.includes('CROSS JOIN LATERAL'))!;
    expect(listCall.text).toContain('t.patient_id = $?::UUID');
    expect(listCall.text).not.toContain('care_team_members');
    expect(listCall.values).toContain(PATIENT_ID);
    await app.close();
  });

  it('non-admin clinician list is care-team-scoped (OQ-009)', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychiatrist' }] },
      {
        match: /CROSS JOIN LATERAL/,
        result: () => [{ ...threadRow(), message_count: 3, unread_count: 2 }],
      },
      { match: /SELECT COUNT\(\*\) AS count FROM message_threads/, result: () => [{ count: '1' }] },
    );

    const app = await makeApp(clinicianUser);
    const res = await app.inject({ method: 'GET', url: '/messages' });

    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    const listCall = db.calls.find((c) => c.text.includes('CROSS JOIN LATERAL'))!;
    expect(listCall.text).toContain('witness_care_team_member');
    expect(listCall.text).not.toContain('JOIN care_team_members');
    expect(listCall.text).toContain('(m.created_at, m.id) <= (m2.created_at, m2.id)');
    expect(listCall.text).toContain('t.organisation_id = $?::UUID');
    expect(listCall.text).toContain('p.first_name AS patient_first_name');
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Thread detail scoping
// ---------------------------------------------------------------------------

describe('GET /messages/:threadId', () => {
  it("404s a patient requesting another patient's thread (scoped query, error envelope)", async () => {
    // No handler for the scoped fetch → empty result, as the SQL WHERE
    // patient_id = caller would produce for a foreign thread.
    const app = await makeApp(patientUser);
    const res = await app.inject({ method: 'GET', url: `/messages/${THREAD_ID}` });

    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('NOT_FOUND');
    const fetchCall = db.calls.find((c) => c.text.includes('FROM message_threads WHERE id'))!;
    expect(fetchCall.text).toContain('AND patient_id = $?::UUID');
    await app.close();
  });

  it('404s a clinician who is not on the care team', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychologist' }] },
      // care-team-joined scoped fetch finds nothing
    );
    const app = await makeApp(clinicianUser);
    const res = await app.inject({ method: 'GET', url: `/messages/${THREAD_ID}` });

    expect(res.statusCode).toBe(404);
    expect(res.json().success).toBe(false);
    const fetchCall = db.calls.find((c) => c.text.includes('FROM message_threads t'))!;
    expect(fetchCall.text).toContain('witness_care_team_member');
    expect(fetchCall.values).toContain(ORG_ID);
    await app.close();
  });

  it.each([
    ['active member', 'psychologist', true, 'active', true],
    ['admin outside the team', 'admin', false, 'active', false],
    ['member on a closed thread', 'psychologist', true, 'closed', false],
  ] as const)('reports explicit receipt eligibility for an %s', async (_, role, member, status, expected) => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role }] },
      { match: /FROM message_threads/, result: () => [{ ...threadRow({ status }), can_acknowledge: member }] },
    );
    const app = await makeApp(clinicianUser);
    const res = await app.inject({ method: 'GET', url: `/messages/${THREAD_ID}` });
    await app.close();
    expect(res.statusCode).toBe(200);
    expect(res.json().data.can_acknowledge).toBe(expected);
    const query = db.calls.find((c) => c.text.includes('FROM message_threads'))!;
    expect(query.text).toContain('witness_care_team_member');
  });

  it('decrypts message bodies at the service boundary and never returns ciphertext', async () => {
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      {
        match: /FROM messages WHERE thread_id = \$\?::UUID ORDER BY created_at/,
        result: () => [
          {
            id: MESSAGE_ID, thread_id: THREAD_ID, sender_type: 'patient',
            sender_id: PATIENT_ID, message_type: 'text',
            body_encrypted: `enc:${ORG_ID}:hello care team`, structured_data: null,
            client_message_id: null, supersedes_message_id: null,
            crisis_language_detected: false, created_at: '2026-07-01T12:00:00Z',
          },
        ],
      },
      { match: /FROM message_read_receipts/, result: () => [] },
      { match: /SELECT COUNT\(\*\) AS count FROM messages/, result: () => [{ count: '1' }] },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({ method: 'GET', url: `/messages/${THREAD_ID}` });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.messages[0].body).toBe('hello care team');
    expect(body.data.messages[0].body_encrypted).toBeUndefined();
    expect(body.data.thread.response_expectation_copy).toContain('988');
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Posting messages
// ---------------------------------------------------------------------------

describe('POST /messages/:threadId/messages', () => {
  it('rejects posts to a closed thread with 409', async () => {
    db.handlers.push({
      match: /FROM message_threads WHERE id/,
      result: () => [threadRow({ status: 'closed' })],
    });

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages`,
      payload: { body: 'hello?' },
    });

    expect(res.statusCode).toBe(409);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('THREAD_NOT_ACTIVE');
    expect(db.calls.some((c) => c.text.includes('INSERT INTO messages'))).toBe(false);
    await app.close();
  });

  it('returns the existing message with 200 on client_message_id replay (no duplicate)', async () => {
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      {
        match: /AND client_message_id = \$\?::UUID LIMIT 1/,
        result: () => [
          {
            id: MESSAGE_ID, thread_id: THREAD_ID, sender_type: 'patient',
            sender_id: PATIENT_ID, message_type: 'text',
            body_encrypted: `enc:${ORG_ID}:already delivered`, structured_data: null,
            client_message_id: CLIENT_MSG_ID, supersedes_message_id: null,
            crisis_language_detected: false, created_at: '2026-07-01T12:00:00Z',
          },
        ],
      },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages`,
      payload: { body: 'already delivered', client_message_id: CLIENT_MSG_ID },
    });

    expect(res.statusCode).toBe(200); // not 201
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.idempotent_replay).toBe(true);
    expect(body.data.message.id).toBe(MESSAGE_ID);
    expect(body.data.message.body).toBe('already delivered');
    expect(db.calls.some((c) => c.text.includes('INSERT INTO messages'))).toBe(false);
    expect(ws.publishMessageCreated).not.toHaveBeenCalled();
    await app.close();
  });

  it('routes crisis language: PHI-free critical alert + 988 resources, message still delivered', async () => {
    const crisisText = 'I have been thinking about ending my life';
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [deliveredMessageRow(values)] },
      { match: /INSERT INTO clinical_alerts/, result: () => [{ id: ALERT_ID }] },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages`,
      payload: { body: crisisText },
    });

    // Message is DELIVERED — detection routes, never blocks
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.message.body).toBe(crisisText);
    expect(body.data.message.crisis_language_detected).toBe(true);

    // 988 / 741741 resources surface immediately in the response
    expect(body.data.crisis_resources).toBeDefined();
    expect(JSON.stringify(body.data.crisis_resources)).toContain('988');

    // Alert row: critical safety_flag, MSG-CRISIS, and NO message content
    const alertCall = db.calls.find((c) => c.text.includes('INSERT INTO clinical_alerts'))!;
    expect(alertCall.text).toContain("'safety_flag'");
    expect(alertCall.text).toContain("'critical'");
    expect(alertCall.values).toContain('MSG-CRISIS');
    for (const value of alertCall.values) {
      if (typeof value === 'string') expect(value).not.toContain('ending my life');
    }

    // Real-time fan-out: alert + message event (no body in either payload)
    expect(ws.publishAlert).toHaveBeenCalledTimes(1);
    expect(ws.publishAlert).toHaveBeenCalledWith(
      PATIENT_ID, ORG_ID,
      expect.objectContaining({ severity: 'critical', ruleKey: 'MSG-CRISIS' }),
    );
    expect(ws.publishMessageCreated).toHaveBeenCalledTimes(1);
    const wsPayload = ws.publishMessageCreated.mock.calls[0] as unknown[];
    expect(JSON.stringify(wsPayload)).not.toContain('ending my life');
    await app.close();
  });

  it("stores a patient-spoofed message_type 'system' as 'text' (server-generated only)", async () => {
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [deliveredMessageRow(values)] },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages`,
      payload: { body: 'Your care team has been notified.', message_type: 'system' },
    });

    // Delivered — but clamped: a patient must not be able to author a message
    // that renders as a trusted system/clinician notice.
    expect(res.statusCode).toBe(201);
    expect(res.json().data.message.message_type).toBe('text');
    const insert = db.calls.find((c) => c.text.includes('INSERT INTO messages'))!;
    expect(insert.values[2]).toBe('patient'); // sender_type
    expect(insert.values[4]).toBe('text'); // message_type clamped before the DB
    expect(insert.values).not.toContain('system');
    await app.close();
  });

  it('does not run crisis routing for clinician-authored messages', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychiatrist' }] },
      { match: /FROM message_threads t WHERE t.id/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [deliveredMessageRow(values)] },
    );

    const app = await makeApp(clinicianUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages`,
      payload: { body: 'If you ever feel like you might hurt yourself, call me immediately.' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.data.crisis_resources).toBeUndefined();
    expect(body.data.message.crisis_language_detected).toBe(false);
    expect(db.calls.some((c) => c.text.includes('INSERT INTO clinical_alerts'))).toBe(false);
    expect(ws.publishAlert).not.toHaveBeenCalled();
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Thread creation
// ---------------------------------------------------------------------------

describe('POST /messages', () => {
  it('creates thread + first message atomically for a patient, with crisis routing', async () => {
    db.handlers.push(
      { match: /FROM patients WHERE id/, result: () => [{ id: PATIENT_ID, organisation_id: ORG_ID }] },
      { match: /INSERT INTO message_threads/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [insertedMessageRow(values)] },
      { match: /INSERT INTO clinical_alerts/, result: () => [{ id: ALERT_ID }] },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: { subject: 'Need help', body: 'I want to hurt myself' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.thread.id).toBe(THREAD_ID);
    expect(body.data.thread.response_expectation_copy).toContain('988');
    expect(body.data.message.body).toBe('I want to hurt myself');
    expect(body.data.crisis_resources).toBeDefined();
    expect(ws.publishAlert).toHaveBeenCalledTimes(1);
    expect(ws.publishMessageCreated).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('requires patient_id from clinicians and 404s patients outside the org', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychiatrist' }] },
      {
        match: /FROM patients WHERE id/,
        result: () => [{ id: OTHER_PATIENT_ID, organisation_id: 'a0000000-0000-4000-8000-00000000000a' }],
      },
    );
    const app = await makeApp(clinicianUser);

    const missing = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: { subject: 'Check-in', body: 'How are you doing this week?' },
    });
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.code).toBe('PATIENT_ID_REQUIRED');

    const foreign = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: {
        subject: 'Check-in', body: 'How are you doing this week?',
        patient_id: OTHER_PATIENT_ID,
      },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('NOT_FOUND');
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Thread status
// ---------------------------------------------------------------------------

describe('PATCH /messages/:threadId', () => {
  it('forbids patients from changing thread status', async () => {
    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'PATCH',
      url: `/messages/${THREAD_ID}`,
      payload: { status: 'closed' },
    });

    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('FORBIDDEN');
    await app.close();
  });

  it('lets a care-team clinician close a thread with a single scoped UPDATE', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychiatrist' }] },
      { match: /UPDATE message_threads SET status/, result: () => [threadRow({ status: 'closed' })] },
    );

    const app = await makeApp(clinicianUser);
    const res = await app.inject({
      method: 'PATCH',
      url: `/messages/${THREAD_ID}`,
      payload: { status: 'closed' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.status).toBe('closed');
    expect(body.data.response_expectation_copy).toContain('988');

    // The WRITE itself is scope-safe: org + care-team membership are enforced
    // in the UPDATE's WHERE, not just in a preceding read.
    const update = db.calls.find((c) => c.text.includes('UPDATE message_threads'))!;
    expect(update.text).toContain('organisation_id = $?::UUID');
    expect(update.text).toContain('witness_care_team_member');
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Read receipts
// ---------------------------------------------------------------------------

describe('POST /messages/:threadId/read', () => {
  it('upserts a high-water-mark receipt for the caller', async () => {
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      { match: /FROM messages WHERE id = \$\?::UUID AND thread_id/, result: () => [{ id: MESSAGE_ID }] },
      {
        match: /INSERT INTO message_read_receipts/,
        result: (values) => [
          {
            thread_id: values[0], reader_type: values[1], reader_id: values[2],
            last_read_message_id: values[3], read_at: '2026-07-03T12:00:00Z',
          },
        ],
      },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/read`,
      payload: { last_read_message_id: MESSAGE_ID },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.reader_type).toBe('patient');
    expect(body.data.last_read_message_id).toBe(MESSAGE_ID);
    const upsert = db.calls.find((c) => c.text.includes('INSERT INTO message_read_receipts'))!;
    expect(upsert.text).toContain('ORDER BY candidate.created_at DESC, candidate.id DESC');
    expect(upsert.text).toContain('ON CONFLICT (thread_id, reader_type, reader_id) DO UPDATE');
    await app.close();
  });
});

// ---------------------------------------------------------------------------
// Structured between-visit prompts (Wave 4.5)
// ---------------------------------------------------------------------------

describe('structured check-in prompts', () => {
  const PROMPT_ID = '77777777-7777-4777-8777-777777777777';
  const template = PROMPT_TEMPLATES[0]!;
  const seal = (payload: unknown) => ({ v: 1, enc: `enc:${ORG_ID}:${JSON.stringify(payload)}` });
  const promptPayload = { template_key: template.key, quick_replies: template.quick_replies };

  function promptRow(overrides: Record<string, unknown> = {}) {
    return {
      id: PROMPT_ID, thread_id: THREAD_ID, sender_type: 'clinician', sender_id: CLINICIAN_ID,
      message_type: 'checkin_prompt', body_encrypted: `enc:${ORG_ID}:${template.suggested_body}`,
      structured_data: seal(promptPayload), client_message_id: null, supersedes_message_id: null,
      crisis_language_detected: false, created_at: '2026-07-02T12:00:00Z', ...overrides,
    };
  }
  /** Stored structured_data bind of the delivery-service INSERT. */
  const insertCall = () => db.calls.find((c) => c.text.includes('INSERT INTO messages'));

  function asClinician() {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'psychiatrist' }] },
      { match: /FROM message_threads t WHERE t.id/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [deliveredMessageRow(values)] },
    );
  }
  function asPatient(prompts: unknown[] = [promptRow()]) {
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      { match: /message_type = 'checkin_prompt'/, result: () => prompts },
      { match: /INSERT INTO messages/, result: (values) => [deliveredMessageRow(values)] },
      { match: /INSERT INTO clinical_alerts/, result: () => [{ id: ALERT_ID }] },
    );
  }
  async function post(user: JwtPayload, payload: Record<string, unknown>, url?: string) {
    const app = await makeApp(user, true);
    const res = await app.inject({
      method: 'POST', url: url ?? `/messages/${THREAD_ID}/messages`, payload,
    });
    await app.close();
    return res;
  }
  const reply = (body: string, extra: Record<string, unknown> = {}) => ({
    body, message_type: 'checkin_response',
    structured_data: { prompt_message_id: PROMPT_ID, quick_reply_id: 'side_effects', ...extra },
  });

  it('sends a clinician prompt with the template chips, sealed at rest', async () => {
    asClinician();
    const res = await post(clinicianUser, {
      body: 'How is the new dose feeling this week?',
      message_type: 'checkin_prompt',
      structured_data: { template_key: template.key },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().data.message).toMatchObject({
      message_type: 'checkin_prompt', structured_data: promptPayload,
    });
    const stored = insertCall()!.values;
    expect(stored[5]).toBe(`enc:${ORG_ID}:How is the new dose feeling this week?`);
    const structured = JSON.parse(stored[6] as string);
    expect(Object.keys(structured).sort()).toEqual(['enc', 'v']);
    expect(structured).toEqual(seal(promptPayload));
  });

  it('can open a new thread with a prompt, still care-team-scoped', async () => {
    const payload = {
      subject: 'Checking in', patient_id: PATIENT_ID, body: 'How is it going?',
      message_type: 'checkin_prompt', structured_data: { template_key: template.key },
    };
    const patient = {
      match: /FROM patients WHERE id/,
      result: () => [{ id: PATIENT_ID, organisation_id: ORG_ID }],
    };
    db.handlers.push(patient);
    const outsider = await post(clinicianUser, payload, '/messages');
    expect(outsider.statusCode).toBe(403);
    expect(insertCall()).toBeUndefined();

    db.handlers.push(
      { match: /AS id WHERE witness_care_team_member/, result: () => [{ id: 'm' }] },
      { match: /INSERT INTO message_threads/, result: () => [threadRow()] },
      { match: /INSERT INTO messages/, result: (values) => [insertedMessageRow(values)] },
    );
    const res = await post(clinicianUser, payload, '/messages');
    expect(res.statusCode).toBe(201);
    expect(res.json().data.message.structured_data).toEqual(promptPayload);
    expect(res.json().data.thread.response_expectation_copy).toContain('988');
    expect(JSON.parse(insertCall()!.values[5] as string)).toEqual(seal(promptPayload));
  });

  it('refuses a prompt from a patient and an answer from a clinician', async () => {
    asPatient();
    const prompt = await post(patientUser, {
      body: 'x', message_type: 'checkin_prompt', structured_data: { template_key: template.key },
    });
    expect(prompt.statusCode).toBe(403);
    db.handlers.length = 0;
    asClinician();
    const answer = await post(clinicianUser, reply('Feeling better'));
    expect(answer.statusCode).toBe(403);
    expect(insertCall()).toBeUndefined();
  });

  it('rejects unknown templates and malformed payloads', async () => {
    asClinician();
    const send = (structured_data: Record<string, unknown>) =>
      post(clinicianUser, { body: 'x', message_type: 'checkin_prompt', structured_data });
    const unknown = await send({ template_key: 'nope' });
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('UNKNOWN_PROMPT_TEMPLATE');
    // Extra keys would otherwise be a way to park unencrypted text in the column.
    expect((await send({ template_key: template.key, note: 'x' })).statusCode).toBe(422);
    expect(insertCall()).toBeUndefined();
  });

  it('stores a quick reply with its note, linked to the prompt and sealed at rest', async () => {
    asPatient();
    const res = await post(patientUser, reply('Dry mouth mostly'));

    expect(res.statusCode).toBe(201);
    const { message, crisis_resources } = res.json().data;
    expect(message.message_type).toBe('checkin_response');
    expect(message.body).toBe('Noticing side effects\n\nDry mouth mostly');
    expect(message.structured_data).toEqual({
      prompt_message_id: PROMPT_ID, quick_reply_id: 'side_effects',
      quick_reply_label: 'Noticing side effects',
    });
    expect(crisis_resources).toBeUndefined();

    const stored = insertCall()!.values;
    expect(stored[5]).toBe(`enc:${ORG_ID}:${message.body}`);
    expect(Object.keys(JSON.parse(stored[6] as string)).sort()).toEqual(['enc', 'v']);
    const lookup = db.calls.find((c) => c.text.includes("message_type = 'checkin_prompt'"))!;
    expect(lookup.text).toContain('AND thread_id = $?::UUID');
    expect(lookup.values).toEqual([PROMPT_ID, THREAD_ID]);
  });

  it('accepts a reply when the driver returns the stored prompt as a JSON string', async () => {
    asPatient([promptRow({ structured_data: JSON.stringify(seal(promptPayload)) })]);
    const res = await post(patientUser, reply('Noticing side effects'));
    expect(res.statusCode).toBe(201);
    expect(res.json().data.message.structured_data.quick_reply_id).toBe('side_effects');
  });

  it('does not repeat the label when there is no note', async () => {
    asPatient();
    const res = await post(patientUser, reply('Noticing side effects'));
    expect(res.json().data.message.body).toBe('Noticing side effects');
  });

  it('rejects a reply to a prompt outside the thread or with an option not offered', async () => {
    asPatient([]);
    const missing = await post(patientUser, reply('x'));
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('PROMPT_NOT_FOUND');
    db.handlers.length = 0;
    asPatient();
    const bad = await post(patientUser, reply('x', { quick_reply_id: 'helping' }));
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('INVALID_QUICK_REPLY');
    expect(insertCall()).toBeUndefined();
  });

  it('screens the note on a prompt reply for crisis language and still delivers it', async () => {
    asPatient();
    const res = await post(patientUser, reply('I want to hurt myself'));
    expect(res.statusCode).toBe(201);
    expect(res.json().data.message.crisis_language_detected).toBe(true);
    const resources = JSON.stringify(res.json().data.crisis_resources);
    expect(resources).toContain('988');
    expect(resources).toContain('741741');
    expect(ws.publishAlert).toHaveBeenCalledTimes(1);
    const alert = db.calls.find((c) => c.text.includes('INSERT INTO clinical_alerts'))!;
    expect(JSON.stringify(alert.values)).not.toContain('hurt myself');
  });

  it('replays an already delivered reply without inserting again', async () => {
    const answered = { prompt_message_id: PROMPT_ID, quick_reply_id: 'side_effects' };
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      {
        match: /AND client_message_id = \$\?::UUID LIMIT 1/,
        result: () => [promptRow({
          id: MESSAGE_ID, sender_type: 'patient', message_type: 'checkin_response',
          structured_data: seal(answered), client_message_id: CLIENT_MSG_ID,
        })],
      },
    );
    const res = await post(patientUser, { ...reply('x'), client_message_id: CLIENT_MSG_ID });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.idempotent_replay).toBe(true);
    expect(res.json().data.message.structured_data).toEqual(answered);
    expect(insertCall()).toBeUndefined();
  });

  it('opens sealed data when reading a thread and leaves other messages alone', async () => {
    const lookalike = { v: 1, enc: 'not-an-envelope' };
    db.handlers.push(
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
      {
        match: /ORDER BY created_at ASC/,
        result: () => [promptRow(), promptRow({ message_type: 'text', structured_data: lookalike })],
      },
      { match: /SELECT COUNT/, result: () => [{ count: '2' }] },
    );
    const app = await makeApp(patientUser);
    const res = await app.inject({ method: 'GET', url: `/messages/${THREAD_ID}` });
    await app.close();
    const { messages } = res.json().data;
    expect(messages[0].structured_data).toEqual(promptPayload);
    expect(messages[1].structured_data).toEqual(lookalike);
  });

  it('lists templates for clinicians only, and no chip trips the crisis screen', async () => {
    const get = async (user: JwtPayload) => {
      const app = await makeApp(user);
      const res = await app.inject({ method: 'GET', url: '/messages/prompt-templates' });
      await app.close();
      return res;
    };
    expect((await get(patientUser)).statusCode).toBe(403);
    expect((await get(clinicianUser)).json().data.items).toHaveLength(PROMPT_TEMPLATES.length);
    for (const t of PROMPT_TEMPLATES) {
      expect(new Set(t.quick_replies.map((q) => q.id)).size).toBe(t.quick_replies.length);
      for (const q of t.quick_replies) expect(detectCrisisLanguage(q.label).detected).toBe(false);
    }
  });

  it('refuses with 409 when a message id was already used for another patient', async () => {
    db.handlers.push(
      { match: /SELECT id, organisation_id FROM patients/, result: () => [{ id: PATIENT_ID, organisation_id: ORG_ID }] },
      {
        match: /LOWER\(client_message_id::text\)/,
        result: () => [{ id: MESSAGE_ID, thread_id: THREAD_ID, body_encrypted: `enc:${ORG_ID}:x` }],
      },
      // FROM message_threads ... AND patient_id = <this patient> finds nothing
    );
    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: { subject: 's', body: 'hello', client_message_id: CLIENT_MSG_ID },
    });
    await app.close();
    expect(res.statusCode).toBe(409);
    expect(db.calls.some((c) => /INSERT INTO message/.test(c.text))).toBe(false);
  });

  it('replays POST /messages thread creation idempotently on client_message_id', async () => {
    const clientMsgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    db.handlers.push(
      { match: /SELECT id, organisation_id FROM patients/, result: () => [{ id: PATIENT_ID, organisation_id: ORG_ID }] },
      {
        match: /LOWER\(client_message_id::text\)/,
        result: () => [
          {
            id: MESSAGE_ID,
            thread_id: THREAD_ID,
            sender_type: 'patient',
            sender_id: PATIENT_ID,
            message_type: 'text',
            body_encrypted: `enc:${ORG_ID}:Hello team`,
            structured_data: null,
            client_message_id: clientMsgId,
            supersedes_message_id: null,
            crisis_language_detected: false,
            acknowledged_at: null,
            acknowledged_by: null,
            created_at: '2026-12-26T09:00:00.000Z',
          },
        ],
      },
      { match: /FROM message_threads WHERE id/, result: () => [threadRow()] },
    );

    const app = await makeApp(patientUser);
    const res = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: { subject: 'Question for care team', body: 'Hello team', client_message_id: clientMsgId },
    });
    await app.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data.idempotent_replay).toBe(true);
    expect(res.json().data.thread.id).toBe(THREAD_ID);
    expect(res.json().data.message.acknowledged_at).toBeNull();
    expect(db.calls.some((c) => /INSERT INTO message_threads/.test(c.text))).toBe(false);
  });

  it('acknowledges a message explicitly for clinicians only and sets canonical acknowledged_at', async () => {
    const patientApp = await makeApp(patientUser);
    const denied = await patientApp.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages/${MESSAGE_ID}/acknowledge`,
    });
    await patientApp.close();
    expect(denied.statusCode).toBe(403);

    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'clinician' }] },
      { match: /FROM message_threads t WHERE t.id/, result: () => [threadRow()] },
      {
        match: /UPDATE messages SET acknowledged_at/,
        result: () => [
          {
            id: MESSAGE_ID,
            thread_id: THREAD_ID,
            sender_type: 'patient',
            sender_id: PATIENT_ID,
            message_type: 'text',
            body_encrypted: `enc:${ORG_ID}:Checking in`,
            structured_data: null,
            client_message_id: null,
            supersedes_message_id: null,
            crisis_language_detected: false,
            acknowledged_at: '2026-12-26T09:52:00.000Z',
            acknowledged_by: CLINICIAN_ID,
            created_at: '2026-12-26T09:00:00.000Z',
          },
        ],
      },
    );

    const clinicianApp = await makeApp(clinicianUser);
    const res = await clinicianApp.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages/${MESSAGE_ID}/acknowledge`,
    });
    await clinicianApp.close();

    expect(res.statusCode).toBe(200);
    expect(res.json().data.message.acknowledged_at).toBe('2026-12-26T09:52:00.000Z');
    expect(res.json().data.message.acknowledged_by).toBe(CLINICIAN_ID);
    const write = db.calls.find(({ text }) => text.startsWith('UPDATE messages SET acknowledged_at'));
    expect(write?.text).toContain("sender_type = 'patient'");
    expect(write?.text).toContain("t.status = 'active'");
    expect(write?.text).toContain('t.patient_id = messages.sender_id');
    expect(write?.text).toContain('witness_care_team_member');
  });

  it('does not report a receipt when the team member or message is ineligible', async () => {
    db.handlers.push(
      { match: /SELECT role FROM clinicians/, result: () => [{ role: 'clinician' }] },
      { match: /FROM message_threads t WHERE t.id/, result: () => [threadRow()] },
      { match: /UPDATE messages SET acknowledged_at/, result: () => [] },
    );
    const app = await makeApp(clinicianUser);
    const response = await app.inject({
      method: 'POST',
      url: `/messages/${THREAD_ID}/messages/${MESSAGE_ID}/acknowledge`,
    });
    await app.close();
    expect(response.statusCode).toBe(404);
    expect(response.json().data).toBeUndefined();
  });
});
