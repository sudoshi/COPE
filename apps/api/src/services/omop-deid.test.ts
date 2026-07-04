// =============================================================================
// COPE API — OMOP exporter de-identification tests (HIPAA Safe Harbor)
//
// The exporter's mappers are pure functions; these tests salt input rows with
// values from all 18 Safe Harbor identifier categories that could plausibly
// ride along on a DB row, then verify the export output either strips them or
// — structurally — never selects them: every exported row must contain ONLY
// the whitelisted keys for its OMOP table.
//
// Category 3 (dates): service dates are SHIFTED by a per-person deterministic
// ±182-day offset (dateShiftDays). The 'date shifting' block below pins the
// scheme's contract: same-person intervals preserved, cross-person offsets
// differ, shifted != raw, deterministic across runs.
// =============================================================================

import { describe, it, expect } from 'vitest';
import {
  pseudonymise,
  dateShiftDays,
  makeOmopId,
  mapPerson,
  mapObservationPeriod,
  mapDailyEntryMeasurements,
  mapAssessmentMeasurement,
  mapDailyEntryObservations,
  mapDrugExposure,
  mapConditionOccurrence,
  mapVisitOccurrence,
  mapPassiveHealthMeasurements,
  mapDeviceExposure,
  mapJournalNote,
  toTsvRow,
  tsvHeader,
  OMOP_TABLE_NAMES,
  type PatientRow,
  type DailyEntryRow,
  type AssessmentRow,
  type MedicationRow,
  type DiagnosisRow,
  type AppointmentRow,
  type PassiveHealthRow,
  type JournalEntryRow,
} from './omopExporter.js';

// ---------------------------------------------------------------------------
// Fixtures — salted with the 18 HIPAA Safe Harbor identifier categories
// (values chosen so they cannot appear by coincidence in derived ids/dates)
// ---------------------------------------------------------------------------

const PATIENT_UUID = '9b2fbb47-3c11-4d24-9d3b-6f1e8a7c5d21';
const PERSON_ID = 77;

const PHI_SALT = {
  first_name: 'Alicia',                                //  1. names
  last_name: 'Zimmerman-Reyes',
  preferred_name: 'Ali Z',
  address_line1: '742 Evergreen Terrace',              //  2. geography < state
  city: 'Springfield',
  county: 'Clark County',
  zip: 'ZIP-08540',
  phone: 'TEL-555-0182',                               //  4. phone
  fax: 'FAX-555-0183',                                 //  5. fax
  email: 'alicia.zr@example.com',                      //  6. email
  ssn: 'SSN-219-09-9999',                              //  7. SSN
  mrn: 'MRN-000431',                                   //  8. medical record number
  health_plan_id: 'PLAN-BCBS-4432199',                 //  9. health plan beneficiary
  account_number: 'ACCT-99120',                        // 10. account numbers
  license_number: 'LIC-D1234567',                      // 11. certificate/license
  vehicle_vin: 'VIN-1HGBH41JXMN109186',                // 12. vehicle identifiers
  device_serial: 'DEV-FITBIT-SN88231',                 // 13. device identifiers
  web_url: 'https://alicia-blog.example.com',          // 14. URLs
  ip_address: 'IP-203.0.113.7',                        // 15. IP addresses
  biometric_template: 'BIO-FP-ab12cd34',               // 16. biometric identifiers
  photo_url: 'https://cdn.example.com/faces/az.jpg',   // 17. photographs
  emergency_contact: 'Sister: Rosa Reyes TEL-555-0190', // 18. other unique identifying
} as const;
// Category 3 (dates) is asserted separately — see the 'date shifting' block:
// every exported service date moves by the person's deterministic offset.

// Fixture offsets, precomputed from FNV-1a('<uuid>:dateshift') % 365 - 182.
// PATIENT_UUID shifts by -36 days; OTHER_UUID by -104 days (distinct, nonzero).
const OTHER_UUID = '00000000-1111-4222-8333-444444444444';
const FIXTURE_SHIFT = -36;

/** Assert no salted identifier value survives anywhere in the mapped output. */
function expectNoPhi(output: unknown): void {
  const serialized = JSON.stringify(output);
  for (const [category, value] of Object.entries(PHI_SALT)) {
    expect(serialized, `leaks PHI category '${category}'`).not.toContain(value);
  }
  // The raw patient UUID is itself a record identifier — only the FNV-1a
  // pseudonym may appear.
  expect(serialized).not.toContain(PATIENT_UUID);
}

