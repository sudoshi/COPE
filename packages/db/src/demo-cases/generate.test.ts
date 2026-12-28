import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_CASES } from './cases/index.js';
import { generateCase, itemResponses, stableId, validateCase } from './generate.js';

const ANCHOR = new Date('2026-12-28T00:00:00Z');
const NOW = new Date('2026-12-28T23:59:00Z');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('there are ten cases with unique keys, MRNs and names', () => {
  assert.equal(DEMO_CASES.length, 10);
  for (const pick of [
    (c: (typeof DEMO_CASES)[number]) => c.key,
    (c: (typeof DEMO_CASES)[number]) => c.mrn,
    (c: (typeof DEMO_CASES)[number]) => c.patient.lastName,
  ]) {
    assert.equal(new Set(DEMO_CASES.map(pick)).size, 10);
  }
});

test('every case definition validates cleanly', () => {
  assert.deepEqual(DEMO_CASES.flatMap(validateCase), []);
});

test('every patient is an adult', () => {
  for (const demoCase of DEMO_CASES) {
    const age = (ANCHOR.getTime() - new Date(demoCase.patient.dateOfBirth).getTime()) / (365.25 * 86_400_000);
    assert.ok(age >= 18, `${demoCase.key} is ${age.toFixed(1)}`);
  }
});

test('stable ids are UUID-shaped and repeatable', () => {
  assert.match(stableId('a', 1), UUID);
  assert.equal(stableId('a', 1), stableId('a', 1));
  assert.notEqual(stableId('a', 1), stableId('a', 2));
});

test('item responses add up to the scripted score and respect fixed items', () => {
  for (const demoCase of DEMO_CASES) {
    for (const assessment of demoCase.assessments) {
      const items = itemResponses(assessment.scale, assessment.score, demoCase.key, assessment.fixedItems);
      const total = Object.values(items).reduce((sum, value) => sum + value, 0);
      assert.equal(total, assessment.score, `${demoCase.key} ${assessment.scale} day ${assessment.day}`);
      for (const [index, value] of Object.entries(assessment.fixedItems ?? {})) {
        assert.equal(items[`q${Number(index) + 1}`], value);
      }
    }
  }
});

test('C-SSRS positives are cumulative from item 1', () => {
  assert.deepEqual(itemResponses('C-SSRS', 4, 'x'), { q1: 1, q2: 1, q3: 1, q4: 1, q5: 0, q6: 0 });
});

test('generation is deterministic and stays inside database limits', () => {
  for (const demoCase of DEMO_CASES) {
    const first = generateCase(demoCase, ANCHOR, NOW);
    assert.deepEqual(generateCase(demoCase, ANCHOR, NOW), first);

    const dates = first.dailyEntries.map((entry) => entry.entry_date);
    assert.equal(new Set(dates).size, dates.length, `${demoCase.key} has duplicate check-in dates`);

    for (const entry of first.dailyEntries) {
      for (const value of [entry.mood, entry.coping, entry.anxiety_score, entry.stress_score,
        entry.energy_score, entry.cognitive_score, entry.anhedonia_score, entry.mania_score]) {
        assert.ok(value === null || (value >= 1 && value <= 10));
      }
      for (const value of [entry.social_score, entry.appetite_score]) {
        assert.ok(value === null || (value >= 1 && value <= 5));
      }
      assert.ok(new Date(entry.submitted_at).getTime() <= NOW.getTime());
    }
    for (const sleep of first.sleepLogs) {
      assert.ok([0, 15, 30, 45].includes(sleep.minutes));
      assert.equal(sleep.hours * 60 + sleep.minutes, sleep.total_minutes);
    }
    const perMedDay = first.adherenceLogs.map((log) => `${log.patient_medication_id}|${log.entry_date}`);
    assert.equal(new Set(perMedDay).size, perMedDay.length);
  }
});

test('scripted stories hold: crisis, disengagement and relapse are visible in the rows', () => {
  const byKey = new Map(DEMO_CASES.map((demoCase) => [demoCase.key, generateCase(demoCase, ANCHOR, NOW)]));

  const bell = byKey.get('case-04-bell')!;
  assert.equal(bell.dailyEntries.filter((entry) => entry.suicidal_ideation === 2).length, 3);

  const hanley = byKey.get('case-06-hanley')!;
  const lastHanley = hanley.dailyEntries.at(-1)!.entry_date;
  assert.ok(lastHanley <= '2026-12-12', `Hanley last checked in ${lastHanley}`);
  assert.equal(hanley.currentStreak, 0);

  const ellis = byKey.get('case-09-ellis')!;
  const relapse = ellis.dailyEntries.filter((entry) =>
    entry.entry_date >= '2026-11-09' && entry.entry_date <= '2026-11-14' && entry.substance_use === 'alcohol');
  const after = ellis.dailyEntries.filter((entry) =>
    entry.entry_date > '2026-11-15' && entry.substance_use === 'alcohol');
  assert.ok(relapse.length >= 2);
  assert.equal(after.length, 0);
});
