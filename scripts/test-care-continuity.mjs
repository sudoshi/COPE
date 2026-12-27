// Use test-care-continuity.sh. These synthetic identities exercise handlers, field
// encryption and real PostgreSQL constraints. Auth and audit sinks are test doubles.
import { randomUUID, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
if (
  process.env.DATABASE_URL !== 'postgresql:///copeqa' ||
  !process.env.PGHOST?.endsWith('/local-db/socket')
)
  throw Error('Temporary local db required');
if (!process.env.WORK?.match(/^\/(private\/)?tmp\/cope-continuity\.[a-zA-Z0-9]+$/))
  throw Error('Run the shell wrapper');
process.env.NODE_ENV = 'test';
process.env.OPENAPI_EXPORT = 'true';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.COPE_FIELD_ENCRYPTION_MASTER_KEY = randomBytes(32).toString('base64');
process.env.REDIS_URL = 'redis://127.0.0.1:65535';
globalThis.fetch = async () => {
  throw Error('No network in synthetic integration test');
};
const { sql, closeDb } = await import('@cope/db');
const app = Fastify({ logger: false });
const { encryptField } = await import('../apps/api/src/services/field-encryption.ts');
const log = [];
try {
  assert.equal(sql.options.path, process.env.PGHOST + '/.s.PGSQL.58478');
  const [check] =
    await sql`select current_database() as db, current_setting('data_directory') as location`;
  assert.equal(check.db, 'copeqa');
  assert.equal(check.location, process.env.WORK + '/local-db/data');
  const [org] =
    await sql`insert into organisations (name,type) values ('Example Fictional Care','clinic') returning id`;
  const org_id = org.id;
  const pat = async () => {
    const [r] =
      await sql`insert into patients (organisation_id,mrn,first_name,last_name,date_of_birth) values (${org_id},${randomUUID()},'Sample','Patient','2001-01-01') returning id`;
    return { role: 'patient', sub: r.id, org_id };
  };
  const clin = async () => {
    const [r] =
      await sql`insert into clinicians (organisation_id,email,first_name,last_name,role) values (${org_id},${randomUUID() + '@example.invalid'},'Alex','Chen','psychologist') returning id`;
    return { role: 'clinician', sub: r.id, org_id };
  };
  const patient = await pat(),
    other = await pat(),
    clinician = await clin(),
    external = await clin(),
    wrongOrg = { ...clinician, org_id: randomUUID() };
  const admin = await clin();
  await sql`update clinicians set role='admin' where id=${admin.sub}`;
  const foreignAdmin = { ...admin, org_id: randomUUID(), role: 'admin' };
  const identities = {
    patient,
    other,
    clinician,
    external,
    wrongOrg,
    admin,
    foreignAdmin,
    heavy: await pat(),
    lostack: await pat(),
    daily: await pat(),
  };
  await sql`UPDATE patients SET timezone = 'UTC' WHERE organisation_id=${org_id}`;
  const patientId = patient.sub;
  await sql`insert into care_team_members (patient_id,clinician_id,role) values (${patientId},${clinician.sub},'primary')`;
  app.decorateRequest('user', null);
  app.decorateRequest('auditAccess', async function (...args) {
    log.push(['read', ...args]);
  });
  app.decorateRequest('auditMutation', async function (...args) {
    log.push(args);
  });
  app.decorate('authenticate', async function (req) {
    req.user = identities[req.headers.identity];
  });
  app.decorate(
    'requireRole',
    (roles) =>
      async function (req, reply) {
        await app.authenticate(req);
        if (!roles.includes(req.user.role)) return reply.code(403).send({ success: false });
      },
  );
  app.setErrorHandler((e, req, reply) => {
    console.error('route error', req.url, e.code || '', e.message, e.position || '');
    reply.code(500).send({});
  });
  // Keep rule jobs inside this process. No background workers or Redis in this test.
  const { rulesQueue } = await import('../apps/api/src/workers/rules-engine.ts');
  const jobs = [];
  rulesQueue.add = async (name, data) => jobs.push({ name, data });
  for (const dir of [
    'pre-visit',
    'notifications',
    'assessments',
    'messages',
    'patients',
    'daily-entries',
  ]) {
    const route = (await import('../apps/api/src/routes/' + dir + '/index.ts')).default;
    await app.register(route, { prefix: '/api/v1/' + dir });
  }
  await app.ready();
  let count = 0;
  const call = async (identity, method, path, payload, expected = 200) => {
    const r = await app.inject({ method, url: '/api/v1/' + path, headers: { identity }, payload });
    assert.equal(
      r.statusCode,
      expected,
      method + ' ' + path + ' as ' + identity + ' expected ' + expected + ' saw ' + r.statusCode,
    );
    count++;
    return r.json().data;
  };
  if (process.argv[2] === '--ios') {
    const { testCareIOS } = await import('./test-care-ios.mjs');
    await testCareIOS({ app, sql, call, encryptField, patientId, orgId: org_id, identities, jobs });
  } else {
    await checkDailyEntries(call, jobs);
    await call('admin', 'GET', 'patients/' + patientId);
    await call('admin', 'GET', 'patients/' + patientId + '/care-team');
    await call('foreignAdmin', 'GET', 'patients/' + patientId, undefined, 404);
    await call('foreignAdmin', 'GET', 'patients/' + patientId + '/care-team', undefined, 403);
    await call('external', 'GET', 'patients/' + patientId + '/care-team', undefined, 403);
    const teamPath = 'pre-visit/patient/' + patientId;
    const save = (shared, base_revision) =>
      call('patient', 'PUT', 'pre-visit/current/agenda', {
        items: [
          { id: 'one', included: true, text: 'Sleep routine', source: 'patient' },
          { id: 'two', included: false, text: 'Unshared', source: 'patient' },
        ],
        shared_with_care_team: shared,
        base_revision,
      });
    await save(false, 0);
    await call('clinician', 'POST', teamPath + '/acknowledge', { revision: 1 }, 404);
    await save(true, 1);
    const shared = await call('clinician', 'GET', teamPath);
    assert.equal(shared.items.length, 1);
    assert.equal(shared.items[0].text, 'Sleep routine');
    await call('external', 'POST', teamPath + '/acknowledge', { revision: 2 }, 404);
    await call('wrongOrg', 'POST', teamPath + '/acknowledge', { revision: 2 }, 404);
    await call('clinician', 'POST', teamPath + '/acknowledge', { revision: 1 }, 409);
    const ack = () => call('clinician', 'POST', teamPath + '/acknowledge', { revision: 2 });
    const a = await Promise.all([ack(), ack()]);
    assert.equal(a[0].acknowledged_at, a[1].acknowledged_at);
    assert.equal(
      (await call('patient', 'GET', 'pre-visit/current')).agenda.acknowledged_by_display,
      'Alex Chen',
    );
    await save(false, 2);
    assert.equal((await call('patient', 'GET', 'pre-visit/current')).agenda.acknowledged_at, null);
    await save(true, 3);
    assert.equal((await call('clinician', 'GET', teamPath)).acknowledged_at, null);
    console.log(
      'PASS agenda privacy, exact revision, repeat, simultaneous review, edit and re-share',
    );
    assert.equal((await call('admin', 'GET', teamPath)).can_review, false);
    assert.equal((await call('clinician', 'GET', teamPath)).can_review, true);
    await call('admin', 'POST', teamPath + '/acknowledge', { revision: 4 }, 404);
    await sql`update pre_visit_agendas set shared_with_care_team=false where patient_id=${patientId}`;
    await sql`update pre_visit_agendas set shared_with_care_team=true where patient_id=${patientId}`;
    await call('clinician', 'POST', teamPath + '/acknowledge', { revision: 4 }, 409);
    const input = { text: 'Fictional focus only', client_mutation_id: randomUUID() };
    await call('external', 'POST', teamPath + '/takeaway', input, 404);
    await call('wrongOrg', 'POST', teamPath + '/takeaway', input, 404);
    const publish = () => call('clinician', 'POST', teamPath + '/takeaway', input);
    const focus = await Promise.all([publish(), publish()]);
    assert.equal(focus[0].takeaway.id, focus[1].takeaway.id);
    await call('clinician', 'POST', teamPath + '/takeaway', { ...input, text: 'changed' }, 409);
    assert.equal(
      (await call('patient', 'GET', 'pre-visit/current/takeaway')).takeaway.text,
      input.text,
    );
    assert.equal((await call('other', 'GET', 'pre-visit/current/takeaway')).takeaway, null);
    const [atRest] =
      await sql`select text_encrypted from pre_visit_takeaways where patient_id=${patientId}`;
    assert(!atRest.text_encrypted.includes(input.text));
    console.log(
      'PASS visit focus owner only, display author, encryption, repeat and mutation conflict',
    );
    const n = { patient_id: patientId, scale: 'ISI', message: 'A synthetic request for context.' };
    const target = 'notifications/send-assessment-request';
    await call('external', 'POST', target, n, 403);
    await call('wrongOrg', 'POST', target, n, 403);
    const results = await Promise.all([
      call('clinician', 'POST', target, n),
      call('clinician', 'POST', target, n),
    ]);
    assert(results.every((x) => x.sent === false));
    assert(results.some((x) => x.suppressed_reason === 'already_requested'));
    const pending = async (actor) =>
      (await call(actor, 'GET', 'assessments/pending')).find((r) => r.scale === 'ISI');
    const got = await pending('patient');
    assert.equal(got.clinician_note, n.message);
    assert.equal(got.requested_by_display, 'Alex Chen');
    assert.equal(await pending('other'), undefined);
    const submitted = {
      scale: 'ISI',
      score: 7,
      item_responses: { q1: 1, q2: 1, q3: 1, q4: 1, q5: 1, q6: 1, q7: 1 },
    };
    assert.ok(got.request_id);
    const routine = await call('patient', 'POST', 'assessments', submitted, 201);
    assert.equal(routine.request_fulfilled, false);
    assert.equal((await pending('patient')).request_id, got.request_id);
    const incomplete = await call(
      'patient',
      'POST',
      'assessments',
      { ...submitted, request_id: got.request_id, item_responses: { q1: 1 } },
      201,
    );
    assert.equal(incomplete.request_fulfilled, false);
    assert.equal((await pending('patient')).request_id, got.request_id);
    const verified = await call(
      'patient',
      'POST',
      'assessments',
      { ...submitted, request_id: got.request_id },
      201,
    );
    assert.equal(verified.score_verified, true);
    assert.equal(verified.request_fulfilled, true);
    assert.equal(verified.request_id, undefined);
    assert.equal(await pending('patient'), undefined);
    await call('clinician', 'POST', target, n);
    const replaced = await pending('patient');
    assert.notEqual(replaced.request_id, got.request_id);
    const stale = await call(
      'patient',
      'POST',
      'assessments',
      { ...submitted, request_id: got.request_id },
      201,
    );
    assert.equal(stale.request_fulfilled, false);
    assert.equal((await pending('patient')).request_id, replaced.request_id);
    assert.equal((await pending('patient')).clinician_note, n.message);
    console.log(
      'PASS optional encrypted clinician note, no device token, still requested and correctly fulfilled',
    );
    const [thread] =
      await sql`insert into message_threads(organisation_id,patient_id,subject,created_by_type,created_by_id) values(${org_id},${patientId},'Fixture','patient',${patientId}) returning id`;
    const encrypted = await encryptField(org_id, 'Sample reply');
    const message = async (type, sender) => {
      const [r] =
        await sql`insert into messages(thread_id,sender_type,sender_id,body_encrypted) values(${thread.id},${type},${sender},${encrypted}) returning id`;
      return 'messages/' + thread.id + '/messages/' + r.id + '/acknowledge';
    };
    const good = await message('patient', patientId);
    await call('clinician', 'POST', await message('clinician', clinician.sub), {}, 404);
    await call('patient', 'POST', good, {}, 403);
    await call('external', 'POST', good, {}, 404);
    const detail = 'messages/' + thread.id;
    assert.equal((await call('clinician', 'GET', detail)).can_acknowledge, true);
    assert.equal((await call('admin', 'GET', detail)).can_acknowledge, false);
    assert.equal((await call('patient', 'GET', detail)).can_acknowledge, false);
    await call('external', 'GET', detail, undefined, 404);
    await call('wrongOrg', 'GET', detail, undefined, 404);
    await call('admin', 'POST', good, {}, 404);
    await sql`insert into care_team_members(patient_id,clinician_id,role) values(${patientId},${clinician.sub},'secondary')`;
    await message('patient', patientId);
    const threadList = await call('clinician', 'GET', 'messages');
    assert.equal(threadList.total, 1);
    assert.equal(threadList.items.length, 1);
    assert.equal(threadList.items[0].unread_count, 2);
    await sql`update messages set created_at=current_timestamp where thread_id=${thread.id}`;
    const sorted = (await call('clinician', 'GET', detail)).messages;
    const mark = (id) => call('clinician', 'POST', detail + '/read', { last_read_message_id: id });
    await mark(sorted.at(-1).id);
    assert.equal((await mark(sorted[0].id)).last_read_message_id, sorted.at(-1).id);
    assert.equal((await call('clinician', 'GET', 'messages')).items[0].unread_count, 0);
    console.log(
      'PASS monotone reads with equal timestamps, multi-role count, admin read-only controls',
    );
    const seen = await call('clinician', 'POST', good, {});
    assert.equal(seen.message.acknowledged_by, clinician.sub);
    assert.equal(
      seen.message.acknowledged_at,
      (await call('clinician', 'POST', good, {})).message.acknowledged_at,
    );
    await sql`update message_threads set status='closed' where id=${thread.id}`;
    await call('clinician', 'POST', good, {}, 404);
    console.log(
      'PASS explicit patient-message receipt, repeat, clinician-authored and closed-thread limits',
    );
    await sql`update care_team_members set unassigned_at=now() where clinician_id=${clinician.sub}`;
    await call('clinician', 'GET', detail, undefined, 404);
    assert.equal((await call('clinician', 'GET', 'messages')).total, 0);
    await call('clinician', 'GET', teamPath + '/takeaway', undefined, 404);
    await call('clinician', 'POST', target, n, 403);
    assert.equal(
      (await call('patient', 'GET', 'pre-visit/current/takeaway')).takeaway.text,
      input.text,
    );
    console.log(
      'PASS unassigned clinician. ' +
        count +
        ' Fastify requests, ' +
        log.length +
        ' audit calls. Synthetic QA only.',
    );
  }
} finally {
  await app.close();
  await closeDb();
}

async function checkDailyEntries(call, jobs) {
  const day = new Date().toISOString().slice(0, 10);
  const initial = {
    entry_date: day,
    check_in_mode: 'heavy_day',
    client_mutation_id: randomUUID(),
    base_revision: 0,
  };
  const post = (payload, status) => call('daily', 'POST', 'daily-entries', payload, status);
  const entry = await post(initial, 201);
  assert.equal(entry.entry_date, day);
  assert.equal(entry.core_complete, false);
  for (const field of ['mood', 'anxiety_score', 'mania_score', 'sleep_hours', 'suicidal_ideation'])
    assert.equal(entry[field], null, field);
  const submit = (id, body) => call('daily', 'PATCH', 'daily-entries/' + id + '/submit', body);
  const save = { client_mutation_id: randomUUID(), base_revision: entry.revision };
  const confirmed = await submit(entry.id, save);
  assert.ok(confirmed.submitted_at);
  assert.deepEqual(await submit(entry.id, save), confirmed);
  const detail = {
    ...initial,
    client_mutation_id: randomUUID(),
    base_revision: confirmed.revision,
    check_in_mode: 'full',
    mood_score: 6,
    anxiety_score: 4,
    sleep_hours: 7.25,
    feeling_codes: ['calm'],
    body_region_codes: ['chest'],
    suicidal_ideation: 0,
    notes: 'A fictional morning.',
  };
  const revised = await post(detail, 201);
  assert.equal(revised.id, entry.id);
  assert.deepEqual(await post(detail, 200), revised);
  const complete = await submit(entry.id, {
    client_mutation_id: randomUUID(),
    base_revision: revised.revision,
  });
  const read = await call('daily', 'GET', 'daily-entries/date/' + day);
  assert.deepEqual(read, complete);
  assert.ok(read.submitted_at);
  for (const field of [
    'sleep_hours',
    'mood_score',
    'anxiety_score',
    'feeling_codes',
    'body_region_codes',
    'suicidal_ideation',
    'notes',
  ])
    assert.deepEqual(read[field], detail[field], field);
  assert.equal(jobs.length, 2);
  console.log('PASS score-free day, full entry, repeat requests and confirmed answers on reload');
}
