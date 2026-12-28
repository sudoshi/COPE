// =============================================================================
// COPE — Reference clinical cases: seeder
//
// Additive and idempotent. Every row has a deterministic id and is inserted
// with ON CONFLICT DO NOTHING, so a re-run only adds the days that have passed
// since the last run. Nothing outside the ten reference patients is modified,
// apart from adding missing ICD-10 catalogue rows.
//
//   npm run db:seed-cases -w @cope/db                 # load or top up
//   npm run db:seed-cases -w @cope/db -- --dry-run    # validate and count only
//   npm run db:seed-cases -w @cope/db -- --only=case-04-bell
// =============================================================================

import { DEMO_CASES } from './cases/index.js';
import {
  dateForDay, generateCase, itemResponses, loincFor, medicationIdFor, patientIdFor,
  stableId, timestampFor, validateCase,
} from './generate.js';
import type { NamedLogRow } from './generate.js';
import type { ClinicianKey } from './types.js';

const DEMO_ORG_ID = process.env['COPE_DEMO_ORG_ID'] ?? 'f46cc7e7-163a-4291-acc3-148044a5b232';
export const REFERENCE_COHORT = 'reference_case';
const CHUNK = 400;

const CLINICIAN_EMAIL: Record<ClinicianKey, string> = {
  kim: 'dr.kim@copedemo.com',
  zhang: 'np.zhang@copedemo.com',
  johnson: 'dr.johnson@copedemo.com',
  torres: 'dr.torres@copedemo.com',
  walsh: 'dr.walsh@copedemo.com',
  okafor: 'dr.okafor@copedemo.com',
  patel: 'dr.patel@copedemo.com',
};

/** Catalogue text for ICD-10-CM codes the cases use that the demo catalogue may lack. */
const ICD10_DESCRIPTIONS: Record<string, string> = {
  'E11.9': 'Type 2 diabetes mellitus without complications',
  'E22.1': 'Hyperprolactinemia',
  'F10.10': 'Alcohol abuse, uncomplicated',
  'F10.20': 'Alcohol dependence, uncomplicated',
  'F12.10': 'Cannabis abuse, uncomplicated',
  'F20.81': 'Schizophreniform disorder',
  'F33.42': 'Major depressive disorder, recurrent, in full remission',
  'F53.0': 'Postpartum depression',
  'G47.00': 'Insomnia, unspecified',
  'H91.90': 'Unspecified hearing loss, unspecified ear',
  'I25.2': 'Old myocardial infarction',
  'N95.1': 'Menopausal and female climacteric states',
  'R41.89': 'Other symptoms and signs involving cognitive functions and awareness',
  'R45.851': 'Suicidal ideations',
  'R63.5': 'Abnormal weight gain',
  'Z56.0': 'Unemployment, unspecified',
  'Z63.5': 'Disruption of family by separation and divorce',
  'Z63.6': 'Dependent relative needing care at home',
};

const DOMAIN_HINTS: readonly (readonly [RegExp, string])[] = [
  [/C-SSRS|suicid|death wish|passive thought|firearm|crisis/i, 'safety'],
  [/PHQ|GAD|ASRM|mood|mani/i, 'mood'],
  [/sleep|ISI|insomnia/i, 'sleep'],
  [/medic|dose|naltrexone|lithium|aripiprazole|adheren|missed on/i, 'medication'],
  [/alcohol|cannabis|abstinent|relapse/i, 'substance'],
  [/check-in|contact|appointment|withdraw|isolat|alone/i, 'engagement'],
];

function riskFactors(drivers: readonly string[], score: number): Record<string, unknown>[] {
  const share = Math.round(score / Math.max(drivers.length, 1));
  return drivers.map((driver) => ({
    rule: 'REFERENCE_CASE',
    fired: true,
    label: driver,
    value: null,
    detail: driver,
    domain: DOMAIN_HINTS.find(([pattern]) => pattern.test(driver))?.[1] ?? 'clinical',
    weight: share,
    contribution: share,
  }));
}

function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < rows.length; index += CHUNK) out.push(rows.slice(index, index + CHUNK));
  return out;
}

interface Options { dryRun: boolean; only: string | null }

