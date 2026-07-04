// =============================================================================
// COPE API — Research export de-identification tests
// The NDJSON/CSV research export claims HIPAA Safe Harbour: no raw ids, no
// DOB, dates coarser than year come only from per-person SHIFTED dates, and
// no free text (category 18). deidentifyResearchRow is the single mapper.
// =============================================================================

import { describe, it, expect, vi } from 'vitest';

vi.mock('@cope/db', () => ({ sql: Object.assign(vi.fn(), { unsafe: (s: string) => s }) }));
vi.mock('../../workers/queue-factory.js', () => ({
  createQueue: vi.fn(() => ({ add: vi.fn(), on: vi.fn() })),
}));
vi.mock('../../workers/rules-engine.js', () => ({ connection: {} }));
vi.mock('../../workers/omop-export-worker.js', () => ({
  omopExportQueue: { add: vi.fn() },
}));
vi.mock('../../services/storage.js', () => ({
  saveObject: vi.fn(),
  createSignedUrl: vi.fn(() => 'signed'),
}));

import { deidentifyResearchRow, type PatientExportRow } from './index.js';
import { dateShiftDays, pseudonymise } from '../../services/omopExporter.js';

const PATIENT_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const row = (overrides: Partial<PatientExportRow> = {}): PatientExportRow => ({
  id: PATIENT_ID,
  date_of_birth: '1984-03-17',
  gender: 'female',
  state: null,
  risk_level: 'moderate',
  entry_date: '2026-06-15',
  mood: 6,
  coping: 5,
  sleep_hours: 7.5,
  sleep_quality: 4,
  exercise_minutes: 30,
  anxiety_score: 3,
  mania_score: null,
  anhedonia_score: 2,
  suicidal_ideation: 0,
  ...overrides,
});

describe('deidentifyResearchRow', () => {
  it('emits only the whitelisted keys — no raw id, DOB, exact date, or free text', () => {
    const out = deidentifyResearchRow(row());
    expect(Object.keys(out).sort()).toEqual(
      [
        'pseudonym_id', 'age_band', 'gender', 'state', 'entry_date_month',
        'mood', 'coping', 'sleep_hours', 'sleep_quality', 'exercise_minutes',
        'anxiety_score', 'mania_score', 'anhedonia_score', 'suicidal_ideation',
        'risk_level',
      ].sort(),
    );
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain(PATIENT_ID);
    expect(serialized).not.toContain('1984');
    expect(out).not.toHaveProperty('primary_concern');
  });

  it('uses the shared pseudonym (same patient → same pseudonym as OMOP)', () => {
    expect(deidentifyResearchRow(row()).pseudonym_id).toBe(pseudonymise(PATIENT_ID));
  });

  it('derives entry_date_month from the per-person SHIFTED date', () => {
    const offset = dateShiftDays(PATIENT_ID);
    const shifted = new Date('2026-06-15T00:00:00Z');
    shifted.setUTCDate(shifted.getUTCDate() + offset);
    const out = deidentifyResearchRow(row());
    expect(out.entry_date_month).toBe(shifted.toISOString().slice(0, 7));
    // Same person, same offset — a second row 60 days later shifts identically.
    const later = deidentifyResearchRow(row({ entry_date: '2026-08-14' }));
    const shiftedLater = new Date('2026-08-14T00:00:00Z');
    shiftedLater.setUTCDate(shiftedLater.getUTCDate() + offset);
    expect(later.entry_date_month).toBe(shiftedLater.toISOString().slice(0, 7));
  });

  it('is deterministic across calls', () => {
    expect(deidentifyResearchRow(row())).toEqual(deidentifyResearchRow(row()));
  });

  it('different patients get different pseudonyms', () => {
    const other = deidentifyResearchRow(row({ id: 'f46cc7e7-163a-4291-acc3-148044a5b232' }));
    expect(other.pseudonym_id).not.toBe(deidentifyResearchRow(row()).pseudonym_id);
  });
});