const basePatient: PatientRow = {
  id: PATIENT_UUID,
  omop_person_id: PERSON_ID,
  date_of_birth: '1984-03-17',
  gender: 'female',
  state: 'NJ',
  updated_at: '2026-06-01T12:00:00Z',
};
// Salt every fixture with all categories — a correct exporter never selects
// them, so extra keys must never reach the output.
const patient = { ...basePatient, ...PHI_SALT } as PatientRow;

const dailyEntry = {
  id: 'aaaa1111-2222-4333-8444-555566667777',
  patient_id: PATIENT_UUID,
  entry_date: '2026-05-20',
  mood: 6,
  sleep_hours: 7.5,
  exercise_minutes: 20,
  sleep_quality: 4,
  anxiety_score: 3,
  mania_score: null,
  coping: null,
  anhedonia_score: null,
  stress_score: 5,
  cognitive_score: null,
  appetite_score: null,
  social_score: null,
  suicidal_ideation: 1,
  substance_use: true,
  racing_thoughts: false,
  decreased_sleep_need: null,
  updated_at: '2026-05-20T21:00:00Z',
  notes: `Free-text note mentioning ${PHI_SALT.first_name} and ${PHI_SALT.phone}`,
  life_event_note: `Fired from job at ${PHI_SALT.address_line1}`,
  ...PHI_SALT,
} as DailyEntryRow;

// ---------------------------------------------------------------------------
// Whitelisted key sets per OMOP table (structural de-identification contract)
// ---------------------------------------------------------------------------

const PERSON_KEYS = [
  'person_id', 'gender_concept_id', 'year_of_birth', 'month_of_birth', 'day_of_birth',
  'birth_datetime', 'race_concept_id', 'ethnicity_concept_id', 'location_id', 'provider_id',
  'care_site_id', 'person_source_value', 'gender_source_value', 'gender_source_concept_id',
  'race_source_value', 'race_source_concept_id', 'ethnicity_source_value',
  'ethnicity_source_concept_id',
];

const MEASUREMENT_KEYS = [
  'measurement_id', 'person_id', 'measurement_concept_id', 'measurement_date',
  'measurement_datetime', 'measurement_time', 'measurement_type_concept_id',
  'operator_concept_id', 'value_as_number', 'value_as_concept_id', 'unit_concept_id',
  'range_low', 'range_high', 'provider_id', 'visit_occurrence_id', 'visit_detail_id',
  'measurement_source_value', 'measurement_source_concept_id', 'unit_source_value',
  'unit_source_concept_id', 'value_source_value', 'measurement_event_id',
  'meas_event_field_concept_id',
];

const OBSERVATION_KEYS = [
  'observation_id', 'person_id', 'observation_concept_id', 'observation_date',
  'observation_datetime', 'observation_type_concept_id', 'value_as_number', 'value_as_string',
  'value_as_concept_id', 'qualifier_concept_id', 'unit_concept_id', 'provider_id',
  'visit_occurrence_id', 'visit_detail_id', 'observation_source_value',
  'observation_source_concept_id', 'unit_source_value', 'qualifier_source_value',
  'value_source_value', 'observation_event_id', 'obs_event_field_concept_id',
];

const DRUG_EXPOSURE_KEYS = [
  'drug_exposure_id', 'person_id', 'drug_concept_id', 'drug_exposure_start_date',
  'drug_exposure_start_datetime', 'drug_exposure_end_date', 'drug_exposure_end_datetime',
  'verbatim_end_date', 'drug_type_concept_id', 'stop_reason', 'refills', 'quantity',
  'days_supply', 'sig', 'route_concept_id', 'lot_number', 'provider_id',
  'visit_occurrence_id', 'visit_detail_id', 'drug_source_value', 'drug_source_concept_id',
  'route_source_value', 'dose_unit_source_value',
];

const CONDITION_KEYS = [
  'condition_occurrence_id', 'person_id', 'condition_concept_id', 'condition_start_date',
  'condition_start_datetime', 'condition_end_date', 'condition_end_datetime',
  'condition_type_concept_id', 'condition_status_concept_id', 'stop_reason', 'provider_id',
  'visit_occurrence_id', 'visit_detail_id', 'condition_source_value',
  'condition_source_concept_id', 'condition_status_source_value',
];

