// Run with node apps/ios/Fixtures/CheckIn.mjs. Restart to reset all synthetic state.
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
const accounts = ['clinic', 'loops', 'tester', 'fresh', 'consent', 'heavy', 'prefs', 'collision', 'lostack', 'timing1', 'timing2', 'timing3'].map(name => ({
  id: randomUUID(), email: name + '@example.invalid', token: randomUUID(),
  tracking: { bipolar_pole_enabled: name === 'fresh', bipolar_pole_source: name === 'fresh' ? 'care_plan' : 'none',
    bipolar_pole_opt_in: false, check_in_mode_default: 'quick', am_pm_split_enabled: false,
    reminders_paused_until: null, revision: 1 },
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
    if (email === 'clinic@example.invalid') {
      account.med = { id: randomUUID(), medication_name: 'Fixture medicine', dose: '5.0',
        dose_unit: 'mg', frequency: 'once_daily', taken: null, log_notes: null };
      account.agenda = { id: randomUUID(), items: [{id:'auto-meds', text:'Review medication', included:true, source:'auto'}],
        shared_with_care_team:false, revision:1, updated_at:timestamp() };
      account.journal = null;
      account.conflict = true;
    }
    if (email === 'loops@example.invalid') {
      const thread = { id: randomUUID(), patient_id: id, subject: 'Weekly check-in', status: 'active',
        response_expectation_copy: 'Allow two business days for a response.', unread_count: 1 };
      const prompt = { id: randomUUID(), thread_id: thread.id, sender_type: 'clinician', message_type: 'checkin_prompt',
        body: 'How was your week?', created_at: timestamp(),
        structured_data: { quick_replies: [{ id: 'steady', label: 'About the same' }] } };
      account.history = { thread, messages: [prompt], read_receipts: [], has_next: false };
      account.plan = { id: randomUUID(), warning_signs: ['Changes in routine'], internal_coping_strategies: ['Listen to music'],
        support_contacts: [], social_distractions: [], reasons_for_living: ['My family'], clinician_signature_at: timestamp(),
        updated_at: timestamp(), patient_signature_at: null };
      account.exportHistory = [];
      account.deletion = { status: 'none' };
      account.consents.set('ai_insights', consent('ai_insights', false));
    }
    return ok({ access_token: token, patient_id: id, role: 'patient', org_id: orgId,
      user: { id, email, role: 'patient', org_id: orgId } });
  }

  const account = accounts.find(a => req.headers.authorization === 'Bearer ' + a.token);
  if (!account) return fail(401, 'UNAUTHORIZED');
  const { id, email, entries, consents } = account;
  if (route === 'GET /api/v1/patients/me' || route === 'PATCH /api/v1/patients/me') {
    const t = account.tracking;
    if (req.method === 'PATCH') {
      const patch = body.tracking_profile;
      if (!patch || 'bipolar_pole_enabled' in patch || 'bipolar_pole_source' in patch) return fail(400,'BAD_PATCH');
      if (email.startsWith('prefs@') && t.revision === 1) t.revision++;
      if (patch.base_revision !== t.revision) return fail(409,'CONFLICT');
      t.bipolar_pole_opt_in = patch.bipolar_pole_opt_in;
      t.check_in_mode_default = patch.check_in_mode_default;
      t.bipolar_pole_enabled = t.bipolar_pole_source === 'care_plan' || t.bipolar_pole_opt_in;
      t.revision++;
    }
    return ok({ id, email, first_name: 'Test', last_name: 'Patient', role: 'patient',
      status: 'active', risk_level: 'low', tracking_streak: 0, longest_streak: 0,
      timezone: 'UTC', tracking_profile: account.tracking, onboarding_complete: account.onboarded });
  }
  if (route === 'GET /api/v1/consent') return ok([...consents.values()]);
  if (route === 'POST /api/v1/consent') {
    const { consent_type, granted } = body;
    if (!(required.includes(consent_type) || (account.history && consent_type === 'ai_insights')) || typeof granted !== 'boolean') return fail(400, 'INVALID_CONSENT');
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
  if (account.med) {
    const { med, agenda, journal } = account;
    if (route === 'GET /api/v1/medications/today') return ok({ 0: med });
    if (route.toLowerCase() === 'post /api/v1/medications/' + med.id + '/logs') {
      if (typeof body.taken !== 'boolean' || body.entry_date !== timestamp().slice(0,10)) return fail(400,'INVALID_LOG');
      med.taken = body.taken;
      med.log_notes = body.notes ?? null;
      return ok({ id:randomUUID(), ...body });
    }
    if (route === 'GET /api/v1/pre-visit/current') return ok({
      summary:{ window_days:14, days_present:2, heavy_day_count:1, avg_mood:5, mood_min:4, mood_max:6,
        avg_anxiety:5, avg_sleep_hours:7, sleep_drop_nights:0, notable_shifts:[], medication_adherence_pct:null, latest_assessments:[] },
      agenda });
    if (route === 'PUT /api/v1/pre-visit/current/agenda') {
      if (account.conflict) { account.conflict = false; agenda.revision++; }
      if (body.base_revision !== agenda.revision) return fail(409, 'CONFLICT');
      if (!Array.isArray(body.items)) return fail(400,'INVALID_AGENDA');
      Object.assign(agenda, { items:body.items, shared_with_care_team:body.shared_with_care_team,
        revision:agenda.revision+1, updated_at:timestamp(), shared_at:body.shared_with_care_team ? timestamp() : null });
      return ok(agenda);
    }
    if (route === 'GET /api/v1/journal') return ok({ items:journal ? [journal] : [], has_next:false });
    if (route === 'POST /api/v1/journal') {
      if (!body.body || body.create_only !== true || body.is_shared_with_care_team !== false) return fail(400,'EXPECTED_PRIVATE');
      if (journal) return fail(409,'EXISTS');
      account.journal = { id:randomUUID(), entry_date:timestamp().slice(0,10), body:body.body, word_count:3,
        shared_with_clinician:false, shared_at:null, created_at:timestamp(), updated_at:timestamp() };
      return ok(account.journal, 201);
    }
    if (journal && path.toLowerCase().startsWith('/api/v1/journal/' + journal.id)) {
      if (req.method === 'PATCH') {
        if (body.expected_updated_at !== journal.updated_at) return fail(409, 'CONFLICT');
        if (path.endsWith('/share')) {
          if (typeof body.shared !== 'boolean') return fail(400,'INVALID_SHARE');
          journal.shared_with_clinician = body.shared;
          journal.shared_at = body.shared ? timestamp() : null;
        } else if (body.body) journal.body = body.body;
        else return fail(400,'INVALID_EDIT');
        journal.updated_at = timestamp();
      }
      return ok(journal);
    }
  }
  if (route === 'GET /api/v1/assessments/pending') return ok([]);
  if (route === 'GET /api/v1/medications/today') return ok({});
  if (account.history) {
    const { history, plan } = account;
    const { thread, messages } = history;
    const base = '/api/v1/messages/' + thread.id;
    if (route === 'GET /api/v1/messages') return ok({ items: [thread], has_next: false });
    if (route === 'GET ' + base) return ok(history);
    if (route === 'POST ' + base + '/read') {
      const receipt = { reader_type: 'patient', last_read_message_id: body.last_read_message_id };
      history.read_receipts = [receipt];
      thread.unread_count = 0;
      return ok(receipt);
    }
    if (route === 'POST ' + base + '/messages') {
      if (!body.client_message_id || !body.body?.trim()) return fail(400, 'INVALID_MESSAGE');
      const existing = messages.find(m => m.client_message_id === body.client_message_id);
      if (existing) return ok({ message: existing });
      if (body.message_type === 'checkin_response') {
        if (body.structured_data?.prompt_message_id?.toLowerCase() !== messages[0].id ||
            body.structured_data?.quick_reply_id !== 'steady') return fail(400, 'INVALID_REPLY');
      } else if (body.message_type !== 'text') return fail(400, 'INVALID_TYPE');
      const message = { ...body, id: randomUUID(), thread_id: thread.id, sender_type: 'patient', created_at: timestamp() };
      messages.push(message);
      return ok({ message }, 201);
    }
    if (route === 'GET /api/v1/insights/me') {
      const days = Number(new URL(req.url, 'http://localhost').searchParams.get('days'));
      if (![14, 30].includes(days)) return fail(400, 'INVALID_PERIOD');
      const mood_trend = days === 14 ? [] : Array.from({ length: 7 }, (_, i) => ({
        entry_date: new Date(Date.now() - (21 - i) * 86400000).toISOString().slice(0, 10),
        mood: 3 + i, sleep_minutes: 360 + i * 15,
      }));
      return ok({ period_days: days, summary: { check_in_days: mood_trend.length }, mood_trend,
        correlations: { sleep_mood: days === 14 ? null : { coefficient: 1, data_points: 7 }, exercise_mood: null },
        ai_reflection_allowed: false });
    }
    if (route === 'GET /api/v1/safety/my-plan') return ok({ plan, resources: [] });
    if (route === 'POST /api/v1/safety/my-plan/sign') {
      if (body.plan_id !== plan.id || body.updated_at !== plan.updated_at) return fail(409, "PLAN_CHANGED");
      plan.patient_signature_at ??= timestamp();
      return ok({ signed_at: plan.patient_signature_at });
    }
    if (route === 'GET /api/v1/patients/me/access-log') return ok({ page: 1, has_next: false,
      items: [{ id: randomUUID(), actor_display: 'Fixture clinician', actor_role: 'clinician',
        action: 'Viewed', surface: 'Check-ins', occurred_at: timestamp() }] });
    if (route === 'GET /api/v1/patients/me/export') return ok({ items: account.exportHistory });
    if (route === 'POST /api/v1/patients/me/export') {
      account.exportHistory.unshift({ status: 'completed', requested_at: timestamp() });
      return ok({ exported_at: timestamp(), profile: { email }, daily_entries: [], medications: [],
        consents: [...consents.values()], safety_plan: plan });
    }
    if (route === 'POST /api/v1/patients/me/delete-request') {
      account.deletion = { status: 'pending', requested_at: timestamp() };
      return ok(account.deletion);
    }
    if (route === 'GET /api/v1/patients/me/delete-request') return ok(account.deletion);
  }
  if (route === 'GET /api/v1/catalogues/triggers') return ok([]);
  if (route === 'GET /api/v1/journal') return ok({ items: [] });

  const get = route.match(/^GET \/api\/v1\/daily-entries\/(?:today|date\/(\d{4}-\d{2}-\d{2})|([a-f0-9-]{36}))$/i);
  if (get) {
    const entry = get[2] ? [...entries.values()].find(e => e.id === get[2].toLowerCase())
      : entries.get(get[1] ?? timestamp().slice(0, 10));
    if (email.startsWith('lostack@') && !account.replayed) return fail(404, 'NOT_FOUND');
    return entry ? ok(entry) : fail(404, 'NOT_FOUND');
  }
  if (route === 'POST /api/v1/daily-entries') {
    const { entry_date, mood_score, check_in_mode, client_mutation_id, base_revision } = body;
    if (!entry_date || !client_mutation_id) return fail(400, 'MISSING_ID');
    if (email.startsWith('collision@') && !entries.has(entry_date)) {
      entries.set(entry_date, { id: randomUUID(), entry_date, mood: 8, revision: 3,
        check_in_mode: 'quick', submitted_at: timestamp() });
    }
    const previous = entries.get(entry_date);
    if (previous && email.startsWith('lostack@')) return fail(409,'UNEXPECTED_SECOND_SAVE');
    if (previous?.client_mutation_id === client_mutation_id) return ok(previous, 201);
    if (previous && previous.revision !== base_revision) return fail(409, 'REVISION_CONFLICT');
    if (check_in_mode === 'heavy_day') {
      if (Object.keys(body).some(k => !['entry_date','check_in_mode','client_mutation_id','base_revision'].includes(k)))
        return fail(400, 'HEAVY_WITH_MEASUREMENTS');
    } else {
      if (!Number.isInteger(mood_score) || mood_score < 1 || mood_score > 10 ||
          !Number.isInteger(body.sleep_hours * 4) || !body.anxiety_score ||
          (account.tracking.bipolar_pole_enabled !== !!body.mania_score)) return fail(400, 'INVALID_ENTRY');
      if (email.startsWith('heavy@') && (previous?.check_in_mode !== 'heavy_day' || check_in_mode !== 'full'))
        return fail(400,'EXPECTED_UPGRADE');
    }
    if (failure === 'save' && email.startsWith('tester@')) {
      failure = '';
      return fail(503, 'SIMULATED_SAVE_FAILURE');
    }
    const entry = { ...body, id: previous?.id ?? randomUUID(), mood: mood_score ?? null,
      revision: (previous?.revision ?? 0) + 1, submitted_at: null, core_complete: check_in_mode !== 'heavy_day', completion_pct: 100 };
    entries.set(entry_date, entry);
    return ok(entry, 201);
  }
  const submit = route.match(/^PATCH \/api\/v1\/daily-entries\/([a-f0-9-]{36})\/submit$/i);
  if (submit) {
    const entry = [...entries.values()].find(e => e.id === submit[1].toLowerCase());
    if (!entry) return fail(404, 'NOT_FOUND');
    if (!body.client_mutation_id || body.base_revision !== entry.revision) return fail(409, 'SUBMIT_CONFLICT');
    if (entry.submitKey && entry.submitKey !== body.client_mutation_id) return fail(409, 'CHANGED_KEY');
    entry.submitKey = body.client_mutation_id;
    if (failure === 'submit' && email.startsWith('tester@')) {
      failure = '';
      return fail(503, 'SIMULATED_SUBMIT_FAILURE');
    }
    if (email.startsWith('lostack@') && !entry.submitted_at) {
      // Commit the first submit but drop its response. Only a retry with
      // the same submit key may complete this synthetic check-in.
      entry.submitted_at = timestamp();
      res.destroy();
      return;
    }
    if (email.startsWith('lostack@')) account.replayed = true;
    entry.submitted_at ??= timestamp();
    return ok(entry);
  }
  return fail(404, 'NOT_FOUND');
}).listen(port, '127.0.0.1', () => console.log('Synthetic iOS fixture listening on 127.0.0.1:' + port));
