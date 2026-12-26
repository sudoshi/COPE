// Run with node scripts/ios-beta-fixture.mjs. Restart to reset all synthetic state.
// UI test runner variables: COPE_RUN_BACKEND_LOGIN_UI_TEST=1,
// COPE_UI_TEST_API_BASE_URL=http://127.0.0.1:38421, COPE_UI_TEST_EMAIL=tester@example.invalid,
// COPE_UI_TEST_PASSWORD=fixture-only. Use fresh@example.invalid for a second isolated account,
// consent@example.invalid for missing consents. Never send actual patient data here.
// Set COPE_FIXTURE_FAIL_ONCE=save or submit on this process to exercise retry.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const port = Number(process.env.COPE_FIXTURE_PORT ?? 38421);
let failure = process.env.COPE_FIXTURE_FAIL_ONCE ?? '';
if (!['', 'save', 'submit'].includes(failure)) throw Error('Expected save or submit');
const orgId = randomUUID();
const required = ['terms_of_service', 'privacy_policy'];
const timestamp = () => new Date().toISOString();
const consent = (consent_type, granted) => ({
  id: randomUUID(), consent_type, granted, granted_at: timestamp(), revoked_at: null, expires_at: null,
});
const accounts = ['tester', 'fresh', 'consent'].map(name => ({
  id: randomUUID(), email: name + '@example.invalid', token: randomUUID(),
  entries: new Map(), onboarded: name !== 'consent',
  consents: new Map(name === 'consent' ? [] : required.map(type => [type, consent(type, true)])),
}));

createServer(async (req, res) => {
  function send(status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  const ok = (data, status = 200) => send(status, { success: true, data });
  const fail = (status, code) => send(status, { success: false, error: { code, message: code } });
  const path = req.url.split('?')[0].replace(/\/$/, '');
  const route = req.method + ' ' + path;
  const chunks = [];
  let size = 0;
  let body;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 16384) return fail(413, 'TOO_LARGE');
      chunks.push(chunk);
    }
    body = size ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    if (!body || typeof body !== 'object') return fail(400, 'INVALID_BODY');
  } catch {
    return fail(400, 'INVALID_JSON');
  }

  if (route === 'POST /api/v1/auth/login') {
    const account = accounts.find(a => a.email === body.email);
    if (!account || body.password !== 'fixture-only') return fail(401, 'INVALID_LOGIN');
    const { id, email, token } = account;
    return ok({ access_token: token, patient_id: id, role: 'patient', org_id: orgId,
      user: { id, email, role: 'patient', org_id: orgId } });
  }

  const account = accounts.find(a => req.headers.authorization === 'Bearer ' + a.token);
  if (!account) return fail(401, 'UNAUTHORIZED');
  const { id, email, entries, consents } = account;
  if (route === 'GET /api/v1/patients/me') {
    return ok({ id, email, first_name: 'Test', last_name: 'Patient', role: 'patient',
      status: 'active', risk_level: 'low', tracking_streak: 0, longest_streak: 0,
      timezone: 'UTC', onboarding_complete: account.onboarded });
  }
  if (route === 'GET /api/v1/consent') return ok([...consents.values()]);
  if (route === 'POST /api/v1/consent') {
    const { consent_type, granted } = body;
    if (!required.includes(consent_type) || typeof granted !== 'boolean') return fail(400, 'INVALID_CONSENT');
    const record = consent(consent_type, granted);
    consents.set(consent_type, record);
    return ok({ id: record.id, granted_at: record.granted_at }, 201);
  }
  if (!required.every(type => consents.get(type)?.granted)) return fail(403, 'CONSENT_REQUIRED');
  if (route === 'PATCH /api/v1/patients/me/intake') {
    if (body.mark_complete !== true || !body.primary_concern?.trim()) return fail(400, 'INVALID_INTAKE');
    account.onboarded = true;
    return ok({ id, intake_complete: true, onboarding_complete: true });
  }
  if (!account.onboarded) return fail(403, 'INTAKE_REQUIRED');
  if (route === 'GET /api/v1/assessments/pending' || route === 'GET /api/v1/medications/today') return ok([]);
  if (route === 'GET /api/v1/journal') return ok({ items: [] });

  const get = route.match(/^GET \/api\/v1\/daily-entries\/(?:today|date\/(\d{4}-\d{2}-\d{2})|([a-f0-9-]{36}))$/i);
  if (get) {
    const entry = get[2] ? [...entries.values()].find(e => e.id === get[2].toLowerCase())
      : entries.get(get[1] ?? timestamp().slice(0, 10));
    return entry ? ok(entry) : fail(404, 'NOT_FOUND');
  }
  if (route === 'POST /api/v1/daily-entries') {
    const { entry_date, mood_score } = body;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry_date) || !Number.isInteger(mood_score) ||
        mood_score < 1 || mood_score > 10) return fail(400, 'INVALID_ENTRY');
    if (failure === 'save') {
      failure = '';
      return fail(503, 'SIMULATED_SAVE_FAILURE');
    }
    const previous = entries.get(entry_date);
    const entry = { ...body, id: previous?.id ?? randomUUID(), mood: mood_score,
      submitted_at: previous?.submitted_at ?? null, core_complete: true, completion_pct: 100 };
    entries.set(entry_date, entry);
    return ok({ id: entry.id, entry_date }, 201);
  }
  const submit = route.match(/^PATCH \/api\/v1\/daily-entries\/([a-f0-9-]{36})\/submit$/i);
  if (submit) {
    const entry = [...entries.values()].find(e => e.id === submit[1].toLowerCase());
    if (!entry) return fail(404, 'NOT_FOUND');
    if (failure === 'submit') {
      failure = '';
      return fail(503, 'SIMULATED_SUBMIT_FAILURE');
    }
    entry.submitted_at ??= timestamp();
    return ok({ id: entry.id, submitted_at: entry.submitted_at });
  }
  return fail(404, 'NOT_FOUND');
}).listen(port, '127.0.0.1', () => console.log('Synthetic iOS fixture listening on 127.0.0.1:' + port));