const VISIT_KEYS = [
  'visit_occurrence_id', 'person_id', 'visit_concept_id', 'visit_start_date',
  'visit_start_datetime', 'visit_end_date', 'visit_end_datetime', 'visit_type_concept_id',
  'provider_id', 'care_site_id', 'visit_source_value', 'visit_source_concept_id',
  'admitted_from_concept_id', 'admitted_from_source_value', 'discharged_to_concept_id',
  'discharged_to_source_value', 'preceding_visit_occurrence_id',
];

const DEVICE_KEYS = [
  'device_exposure_id', 'person_id', 'device_concept_id', 'device_exposure_start_date',
  'device_exposure_start_datetime', 'device_exposure_end_date', 'device_exposure_end_datetime',
  'device_type_concept_id', 'unique_device_id', 'production_id', 'quantity', 'provider_id',
  'visit_occurrence_id', 'visit_detail_id', 'device_source_value', 'device_source_concept_id',
  'unit_concept_id', 'unit_source_value', 'unit_source_concept_id',
];

const NOTE_KEYS = [
  'note_id', 'person_id', 'note_date', 'note_datetime', 'note_type_concept_id',
  'note_class_concept_id', 'note_title', 'note_text', 'encoding_concept_id',
  'language_concept_id', 'provider_id', 'visit_occurrence_id', 'visit_detail_id',
  'note_source_value', 'note_event_id', 'note_event_field_concept_id',
];

const OBSERVATION_PERIOD_KEYS = [
  'observation_period_id', 'person_id', 'observation_period_start_date',
  'observation_period_end_date', 'period_type_concept_id',
];

// ---------------------------------------------------------------------------
// Pseudonymisation & deterministic id generation
// ---------------------------------------------------------------------------

describe('pseudonymise', () => {
  it('produces a deterministic P-prefixed 8-hex-digit pseudonym', () => {
    const p = pseudonymise(PATIENT_UUID);
    expect(p).toMatch(/^P[0-9A-F]{8}$/);
    expect(pseudonymise(PATIENT_UUID)).toBe(p); // stable across exports
  });

  it('never echoes any fragment of the source id and differs across patients', () => {
    const p = pseudonymise(PATIENT_UUID);
    expect(PATIENT_UUID.toUpperCase()).not.toContain(p.slice(1));
    expect(pseudonymise(OTHER_UUID)).not.toBe(p);
  });
});

describe('dateShiftDays', () => {
  it('derives a deterministic offset in [-182, 182] from the raw patient uuid', () => {
    const offset = dateShiftDays(PATIENT_UUID);
    expect(offset).toBe(dateShiftDays(PATIENT_UUID)); // stable across calls/exports
    expect(offset).toBeGreaterThanOrEqual(-182);
    expect(offset).toBeLessThanOrEqual(182);
    // Fixture sanity: the offset is nonzero, so every shifted-vs-raw assertion
    // below actually exercises the shift.
    expect(offset).toBe(FIXTURE_SHIFT);
  });

  it('differs across persons (cross-person calendar linkage broken)', () => {
    expect(dateShiftDays(OTHER_UUID)).not.toBe(dateShiftDays(PATIENT_UUID));
  });
});

describe('makeOmopId', () => {
  it('is deterministic and collision-free across tables and sequences', () => {
    expect(makeOmopId(77, 3, 5)).toBe(77_000_000 + 300_000 + 5);
    const ids = new Set<number>();
    for (const offset of [0, 1, 2, 3]) {
      for (const seq of [0, 1, 99_999]) ids.add(makeOmopId(PERSON_ID, offset, seq));
    }
    expect(ids.size).toBe(12);
  });
});

// ---------------------------------------------------------------------------
// PERSON
// ---------------------------------------------------------------------------

