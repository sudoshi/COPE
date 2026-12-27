// An optional XCTest pass over the same handlers as the server integration test.
// The fixture supplies authentication and shell data, never the care responses.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { startCheckInFixture } from '../apps/ios/Fixtures/CheckIn.mjs';

export async function testCareIOS({
  app,
  sql,
  call,
  encryptField,
  patientId,
  orgId,
  identities,
  jobs,
}) {
  const teamPath = 'pre-visit/patient/' + patientId;
  const saved = await call('patient', 'PUT', 'pre-visit/current/agenda', {
    items: [
      { id: 'auto-meds', included: true, source: 'auto', text: 'Review medication' },
      { id: 'two', included: true, source: 'patient', text: 'How sleep affects my energy' },
    ],
    shared_with_care_team: true,
    base_revision: 0,
  });
  await call('clinician', 'POST', teamPath + '/acknowledge', { revision: saved.revision });
  await call('clinician', 'POST', teamPath + '/takeaway', {
    text: 'Bring one example of a morning that felt easier to our next visit.',
    client_mutation_id: randomUUID(),
  });
  await call('clinician', 'POST', 'notifications/send-assessment-request', {
    patient_id: patientId,
    scale: 'ISI',
    message: 'Let’s talk about how your nights have been.',
  });
  const currentRequest = async () =>
    (await call('patient', 'GET', 'assessments/pending')).find((x) => x.scale === 'ISI');
  const requestID = (await currentRequest()).request_id;
  assert(requestID);
  const [thread] =
    await sql`INSERT INTO message_threads(organisation_id,patient_id,subject,created_by_type,created_by_id) VALUES(${orgId},${patientId},'Sleep questions','patient',${patientId}) RETURNING id`;
  const note = await encryptField(orgId, 'Can we talk about sleep on Thursday?');
  const [row] =
    await sql`INSERT INTO messages(thread_id,sender_type,sender_id,body_encrypted) VALUES(${thread.id},'patient',${patientId},${note}) RETURNING id`;
  await call(
    'clinician',
    'POST',
    'messages/' + thread.id + '/messages/' + row.id + '/acknowledge',
    {},
  );
  await sql`UPDATE message_threads SET last_message_at=now() WHERE id=${thread.id}`;

  const evidence = new Set();
  const failures = [];
  const patientIds = new Map([
    ['loops@example.invalid', patientId],
    ['reviewed@example.invalid', patientId],
    ['acknowledged@example.invalid', patientId],
    ['heavy@example.invalid', identities.heavy.sub],
    ['lostack@example.invalid', identities.lostack.sub],
  ]);
  const users = new Map(['patient', 'heavy', 'lostack'].map((key) => [identities[key].sub, key]));
  let firstSubmit;
  let scoreFreeId;
  const listener = startCheckInFixture({
    patientIds,
    orgId,
    async inject(id, method, url, body) {
      try {
        const identity = users.get(id);
        assert.ok(identity);
        const path = new URL(url, 'http://localhost').pathname.replace(/\/$/, '');
        const response = await app.inject({
          method,
          url,
          headers: { identity },
          ...(method === 'GET' ? {} : { payload: body }),
        });
        const daily = path.startsWith('/api/v1/daily-entries');
        if (daily && method === 'GET' && response.statusCode === 404) return response;
        assert.ok(response.statusCode >= 200 && response.statusCode < 300, method + ' ' + path);
        const { data } = response.json();
        if (daily && method === 'PATCH') {
          assert.ok(data.submitted_at);
          if (identity === 'heavy' && data.check_in_mode === 'heavy_day') {
            assert.equal(data.core_complete, false);
            for (const key of [
              'mood',
              'anxiety_score',
              'sleep_hours',
              'mania_score',
              'suicidal_ideation',
            ])
              assert.equal(data[key], null, key);
            scoreFreeId = data.id;
            evidence.add('score-free');
          } else {
            assert.equal(data.mood_score, 6);
            assert.equal(data.anxiety_score, 4);
            assert.equal(data.sleep_hours, 7);
            if (identity === 'lostack') {
              assert.equal(data.check_in_mode, 'quick');
              assert.ok(body.client_mutation_id);
              if (!firstSubmit) {
                // Simulate losing the reply after committing, without altering server state.
                firstSubmit = { body, data };
                return null;
              }
              assert.deepEqual({ body, data }, firstSubmit);
              evidence.add('retry');
            } else {
              assert.equal(identity, 'heavy');
              assert.equal(data.id, scoreFreeId);
              assert.equal(data.check_in_mode, 'full');
              assert.equal(data.suicidal_ideation, 1);
              evidence.add('full');
            }
          }
        }
        if (method === 'POST' && path === '/api/v1/assessments') {
          assert.equal(body.scale, 'ISI');
          assert.equal(body.request_id.toLowerCase(), requestID);
          assert.equal(data.request_fulfilled, true);
          assert.equal(data.request_id, undefined);
          assert.equal(await currentRequest(), undefined);
          const [assessment] = await sql`
            SELECT score, item_responses FROM validated_assessments
            WHERE patient_id=${patientId} AND scale='ISI'`;
          assert.equal(assessment.score, 7);
          assert.equal(Object.keys(assessment.item_responses).length, 7);
          evidence.add('submission');
        }
        if (method === 'PUT' && path === '/api/v1/pre-visit/current/agenda') {
          const shared = await call('clinician', 'GET', teamPath);
          assert.equal(shared.acknowledged_at, null);
          assert.deepEqual(
            shared.items.map((item) => item.id),
            ['two'],
          );
          evidence.add('agenda');
        }
        if (method === 'GET') {
          if (path.endsWith('/takeaway') && data.takeaway?.text) evidence.add('takeaway');
          if (
            path.endsWith('/assessments/pending') &&
            data.some((entry) => entry.request_id === requestID)
          )
            evidence.add('request');
          if (
            path.toLowerCase().endsWith('/messages/' + thread.id) &&
            data.messages.some((entry) => entry.acknowledged_at)
          )
            evidence.add('acknowledgement');
        }
        return response;
      } catch (error) {
        console.error('Integration check failed for', method, url.split('?')[0], error.message);
        failures.push(error);
        throw error;
      }
    },
  });
  try {
    await once(listener, 'listening');
    const dir = process.env.WORK;
    await writeFile(dir + '/ready', '');
    const start = Date.now();
    while (!existsSync(dir + '/done')) {
      if (Date.now() - start > 30 * 60_000) throw Error('Timed out waiting for XCTest');
      await wait(200);
    }
    if (failures.length) throw failures[0];
    for (const key of ['heavy', 'lostack']) {
      const rows =
        await sql`SELECT id,submitted_at FROM daily_entries WHERE patient_id=${identities[key].sub}`;
      assert.equal(rows.length, 1);
      assert.ok(rows[0].submitted_at);
      assert.equal(
        jobs.filter((job) => job.data.patientId === identities[key].sub).length,
        key === 'heavy' ? 2 : 1,
      );
    }
    assert.deepEqual([...evidence].sort(), [
      'acknowledgement',
      'agenda',
      'full',
      'request',
      'retry',
      'score-free',
      'submission',
      'takeaway',
    ]);
    console.log(
      'PASS iOS to Fastify and PostgreSQL with fictional accounts.',
      [...evidence].join(', '),
    );
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}
