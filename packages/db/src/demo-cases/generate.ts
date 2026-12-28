// =============================================================================
// COPE — Reference clinical cases: deterministic row generator
//
// Pure functions only: a case definition plus an anchor date always expands to
// the same rows with the same ids, so the seeder can be re-run at any time and
// only ever adds the days that have passed since the last run.
// =============================================================================

import { createHash } from 'node:crypto';
import type { CaseMedication, DemoCase, Level, Phase, Scale } from './types.js';

// ---------------------------------------------------------------------------
// Deterministic ids and randomness
// ---------------------------------------------------------------------------

const NAMESPACE = 'cope-reference-cases-v1';

/** RFC 4122 version-5-shaped UUID derived from a stable key. */
export function stableId(...parts: readonly (string | number)[]): string {
  const hex = createHash('sha1').update([NAMESPACE, ...parts].join('|')).digest('hex');
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** Uniform number in [0, 1) that depends only on the key. */
export function rand(...parts: readonly (string | number)[]): number {
  const hex = createHash('sha1').update(parts.join('|')).digest('hex');
  return parseInt(hex.slice(0, 12), 16) / 0x1000000000000;
}

/** Standard normal deviate (Box–Muller) that depends only on the key. */
function gauss(...parts: readonly (string | number)[]): number {
  const u = Math.max(rand(...parts, 'u'), 1e-9);
  const v = rand(...parts, 'v');
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));
const clampInt = (value: number, lo: number, hi: number): number => clamp(Math.round(value), lo, hi);