describe('mapPerson', () => {
  const person = mapPerson(patient);

  it('emits only whitelisted PERSON columns', () => {
    expect(Object.keys(person)).toEqual(PERSON_KEYS);
  });

  it('strips every salted Safe Harbor identifier', () => {
    expectNoPhi(person);
  });

  it('replaces the patient id with the FNV-1a pseudonym', () => {
    expect(person.person_source_value).toBe(pseudonymise(PATIENT_UUID));
    expect(person.person_id).toBe(PERSON_ID);
  });

  it('leaves geography and provider linkage empty', () => {
    expect(person.location_id).toBe('');
    expect(person.provider_id).toBe('');
    expect(person.care_site_id).toBe('');
  });

  it('reduces the birth date to year only (Safe Harbor §164.514(b)(2)(i)(C))', () => {
    // Year is extracted from the date string directly (no UTC/local-getter
    // drift), month/day/datetime never leave.
    expect(person.year_of_birth).toBe(1984);
    expect(person.month_of_birth).toBeNull();
    expect(person.day_of_birth).toBeNull();
    expect(person.birth_datetime).toBe('');
  });

  it('aggregates ages over 89 into a single 90+ band', () => {
    const ancient = mapPerson({ ...patient, date_of_birth: '1920-06-15' });
    const currentYear = new Date().getUTCFullYear();
    expect(ancient.year_of_birth).toBe(currentYear - 90);
  });
});

// ---------------------------------------------------------------------------
// OBSERVATION_PERIOD
// ---------------------------------------------------------------------------

describe('mapObservationPeriod', () => {
  it('emits only whitelisted keys and no PHI', () => {
    const period = mapObservationPeriod(PERSON_ID, '2026-01-05', '2026-06-30', 1, PATIENT_UUID);
    expect(Object.keys(period)).toEqual(OBSERVATION_PERIOD_KEYS);
    expectNoPhi(period);
    expect(period.person_id).toBe(PERSON_ID);
  });

  it('shifts both bounds by the person offset, preserving the period length', () => {
    const period = mapObservationPeriod(PERSON_ID, '2026-01-05', '2026-06-30', 1, PATIENT_UUID);
    expect(period.observation_period_start_date).toBe('2025-11-30'); // 2026-01-05 - 36d
    expect(period.observation_period_end_date).toBe('2026-05-25');   // 2026-06-30 - 36d
  });
});

// ---------------------------------------------------------------------------
// MEASUREMENT (daily entries, assessments, passive health)
// ---------------------------------------------------------------------------

describe('mapDailyEntryMeasurements', () => {
  const measurements = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0);

  it('exports one row per non-null numeric field with whitelisted keys only', () => {
    // 6 non-null numeric fields in the fixture: mood, sleep_hours,
    // exercise_minutes, sleep_quality, anxiety_score, stress_score.
    expect(measurements).toHaveLength(6);
    for (const m of measurements) {
      expect(Object.keys(m)).toEqual(MEASUREMENT_KEYS);
      expect(m.person_id).toBe(PERSON_ID);
    }
  });

  it('never exports free-text or salted identifiers from the entry row', () => {
    // notes / life_event_note carry names, phones and addresses — the mapper
    // only reads its numeric field whitelist, so nothing textual leaks.
    expectNoPhi(measurements);
    const serialized = JSON.stringify(measurements);
    expect(serialized).not.toContain('Free-text note');
    expect(serialized).not.toContain('Fired from job');
  });

  it('keeps value_source_value strictly numeric', () => {
    for (const m of measurements) {
      expect(m.value_source_value).toMatch(/^-?\d+(\.\d+)?$/);
    }
  });
});

describe('mapAssessmentMeasurement', () => {
  const assessment = {
    id: 'bbbb1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    scale: 'phq9',
    score: 14,
    completed_at: '2026-05-21T15:30:00Z',
    updated_at: '2026-05-21T15:30:00Z',
    ...PHI_SALT,
  } as AssessmentRow;

  it('emits only whitelisted keys, the score, and no PHI', () => {
    const m = mapAssessmentMeasurement(assessment, PERSON_ID, 7);
    expect(Object.keys(m)).toEqual(MEASUREMENT_KEYS);
    expect(m.value_as_number).toBe(14);
    expectNoPhi(m);
  });
});