function parseArgs(argv: readonly string[]): Options {
  return {
    dryRun: argv.includes('--dry-run'),
    only: argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length) ?? null,
  };
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const cases = DEMO_CASES.filter((demoCase) => options.only === null || demoCase.key === options.only);
  if (cases.length === 0) throw new Error(`No case matches --only=${options.only ?? ''}`);

  const problems = cases.flatMap(validateCase);
  if (problems.length > 0) throw new Error(`Case definitions are invalid:\n  ${problems.join('\n  ')}`);

  const now = new Date();
  // Patients are in US Eastern time: shift so the UTC date parts are the local date.
  const anchor = new Date(now.getTime() - 5 * 3_600_000);

  if (options.dryRun) {
    for (const demoCase of cases) {
      const rows = generateCase(demoCase, anchor, now);
      write(
        `${demoCase.mrn} ${demoCase.patient.firstName} ${demoCase.patient.lastName}: ` +
          `${rows.dailyEntries.length} check-ins, ${rows.adherenceLogs.length} medication logs, ` +
          `${demoCase.assessments.length} assessments, ${demoCase.notes.length} notes`,
      );
    }
    write('Dry run: nothing written.');
    return;
  }

  // Imported lazily so that --dry-run needs no database.
  const { sql } = await import('../client.js');

  try {
    const [org] = await sql<{ id: string }[]>`SELECT id FROM organisations WHERE id = ${DEMO_ORG_ID}`;
    if (!org) throw new Error(`Demo organisation ${DEMO_ORG_ID} not found`);

    const clinicianRows = await sql<{ id: string; email: string }[]>`
      SELECT id, email FROM clinicians
      WHERE organisation_id = ${DEMO_ORG_ID} AND email = ANY(${Object.values(CLINICIAN_EMAIL)})
    `;
    const idByEmail = new Map(clinicianRows.map((row) => [row.email, row.id]));
    const clinician = (key: ClinicianKey): string => {
      const id = idByEmail.get(CLINICIAN_EMAIL[key]);
      if (!id) throw new Error(`Demo clinician ${CLINICIAN_EMAIL[key]} not found; run db:seed-demo first`);
      return id;
    };

    const symptomIds = new Map(
      (await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM symptom_catalogue WHERE is_system = TRUE AND patient_id IS NULL
      `).map((row) => [row.name, row.id]),
    );
    const triggerIds = new Map(
      (await sql<{ id: string; name: string }[]>`
        SELECT id, name FROM trigger_catalogue WHERE is_system = TRUE AND patient_id IS NULL
      `).map((row) => [row.name, row.id]),
    );
    const resolve = (kind: string, ids: Map<string, string>, rows: readonly NamedLogRow[]): void => {
      for (const row of rows) {
        if (!ids.has(row.name)) throw new Error(`${kind} catalogue has no entry named "${row.name}"`);
      }
    };

    for (const demoCase of cases) {
      const patientId = patientIdFor(demoCase);
      // A top-up run only extends the daily stream past what is already stored,
      // so earlier days are never re-rolled against a shifted script.
      const [stored] = await sql<{ last: string | null }[]>`
        SELECT MAX(entry_date)::text AS last FROM daily_entries WHERE patient_id = ${patientId}
      `;
      const generated = generateCase(demoCase, anchor, now);
      const isNew = (row: { entry_date: string }): boolean => !stored?.last || row.entry_date > stored.last;
      const rows = {
        ...generated,
        dailyEntries: generated.dailyEntries.filter(isNew),
        sleepLogs: generated.sleepLogs.filter(isNew),
        exerciseLogs: generated.exerciseLogs.filter(isNew),
        adherenceLogs: generated.adherenceLogs.filter(isNew),
        symptomLogs: generated.symptomLogs.filter(isNew),
        triggerLogs: generated.triggerLogs.filter(isNew),
        journalEntries: generated.journalEntries.filter(isNew),
      };
      resolve('Symptom', symptomIds, rows.symptomLogs);
      resolve('Trigger', triggerIds, rows.triggerLogs);

      const firstDay = Math.min(...demoCase.phases.map((phase) => phase.fromDay));
      const enrolledAt = timestampFor(anchor, firstDay, 9, 0);
      const primary = clinician(demoCase.careTeam.find((member) => member.role === 'primary')!.clinician);
      const latestRisk = [...demoCase.riskHistory].sort((a, b) => b.day - a.day)[0];
      const { patient } = demoCase;

      await sql.begin(async (trx) => {
        // postgres.js types drop the call signature on TransactionSql; same cast as the API.
        const tx = trx as unknown as typeof sql;
        for (const diagnosis of demoCase.diagnoses) {
          const description = ICD10_DESCRIPTIONS[diagnosis.icd10] ?? diagnosis.description;
          await tx`
            INSERT INTO icd10_codes (code, description) VALUES (${diagnosis.icd10}, ${description})
            ON CONFLICT (code) DO NOTHING
          `;
        }

        await tx`
          INSERT INTO patients (
            id, organisation_id, mrn, email, phone, first_name, last_name, preferred_name,
            date_of_birth, gender, timezone, status, risk_level, risk_reviewed_at, risk_reviewed_by,
            app_installed, onboarding_complete, intake_complete, is_active, created_at,
            research_cohort, primary_icd10_code, primary_concern,
            emergency_contact_name, emergency_contact_phone, emergency_contact_relationship,
            risk_score, risk_score_factors, risk_score_updated_at, bipolar_pole_care_plan
          ) VALUES (
            ${patientId}, ${DEMO_ORG_ID}, ${demoCase.mrn},
            ${`ref.${patient.lastName.toLowerCase().replace(/[^a-z]/g, '')}@copedemo.com`}, ${patient.phone},
            ${patient.firstName}, ${patient.lastName}, ${patient.preferredName ?? null},
            ${patient.dateOfBirth}, ${patient.gender}, 'America/New_York', ${patient.status}, ${patient.riskLevel},
            ${latestRisk ? timestampFor(anchor, latestRisk.day, 12, 0) : null}, ${primary},
            TRUE, TRUE, TRUE, TRUE, ${enrolledAt},
            ${REFERENCE_COHORT}, ${patient.primaryIcd10}, ${patient.primaryConcern},
            ${patient.emergencyContact.name}, ${patient.emergencyContact.phone}, ${patient.emergencyContact.relationship},
            ${patient.riskScore}, ${tx.json((latestRisk ? riskFactors(latestRisk.drivers, patient.riskScore) : []) as never)},
            ${latestRisk ? timestampFor(anchor, latestRisk.day, 12, 0) : null}, ${patient.bipolarPoleCarePlan ?? false}
          )
          ON CONFLICT (id) DO NOTHING
        `;

        for (const member of demoCase.careTeam) {
          await tx`
            INSERT INTO care_team_members (id, patient_id, clinician_id, role, assigned_at)
            VALUES (${stableId(demoCase.key, 'team', member.clinician, member.role)}, ${patientId},
                    ${clinician(member.clinician)}, ${member.role}, ${enrolledAt})
            ON CONFLICT DO NOTHING
          `;
        }

        for (const diagnosis of demoCase.diagnoses) {
          await tx`
            INSERT INTO patient_diagnoses (
              id, patient_id, icd10_code, description_override, is_primary, diagnosed_at, diagnosed_by, notes
            ) VALUES (
              ${stableId(demoCase.key, 'diagnosis', diagnosis.icd10)}, ${patientId}, ${diagnosis.icd10},
              ${diagnosis.description}, ${diagnosis.primary}, ${dateForDay(anchor, diagnosis.day)},
              ${clinician(diagnosis.by)}, ${diagnosis.notes ?? null}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        for (const med of demoCase.medications) {
          await tx`
            INSERT INTO patient_medications (
              id, patient_id, medication_name, dose, dose_unit, frequency, instructions, prescribed_by,
              prescribed_at, discontinued_at, discontinuation_reason, show_in_app, rxnorm_code, created_at
            ) VALUES (
              ${medicationIdFor(demoCase, med)}, ${patientId}, ${med.name}, ${med.dose}, ${med.unit},
              ${med.frequency}, ${med.instructions ?? null}, ${clinician(med.prescriber)},
              ${dateForDay(anchor, med.startDay)},
              ${med.stopDay === undefined ? null : dateForDay(anchor, med.stopDay)}, ${med.stopReason ?? null},
              ${med.logged !== false}, ${med.rxnorm ?? null}, ${timestampFor(anchor, med.startDay, 10, 0)}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        for (const appointment of demoCase.appointments) {
          const who = clinician(appointment.clinician);
          await tx`
            INSERT INTO appointments (
              id, patient_id, clinician_id, scheduled_at, duration_minutes, appointment_type,
              location, status, notes, created_by, created_at
            ) VALUES (
              ${stableId(demoCase.key, 'appointment', appointment.day, appointment.clinician, appointment.hour)},
              ${patientId}, ${who}, ${timestampFor(anchor, appointment.day, appointment.hour, 0)},
              ${appointment.minutes}, ${appointment.type},
              ${appointment.type === 'telehealth' ? null : 'COPE Demo Clinic'}, ${appointment.status},
              ${appointment.notes ?? null}, ${who},
              ${timestampFor(anchor, Math.max(firstDay, appointment.day - 14), 9, 0)}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        for (const [index, note] of demoCase.notes.entries()) {
          const visit = demoCase.appointments.find(
            (appointment) => appointment.day === note.day && appointment.clinician === note.author,
          );
          const writtenAt = timestampFor(anchor, note.day, Math.min((visit?.hour ?? 15) + 1, 18), 10 + index);
          await tx`
            INSERT INTO clinician_notes (
              id, patient_id, clinician_id, note_type, body, linked_date, is_private, created_at, updated_at
            ) VALUES (
              ${stableId(demoCase.key, 'note', note.day, note.author, index)}, ${patientId},
              ${clinician(note.author)}, ${note.type}, ${note.body}, ${dateForDay(anchor, note.day)},
              ${note.isPrivate ?? false}, ${writtenAt}, ${writtenAt}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        for (const part of chunks(rows.dailyEntries)) {
          await tx`INSERT INTO daily_entries ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        // total_minutes is a generated column in the database.
        const sleepRows = rows.sleepLogs.map(({ total_minutes: _generated, ...row }) => row);
        for (const part of chunks(sleepRows)) {
          await tx`INSERT INTO sleep_logs ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        for (const part of chunks(rows.exerciseLogs)) {
          await tx`INSERT INTO exercise_logs ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        for (const part of chunks(rows.adherenceLogs)) {
          await tx`INSERT INTO medication_adherence_logs ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        const symptomRows = rows.symptomLogs.map((row) => ({
          id: row.id, daily_entry_id: row.daily_entry_id, patient_id: row.patient_id,
          symptom_id: symptomIds.get(row.name)!, entry_date: row.entry_date, is_present: true,
          intensity: row.level, created_at: row.created_at,
        }));
        for (const part of chunks(symptomRows)) {
          await tx`INSERT INTO symptom_logs ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        const triggerRows = rows.triggerLogs.map((row) => ({
          id: row.id, daily_entry_id: row.daily_entry_id, patient_id: row.patient_id,
          trigger_id: triggerIds.get(row.name)!, entry_date: row.entry_date, is_active: true,
          severity: row.level, created_at: row.created_at,
        }));
        for (const part of chunks(triggerRows)) {
          await tx`INSERT INTO trigger_logs ${tx(part)} ON CONFLICT DO NOTHING`;
        }
        for (const part of chunks(rows.journalEntries)) {
          await tx`INSERT INTO journal_entries ${tx(part)} ON CONFLICT DO NOTHING`;
        }

        for (const [index, assessment] of demoCase.assessments.entries()) {
          const completedAt = timestampFor(anchor, assessment.day, 8, 30 + (index % 20));
          const seed = `${demoCase.key}|${assessment.day}`;
          await tx`
            INSERT INTO validated_assessments (
              id, patient_id, scale, score, item_responses, completed_at, notes, created_at, loinc_code
            ) VALUES (
              ${stableId(demoCase.key, 'assessment', assessment.scale, assessment.day)}, ${patientId},
              ${assessment.scale}, ${assessment.score},
              ${tx.json(itemResponses(assessment.scale, assessment.score, seed, assessment.fixedItems))},
              ${completedAt}, ${assessment.note ?? null}, ${completedAt}, ${loincFor(assessment.scale)}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        for (const entry of demoCase.riskHistory) {
          await tx`
            INSERT INTO patient_risk_history (id, patient_id, score, band, factors, computed_at)
            VALUES (
              ${stableId(demoCase.key, 'risk', entry.day)}, ${patientId}, ${entry.score}, ${entry.band},
              ${tx.json(riskFactors(entry.drivers, entry.score) as never)}, ${timestampFor(anchor, entry.day, 12, 0)}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        const plan = demoCase.safetyPlan;
        if (plan) {
          const signedAt = timestampFor(anchor, plan.day, 15, 0);
          await tx`
            INSERT INTO crisis_safety_plans (
              id, patient_id, organisation_id, completed_by, warning_signs, internal_coping_strategies,
              social_distractions, support_contacts, professional_contact_name, professional_contact_phone,
              professional_contact_agency, er_address, means_restriction_notes, emergency_steps,
              reasons_for_living, is_active, last_reviewed_at, patient_signature_at, clinician_signature_at,
              created_at
            ) VALUES (
              ${stableId(demoCase.key, 'safety-plan')}, ${patientId}, ${DEMO_ORG_ID}, ${clinician(plan.completedBy)},
              ${[...plan.warningSigns]}, ${[...plan.internalCoping]},
              ${tx.json(plan.socialDistractions as never)}, ${tx.json(plan.supportContacts as never)},
              ${plan.professionalName}, ${plan.professionalPhone}, ${plan.professionalAgency}, ${plan.erAddress},
              ${plan.meansRestriction}, ${plan.emergencySteps}, ${[...plan.reasonsForLiving]}, TRUE,
              ${signedAt}, ${signedAt}, ${signedAt}, ${signedAt}
            )
            ON CONFLICT DO NOTHING
          `;
        }

        if (demoCase.agenda && demoCase.agenda.length > 0) {
          const items = demoCase.agenda.map((text, index) => ({
            id: stableId(demoCase.key, 'agenda', index), text, included: true, source: 'patient',
          }));
          await tx`
            INSERT INTO pre_visit_agendas (
              id, organisation_id, patient_id, agenda_items, shared_with_care_team, shared_at
            ) VALUES (
              ${stableId(demoCase.key, 'agenda')}, ${DEMO_ORG_ID}, ${patientId}, ${tx.json(items)},
              TRUE, ${timestampFor(anchor, -1, 19, 30)}
            )
            ON CONFLICT DO NOTHING
          `;
        }

        for (const alert of demoCase.alerts) {
          await tx`
            INSERT INTO clinical_alerts (
              id, patient_id, organisation_id, alert_type, severity, title, body, source_date, rule_key, created_at
            ) VALUES (
              ${stableId(demoCase.key, 'alert', alert.day, alert.title)}, ${patientId}, ${DEMO_ORG_ID},
              ${alert.type}, ${alert.severity}, ${alert.title}, ${alert.body},
              ${dateForDay(anchor, alert.day)}, 'reference_case', ${timestampFor(anchor, alert.day, 7, 5)}
            )
            ON CONFLICT (id) DO NOTHING
          `;
        }

        // Threshold triggers stamp their alerts with now(); move each back to
        // the moment of the assessment or check-in that raised it.
        await tx`
          UPDATE clinical_alerts a SET created_at = v.completed_at
          FROM validated_assessments v
          WHERE a.patient_id = ${patientId} AND a.source_table = 'validated_assessments'
            AND a.source_id = v.id AND a.created_at IS DISTINCT FROM v.completed_at
        `;
        await tx`
          UPDATE clinical_alerts a SET created_at = d.submitted_at
          FROM daily_entries d
          WHERE a.patient_id = ${patientId} AND a.source_table = 'daily_entries'
            AND a.source_id = d.id AND a.created_at IS DISTINCT FROM d.submitted_at
        `;
        await tx`
          UPDATE clinical_alerts
          SET acknowledged_by = ${primary},
              acknowledged_at = created_at
                + CASE severity WHEN 'critical' THEN INTERVAL '25 minutes' ELSE INTERVAL '3 hours' END
          WHERE patient_id = ${patientId} AND acknowledged_at IS NULL
            AND created_at < ${timestampFor(anchor, -demoCase.acknowledgeAlertsOlderThanDays, 23, 59)}
        `;

        // The suicidal-ideation trigger forces status to 'crisis'; restore the
        // scripted current state and refresh engagement counters.
        await tx`
          UPDATE patients
          SET status = ${patient.status}, tracking_streak = ${rows.currentStreak},
              longest_streak = ${rows.longestStreak}, last_checkin_at = ${rows.lastCheckinAt},
              app_last_seen_at = ${rows.lastCheckinAt}
          WHERE id = ${patientId} AND research_cohort = ${REFERENCE_COHORT}
        `;
      });

      write(`${demoCase.mrn} ${patient.firstName} ${patient.lastName}: ${rows.dailyEntries.length} new check-ins`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});