function levelAt(level: Level, phase: Phase, day: number): number {
  if (typeof level === 'number') return level;
  const span = phase.toDay - phase.fromDay;
  const t = span === 0 ? 1 : (day - phase.fromDay) / span;
  return level[0] + (level[1] - level[0]) * t;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
/** Demo patients are in US Eastern time; a fixed offset keeps output stable. */
const LOCAL_OFFSET = '-05:00';

export function dateForDay(anchor: Date, day: number): string {
  const utcMidnight = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
  return new Date(utcMidnight + day * DAY_MS).toISOString().slice(0, 10);
}

export function timestampFor(anchor: Date, day: number, hour: number, minute: number): string {
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return new Date(`${dateForDay(anchor, day)}T${hh}:${mm}:00${LOCAL_OFFSET}`).toISOString();
}

// ---------------------------------------------------------------------------
// Instrument item responses
// ---------------------------------------------------------------------------

const SCALE_SHAPE: Record<Scale, { items: number; max: number; loinc: string | null }> = {
  'PHQ-9': { items: 9, max: 3, loinc: '44261-6' },
  'GAD-7': { items: 7, max: 3, loinc: '69737-5' },
  ASRM: { items: 5, max: 4, loinc: '48671-7' },
  ISI: { items: 7, max: 4, loinc: null },
  'C-SSRS': { items: 6, max: 1, loinc: '93245-9' },
  WHODAS: { items: 12, max: 4, loinc: null },
};

export const loincFor = (scale: Scale): string | null => SCALE_SHAPE[scale].loinc;

/**
 * Item answers that add up to the scripted total. Fixed items keep their value;
 * the remainder is spread across the other items in a stable pseudo-random
 * order. The C-SSRS screen is cumulative (a positive item implies the milder
 * ones before it), so its positives are filled from item 1 upward.
 */
export function itemResponses(
  scale: Scale,
  total: number,
  seed: string,
  fixed: Readonly<Record<number, number>> = {},
): Record<string, number> {
  const { items, max } = SCALE_SHAPE[scale];
  const values: number[] = Array.from({ length: items }, () => 0);
  for (const [index, value] of Object.entries(fixed)) values[Number(index)] = value;

  let remaining = total - values.reduce((sum, value) => sum + value, 0);
  if (remaining < 0) throw new Error(`${scale} ${seed}: fixed items exceed total ${total}`);

  const free = Array.from({ length: items }, (_, index) => index).filter((index) => !(index in fixed));
  const order =
    scale === 'C-SSRS' ? free : [...free].sort((a, b) => rand(seed, scale, a) - rand(seed, scale, b));

  while (remaining > 0) {
    let placed = false;
    for (const index of order) {
      if (remaining === 0) break;
      if (values[index]! < max) {
        values[index] = values[index]! + 1;
        remaining -= 1;
        placed = true;
      }
    }
    if (!placed) throw new Error(`${scale} ${seed}: total ${total} exceeds scale maximum`);
  }

  return Object.fromEntries(values.map((value, index) => [`q${index + 1}`, value]));
}

// ---------------------------------------------------------------------------
// Row shapes
// ---------------------------------------------------------------------------

export interface DailyEntryRow {
  id: string;
  patient_id: string;
  entry_date: string;
  mood: number | null;
  coping: number | null;
  completion_pct: number;
  core_complete: boolean;
  started_at: string;
  last_saved_at: string;
  submitted_at: string;
  device_platform: string;
  app_version: string;
  created_at: string;
  mania_score: number | null;
  racing_thoughts: boolean | null;
  decreased_sleep_need: boolean | null;
  anhedonia_score: number | null;
  anxiety_score: number | null;
  somatic_anxiety: boolean | null;
  suicidal_ideation: number | null;
  substance_use: string | null;
  substance_quantity: number | null;
  social_score: number | null;
  social_avoidance: boolean | null;
  cognitive_score: number | null;
  brain_fog: boolean | null;
  appetite_score: number | null;
  stress_score: number | null;
  energy_score: number | null;
  life_event_note: string | null;
  check_in_mode: string;
}

export interface SleepRow {
  id: string; daily_entry_id: string; patient_id: string; entry_date: string;
  hours: number; minutes: number; total_minutes: number; quality: number;
  sleep_onset_mins: number; sleep_wakeups: number; sleep_rested: number; created_at: string;
}

export interface ExerciseRow {
  id: string; daily_entry_id: string; patient_id: string; entry_date: string;
  duration_minutes: number; exercise_type: string; created_at: string;
}

export interface AdherenceRow {
  id: string; daily_entry_id: string; patient_id: string; patient_medication_id: string;
  entry_date: string; taken: boolean; taken_at: string | null; created_at: string;
}

export interface NamedLogRow {
  id: string; daily_entry_id: string; patient_id: string; entry_date: string;
  name: string; level: number; created_at: string;
}

export interface JournalRow {
  id: string; daily_entry_id: string; patient_id: string; entry_date: string; body: string;
  body_format: string; word_count: number; input_method: string; shared_with_clinician: boolean;
  shared_at: string | null; is_encrypted: boolean; created_at: string;
}

export interface GeneratedCase {
  patientId: string;
  dailyEntries: DailyEntryRow[];
  sleepLogs: SleepRow[];
  exerciseLogs: ExerciseRow[];
  adherenceLogs: AdherenceRow[];
  symptomLogs: NamedLogRow[];
  triggerLogs: NamedLogRow[];
  journalEntries: JournalRow[];
  currentStreak: number;
  longestStreak: number;
  lastCheckinAt: string | null;
}

// ---------------------------------------------------------------------------
// Expansion
// ---------------------------------------------------------------------------

const EXERCISE_TYPES = ['walk', 'run', 'yoga', 'strength', 'cycling', 'swim'] as const;
const APP_VERSION = '0.2.4';

export const patientIdFor = (demoCase: DemoCase): string => stableId(demoCase.key, 'patient');
export const medicationIdFor = (demoCase: DemoCase, med: CaseMedication): string =>
  stableId(demoCase.key, 'medication', med.key);

function adherenceAt(med: CaseMedication, day: number): number {
  let p = 1;
  for (const step of med.adherence) if (day >= step.fromDay) p = step.p;
  return p;
}

function phaseFor(demoCase: DemoCase, day: number): Phase | undefined {
  return demoCase.phases.find((phase) => day >= phase.fromDay && day <= phase.toDay);
}

/**
 * Expand a case into daily rows from its first phase up to the anchor day.
 * `now` bounds today's check-in so that no row is ever timestamped in the future.
 */
export function generateCase(demoCase: DemoCase, anchor: Date, now: Date = anchor): GeneratedCase {
  const key = demoCase.key;
  const patientId = patientIdFor(demoCase);
  const out: GeneratedCase = {
    patientId, dailyEntries: [], sleepLogs: [], exerciseLogs: [], adherenceLogs: [],
    symptomLogs: [], triggerLogs: [], journalEntries: [],
    currentStreak: 0, longestStreak: 0, lastCheckinAt: null,
  };

  const journalByDay = new Map(demoCase.journal.map((entry) => [entry.day, entry]));
  const eventByDay = new Map(demoCase.lifeEvents.map((event) => [event.day, event.note]));
  const siByDay = new Map((demoCase.suicidalIdeation ?? []).map((si) => [si.day, si.level]));
  const firstDay = Math.min(...demoCase.phases.map((phase) => phase.fromDay));

  // Day-to-day carry-over so that a bad day tends to be followed by another.
  let carry = 0;
  let streak = 0;

  for (let day = firstDay; day <= 0; day += 1) {
    const phase = phaseFor(demoCase, day);
    if (!phase) throw new Error(`${key}: no phase covers day ${day}`);

    const scripted = journalByDay.has(day) || eventByDay.has(day) || siByDay.has(day);
    const checksIn = scripted || rand(key, day, 'checkin') < levelAt(phase.checkInRate, phase, day);

    const hour = 7 + Math.floor(rand(key, day, 'hour') * 14);
    const minute = Math.floor(rand(key, day, 'minute') * 60);
    const submittedAt = timestampFor(anchor, day, hour, minute);
    const inFuture = new Date(submittedAt).getTime() > now.getTime();

    if (!checksIn || inFuture) {
      if (!inFuture) {
        streak = 0;
        out.currentStreak = 0;
      }
      continue;
    }

    streak += 1;
    out.longestStreak = Math.max(out.longestStreak, streak);
    out.currentStreak = streak;
    out.lastCheckinAt = submittedAt;

    carry = 0.55 * carry + 0.8 * gauss(key, day, 'carry');
    const wobble = (name: string, scale = 1): number => carry * scale + 0.6 * gauss(key, day, name);

    const entryDate = dateForDay(anchor, day);
    const entryId = stableId(key, 'daily', entryDate);
    const mood = clampInt(levelAt(phase.mood, phase, day) + wobble('mood'), 1, 10);
    const heavyDay = mood <= 2 && !scripted && rand(key, day, 'heavy') < 0.45;
    const quick = !heavyDay && rand(key, day, 'quick') < 0.25;
    const mode = heavyDay ? 'heavy_day' : quick ? 'quick' : 'full';
    const full = mode === 'full';

    const anxiety = clampInt(levelAt(phase.anxiety, phase, day) - wobble('anxiety', 0.8), 1, 10);
    const social = clampInt(levelAt(phase.social, phase, day) + wobble('social', 0.4), 1, 5);
    const cognitive = clampInt(levelAt(phase.cognitive, phase, day) + wobble('cognitive', 0.7), 1, 10);
    const mania = phase.mania === undefined
      ? null
      : clampInt(levelAt(phase.mania, phase, day) + 0.7 * gauss(key, day, 'mania'), 1, 10);

    const sleepMinutesRaw = levelAt(phase.sleepHours, phase, day) * 60 + 45 * gauss(key, day, 'sleep') + carry * 15;
    const sleepMinutes = clamp(Math.round(sleepMinutesRaw / 15) * 15, 120, 660);

    const substance = phase.substance;
    const usedSubstance =
      substance !== undefined && rand(key, day, 'substance') < levelAt(substance.rate, phase, day);
    const quantity = substance
      ? substance.quantity[0] +
        Math.floor(rand(key, day, 'quantity') * (substance.quantity[1] - substance.quantity[0] + 1))
      : null;

    out.dailyEntries.push({
      id: entryId,
      patient_id: patientId,
      entry_date: entryDate,
      mood: heavyDay ? null : mood,
      coping: heavyDay ? null : clampInt(levelAt(phase.coping, phase, day) + wobble('coping'), 1, 10),
      completion_pct: heavyDay ? 40 : quick ? 60 : 100,
      core_complete: true,
      started_at: new Date(new Date(submittedAt).getTime() - 4 * 60_000).toISOString(),
      last_saved_at: submittedAt,
      submitted_at: submittedAt,
      device_platform: demoCase.patient.platform,
      app_version: APP_VERSION,
      created_at: submittedAt,
      mania_score: full ? mania : null,
      racing_thoughts: full && mania !== null ? mania >= 6 : null,
      decreased_sleep_need: full && mania !== null ? mania >= 6 && sleepMinutes <= 330 : null,
      anhedonia_score: full ? clampInt(levelAt(phase.anhedonia, phase, day) - wobble('anhedonia', 0.8), 1, 10) : null,
      anxiety_score: heavyDay ? null : anxiety,
      somatic_anxiety: full ? anxiety >= 7 : null,
      suicidal_ideation: siByDay.get(day) ?? (full ? 0 : null),
      substance_use: full && substance ? (usedSubstance ? substance.kind : 'none') : null,
      substance_quantity: full && usedSubstance ? quantity : null,
      social_score: full ? social : null,
      social_avoidance: full ? social <= 2 : null,
      cognitive_score: full ? cognitive : null,
      brain_fog: full ? cognitive <= 4 : null,
      appetite_score: full ? clampInt(levelAt(phase.appetite, phase, day) + 0.5 * gauss(key, day, 'appetite'), 1, 5) : null,
      stress_score: full ? clampInt(levelAt(phase.stress, phase, day) - wobble('stress', 0.7), 1, 10) : null,
      energy_score: heavyDay ? null : clampInt(levelAt(phase.energy, phase, day) + wobble('energy'), 1, 10),
      life_event_note: eventByDay.get(day) ?? null,
      check_in_mode: mode,
    });

    if (!heavyDay) {
      const quality = clampInt(levelAt(phase.sleepQuality, phase, day) + wobble('sleepq', 0.6), 1, 10);
      out.sleepLogs.push({
        id: stableId(key, 'sleep', entryDate),
        daily_entry_id: entryId,
        patient_id: patientId,
        entry_date: entryDate,
        hours: Math.floor(sleepMinutes / 60),
        minutes: sleepMinutes % 60,
        total_minutes: sleepMinutes,
        quality,
        sleep_onset_mins: clampInt(levelAt(phase.sleepOnsetMins ?? 20, phase, day) + 12 * gauss(key, day, 'onset'), 0, 180),
        sleep_wakeups: clampInt(levelAt(phase.sleepWakeups ?? 1, phase, day) + 0.8 * gauss(key, day, 'wake'), 0, 8),
        sleep_rested: clampInt(quality / 2, 1, 5),
        created_at: submittedAt,
      });
    }

    if (full && rand(key, day, 'exercise') < levelAt(phase.exerciseRate ?? 0, phase, day)) {
      out.exerciseLogs.push({
        id: stableId(key, 'exercise', entryDate),
        daily_entry_id: entryId,
        patient_id: patientId,
        entry_date: entryDate,
        duration_minutes: 15 + 5 * Math.floor(rand(key, day, 'exmin') * 10),
        exercise_type: EXERCISE_TYPES[Math.floor(rand(key, day, 'extype') * EXERCISE_TYPES.length)]!,
        created_at: submittedAt,
      });
    }

    for (const med of demoCase.medications) {
      const active = day >= med.startDay && (med.stopDay === undefined || day < med.stopDay);
      if (!active || med.frequency === 'as_needed' || med.logged === false) continue;
      const taken = rand(key, day, 'med', med.key) < adherenceAt(med, day);
      out.adherenceLogs.push({
        id: stableId(key, 'adherence', med.key, entryDate),
        daily_entry_id: entryId,
        patient_id: patientId,
        patient_medication_id: medicationIdFor(demoCase, med),
        entry_date: entryDate,
        taken,
        taken_at: taken ? submittedAt : null,
        created_at: submittedAt,
      });
    }

    if (full) {
      for (const symptom of phase.symptoms ?? []) {
        if (rand(key, day, 'symptom', symptom.name) >= symptom.rate) continue;
        const [lo, hi] = symptom.intensity;
        out.symptomLogs.push({
          id: stableId(key, 'symptom', symptom.name, entryDate),
          daily_entry_id: entryId, patient_id: patientId, entry_date: entryDate,
          name: symptom.name,
          level: lo + Math.floor(rand(key, day, 'symint', symptom.name) * (hi - lo + 1)),
          created_at: submittedAt,
        });
      }
      for (const trigger of phase.triggers ?? []) {
        if (rand(key, day, 'trigger', trigger.name) >= trigger.rate) continue;
        const [lo, hi] = trigger.severity;
        out.triggerLogs.push({
          id: stableId(key, 'trigger', trigger.name, entryDate),
          daily_entry_id: entryId, patient_id: patientId, entry_date: entryDate,
          name: trigger.name,
          level: lo + Math.floor(rand(key, day, 'trgsev', trigger.name) * (hi - lo + 1)),
          created_at: submittedAt,
        });
      }
    }

    const journal = journalByDay.get(day);
    if (journal) {
      out.journalEntries.push({
        id: stableId(key, 'journal', entryDate),
        daily_entry_id: entryId,
        patient_id: patientId,
        entry_date: entryDate,
        body: journal.body,
        body_format: 'plain',
        word_count: journal.body.trim().split(/\s+/).length,
        input_method: 'keyboard',
        shared_with_clinician: journal.shared,
        shared_at: journal.shared ? submittedAt : null,
        is_encrypted: false,
        created_at: submittedAt,
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Definition checks (run by the seeder and by the tests)
// ---------------------------------------------------------------------------

const SCALE_MAX: Record<Scale, number> = {
  'PHQ-9': 27, 'GAD-7': 21, ASRM: 20, ISI: 28, 'C-SSRS': 6, WHODAS: 48,
};

/** Problems that would make a case definition unsafe or impossible to seed. */
export function validateCase(demoCase: DemoCase): string[] {
  const problems: string[] = [];
  const say = (message: string): void => { problems.push(`${demoCase.key}: ${message}`); };

  const phases = [...demoCase.phases].sort((a, b) => a.fromDay - b.fromDay);
  if (phases.length === 0) say('has no phases');
  phases.forEach((phase, index) => {
    if (phase.toDay < phase.fromDay) say(`phase "${phase.label}" ends before it starts`);
    const next = phases[index + 1];
    if (next && next.fromDay !== phase.toDay + 1) say(`gap or overlap after phase "${phase.label}"`);
  });
  if (phases.at(-1)?.toDay !== 0) say('last phase must end at day 0');
  const firstDay = phases[0]?.fromDay ?? 0;

  for (const assessment of demoCase.assessments) {
    if (assessment.score < 0 || assessment.score > SCALE_MAX[assessment.scale]) {
      say(`${assessment.scale} score ${assessment.score} on day ${assessment.day} is out of range`);
    }
    if (assessment.day > 0) say(`${assessment.scale} on day ${assessment.day} is in the future`);
    try {
      itemResponses(assessment.scale, assessment.score, demoCase.key, assessment.fixedItems);
    } catch (error) {
      say(error instanceof Error ? error.message : String(error));
    }
  }

  if (demoCase.careTeam.filter((member) => member.role === 'primary').length !== 1) {
    say('needs exactly one primary care-team member');
  }
  if (demoCase.diagnoses.filter((diagnosis) => diagnosis.primary).length !== 1) {
    say('needs exactly one primary diagnosis');
  }
  for (const med of demoCase.medications) {
    if (med.stopDay !== undefined && med.stopDay <= med.startDay) say(`medication ${med.key} stops before it starts`);
  }
  for (const entry of [...demoCase.journal, ...demoCase.lifeEvents, ...(demoCase.suicidalIdeation ?? [])]) {
    if (entry.day > 0 || entry.day < firstDay) say(`scripted daily item on day ${entry.day} is outside the tracked period`);
  }
  for (const note of demoCase.notes) if (note.day > 0) say(`note on day ${note.day} is in the future`);
  for (const appointment of demoCase.appointments) {
    const past = appointment.day < 0;
    const settled = ['attended', 'dna', 'cancelled', 'rescheduled'].includes(appointment.status);
    if (past !== settled) say(`appointment on day ${appointment.day} has status ${appointment.status}`);
  }
  return problems;
}