describe('mapPassiveHealthMeasurements + mapDeviceExposure', () => {
  const snapshot = {
    id: 'cccc1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    snapshot_date: '2026-05-22',
    step_count: 8200,
    heart_rate_avg: 71,
    hrv_sdnn: 48,
    data_source: 'apple_health',
    updated_at: '2026-05-22T23:00:00Z',
    ...PHI_SALT,
  } as PassiveHealthRow;

  it('exports wearable vitals with whitelisted keys and no PHI', () => {
    const rows = mapPassiveHealthMeasurements(snapshot, PERSON_ID, 0);
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(Object.keys(row)).toEqual(MEASUREMENT_KEYS);
    expectNoPhi(rows);
  });

  it('blanks device identifiers (Safe Harbor category 13) even when salted', () => {
    const device = mapDeviceExposure(snapshot, PERSON_ID, 0);
    expect(Object.keys(device)).toEqual(DEVICE_KEYS);
    expect(device.unique_device_id).toBe('');
    expect(device.production_id).toBe('');
    expect(device.device_source_value).toBe('apple_health'); // provenance label only
    expectNoPhi(device);
  });
});

// ---------------------------------------------------------------------------
// OBSERVATION (categorical / boolean flags)
// ---------------------------------------------------------------------------

describe('mapDailyEntryObservations', () => {
  const observations = mapDailyEntryObservations(dailyEntry, PERSON_ID, 0);

  it('exports only PRESENT observations with whitelisted keys', () => {
    // suicidal_ideation=1 and substance_use=true are present;
    // racing_thoughts=false and decreased_sleep_need=null are skipped.
    expect(observations).toHaveLength(2);
    for (const o of observations) expect(Object.keys(o)).toEqual(OBSERVATION_KEYS);
  });

  it('emits numeric values only — value_as_string stays empty', () => {
    for (const o of observations) {
      expect(o.value_as_string).toBe('');
      expect(typeof o.value_as_number).toBe('number');
    }
    expectNoPhi(observations);
  });
});

// ---------------------------------------------------------------------------
// DRUG_EXPOSURE / CONDITION_OCCURRENCE / VISIT_OCCURRENCE
// ---------------------------------------------------------------------------

describe('mapDrugExposure', () => {
  const medication = {
    id: 'dddd1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    medication_name: 'Sertraline',
    rxnorm_code: '312940',
    dosage: '50mg daily',
    prescribed_at: '2026-02-01',
    discontinued_at: null,
    updated_at: '2026-02-01T09:00:00Z',
    prescriber_name: 'Dr. Rosa Reyes', // provider name must never export
    pharmacy_phone: PHI_SALT.phone,
    ...PHI_SALT,
  } as MedicationRow;

  it('emits only whitelisted keys with coded drug identity and no PHI', () => {
    const drug = mapDrugExposure(medication, PERSON_ID, 0);
    expect(Object.keys(drug)).toEqual(DRUG_EXPOSURE_KEYS);
    expect(drug.drug_source_value).toBe('312940'); // RxNorm preferred over name
    expect(drug.provider_id).toBe('');
    expectNoPhi(drug);
    expect(JSON.stringify(drug)).not.toContain('Rosa Reyes');
  });

  it('falls back to the medication name only when no RxNorm code exists', () => {
    const drug = mapDrugExposure({ ...medication, rxnorm_code: null }, PERSON_ID, 0);
    expect(drug.drug_source_value).toBe('Sertraline');
  });
});

describe('mapConditionOccurrence', () => {
  const diagnosis = {
    id: 'eeee1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    icd10_code: 'F33.1',
    diagnosis_name: 'Major depressive disorder, recurrent, moderate',
    diagnosed_at: '2025-11-12',
    resolved_at: null,
    updated_at: '2025-11-12T10:00:00Z',
    diagnosing_clinician: 'Dr. Rosa Reyes',
    ...PHI_SALT,
  } as DiagnosisRow;

  it('exports the ICD-10 code only — never the narrative or clinician', () => {
    const condition = mapConditionOccurrence(diagnosis, PERSON_ID, 0);
    expect(Object.keys(condition)).toEqual(CONDITION_KEYS);
    expect(condition.condition_source_value).toBe('F33.1');
    expect(condition.condition_status_source_value).toBe('active');
    expectNoPhi(condition);
    expect(JSON.stringify(condition)).not.toContain('Major depressive disorder');
  });
});

describe('mapVisitOccurrence', () => {
  const appointment = {
    id: 'ffff1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    appointment_type: 'telehealth',
    scheduled_at: '2026-05-25T14:00:00Z',
    ended_at: '2026-05-25T14:45:00Z',
    updated_at: '2026-05-25T15:00:00Z',
    location_name: PHI_SALT.address_line1,
    ...PHI_SALT,
  } as AppointmentRow;

  it('emits only whitelisted keys with generic visit typing and no PHI', () => {
    const visit = mapVisitOccurrence(appointment, PERSON_ID, 0);
    expect(Object.keys(visit)).toEqual(VISIT_KEYS);
    expect(visit.visit_source_value).toBe('telehealth');
    expect(visit.care_site_id).toBe('');
    expectNoPhi(visit);
  });

  it('shifts service dates (Safe Harbor category 3), preserving time-of-day', () => {
    // Safe Harbor category 3 covers ALL dates related to an individual
    // (admission/discharge/service). Visit dates move by the person's
    // deterministic offset (-36d for this fixture) — the raw date never leaves.
    const visit = mapVisitOccurrence(appointment, PERSON_ID, 0);
    expect(visit.visit_start_date).toBe('2026-04-19'); // 2026-05-25 - 36d
    expect(visit.visit_start_date).not.toBe('2026-05-25');
    expect(visit.visit_start_datetime).toBe('2026-04-19T14:00:00');
    expect(visit.visit_end_datetime).toBe('2026-04-19T14:45:00');
  });
});

// ---------------------------------------------------------------------------
// Date shifting — Safe Harbor category 3 contract across ALL mappers
// ---------------------------------------------------------------------------

describe('date shifting (Safe Harbor category 3)', () => {
  it('shifted service dates never equal the raw dates (nonzero-offset fixture)', () => {
    const [m] = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0);
    expect(m!.measurement_date).toBe('2026-04-14'); // 2026-05-20 - 36d
    expect(m!.measurement_date).not.toBe('2026-05-20');
    expect(m!.measurement_datetime).toBe('2026-04-14T00:00:00');
  });

  it('preserves same-person intervals: entries 7 days apart stay 7 days apart', () => {
    const a = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0)[0]!;
    const b = mapDailyEntryMeasurements(
      { ...dailyEntry, entry_date: '2026-05-27' },
      PERSON_ID,
      0,
    )[0]!;
    const days =
      (Date.parse(b.measurement_date) - Date.parse(a.measurement_date)) / 86_400_000;
    expect(days).toBe(7);
  });

  it('shifts different persons by different offsets', () => {
    const mine = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0)[0]!;
    const other = mapDailyEntryMeasurements(
      { ...dailyEntry, patient_id: OTHER_UUID },
      78,
      0,
    )[0]!;
    expect(other.measurement_date).not.toBe(mine.measurement_date);
    expect(other.measurement_date).toBe('2026-02-05'); // 2026-05-20 - 104d
  });

  it('is deterministic across export runs (same input → same shifted output)', () => {
    const run1 = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0)[0]!;
    const run2 = mapDailyEntryMeasurements(dailyEntry, PERSON_ID, 0)[0]!;
    expect(run1.measurement_date).toBe(run2.measurement_date);
    expect(run1.measurement_datetime).toBe(run2.measurement_datetime);
  });

  it('applies ONE offset per person across every date-bearing OMOP table', () => {
    // Cross-table intervals only survive if every mapper uses the same offset.
    // All fixtures below belong to PATIENT_UUID (offset -36d).
    const assessment = mapAssessmentMeasurement(
      { id: 'a', patient_id: PATIENT_UUID, scale: 'phq9', score: 9,
        completed_at: '2026-05-21T15:30:00Z', updated_at: '2026-05-21T15:30:00Z' },
      PERSON_ID, 0,
    );
    expect(assessment.measurement_date).toBe('2026-04-15');
    expect(assessment.measurement_datetime).toBe('2026-04-15T15:30:00');

    const [observation] = mapDailyEntryObservations(dailyEntry, PERSON_ID, 0);
    expect(observation!.observation_date).toBe('2026-04-14');

    const drug = mapDrugExposure(
      { id: 'd', patient_id: PATIENT_UUID, medication_name: 'Sertraline',
        rxnorm_code: null, dosage: null, prescribed_at: '2026-02-01',
        discontinued_at: '2026-03-01', updated_at: '2026-03-01T00:00:00Z' },
      PERSON_ID, 0,
    );
    expect(drug.drug_exposure_start_date).toBe('2025-12-27'); // 2026-02-01 - 36d
    expect(drug.drug_exposure_end_date).toBe('2026-01-24');   // 2026-03-01 - 36d
    expect(drug.verbatim_end_date).toBe('2026-01-24');

    const condition = mapConditionOccurrence(
      { id: 'c', patient_id: PATIENT_UUID, icd10_code: 'F33.1',
        diagnosis_name: 'MDD', diagnosed_at: '2025-11-12',
        resolved_at: '2026-01-12', updated_at: '2026-01-12T00:00:00Z' },
      PERSON_ID, 0,
    );
    expect(condition.condition_start_date).toBe('2025-10-07'); // 2025-11-12 - 36d
    expect(condition.condition_end_date).toBe('2025-12-07');   // 2026-01-12 - 36d

    const snapshot = {
      id: 's', patient_id: PATIENT_UUID, snapshot_date: '2026-05-22',
      step_count: 8200, heart_rate_avg: 71, hrv_sdnn: 48,
      data_source: 'apple_health', updated_at: '2026-05-22T23:00:00Z',
    };
    const [vital] = mapPassiveHealthMeasurements(snapshot, PERSON_ID, 0);
    expect(vital!.measurement_date).toBe('2026-04-16');
    const device = mapDeviceExposure(snapshot, PERSON_ID, 0);
    expect(device.device_exposure_start_date).toBe('2026-04-16');
    expect(device.device_exposure_end_date).toBe('2026-04-16');

    const note = mapJournalNote(
      { id: 'n', patient_id: PATIENT_UUID, title: null, content: 'x',
        created_at: '2026-05-26T20:00:00Z', updated_at: '2026-05-26T20:00:00Z' },
      PERSON_ID, 0,
    );
    expect(note.note_date).toBe('2026-04-20');
    expect(note.note_datetime).toBe('2026-04-20T20:00:00');
  });

  it('does NOT shift year_of_birth (already reduced to year only)', () => {
    expect(mapPerson(patient).year_of_birth).toBe(1984);
  });
});

// ---------------------------------------------------------------------------
// NOTE — journal free text
// ---------------------------------------------------------------------------

describe('mapJournalNote', () => {
  const journal = {
    id: 'abab1111-2222-4333-8444-555566667777',
    patient_id: PATIENT_UUID,
    title: `Call with ${PHI_SALT.first_name}`,
    content: `I rang my sister at ${PHI_SALT.phone} from ${PHI_SALT.address_line1}. ` +
      `My MRN is ${PHI_SALT.mrn}.`,
    created_at: '2026-05-26T20:00:00Z',
    updated_at: '2026-05-26T20:00:00Z',
    ...PHI_SALT,
  } as JournalEntryRow;

  it('emits only whitelisted NOTE keys with a generic source label', () => {
    const note = mapJournalNote(journal, PERSON_ID, 0);
    expect(Object.keys(note)).toEqual(NOTE_KEYS);
    expect(note.note_source_value).toBe('patient_journal');
  });

  it('withholds free-text journal content and title from the export', () => {
    // Free text is the highest-risk Safe Harbor surface (category 18): names,
    // phone numbers, addresses and MRNs typed by the patient must never leave
    // in a de-identified export (regression pinned 2026-07-03).
    const note = mapJournalNote(journal, PERSON_ID, 0);
    expect(note.note_title).toBe('');
    expect(note.note_text).toBe('[free-text withheld from de-identified export]');
    expect(note.note_text).not.toContain(PHI_SALT.phone);
    expect(note.note_text).not.toContain(PHI_SALT.mrn);
  });
});

// ---------------------------------------------------------------------------
// TSV serialisation
// ---------------------------------------------------------------------------

describe('TSV serialisation', () => {
  it('renders nulls as empty strings and strips tab/newline injection', () => {
    const row = toTsvRow({
      a: 'plain',
      b: null,
      c: 'has\ttab and\nnewline\r',
      d: 42,
    });
    expect(row).toBe('plain\t\thas tab and newline\t42\n');
  });

  it('emits headers matching the object key order', () => {
    expect(tsvHeader({ person_id: 1, gender_concept_id: 2 })).toBe(
      'person_id\tgender_concept_id\n',
    );
  });

  it('covers all nine declared OMOP tables', () => {
    expect(OMOP_TABLE_NAMES).toEqual([
      'person', 'observation_period', 'measurement', 'observation', 'drug_exposure',
      'condition_occurrence', 'visit_occurrence', 'device_exposure', 'note',
    ]);
  });
});
