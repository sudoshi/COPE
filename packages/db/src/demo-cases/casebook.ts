// =============================================================================
// COPE — Reference clinical cases: case book renderer
//
// Writes docs/clinical/demo-cases/*.md from the case definitions, so the
// document reviewers read can never drift from the data that is seeded.
//
//   npm run db:casebook -w @cope/db
// =============================================================================

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_CASES } from './cases/index.js';
import { validateCase } from './generate.js';
import type { ClinicianKey, DemoCase, Scale } from './types.js';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../../docs/clinical/demo-cases');

const CLINICIANS: Record<ClinicianKey, string> = {
  kim: 'Dr. Sarah Kim (admin)',
  zhang: 'Emily Zhang, NP (prescriber, admin)',
  johnson: 'Marcus Johnson (care coordinator)',
  torres: 'Dr. Michael Torres (psychiatrist)',
  walsh: 'Dr. Jennifer Walsh (psychiatrist)',
  okafor: 'Dr. David Okafor (psychologist)',
  patel: 'Dr. Rachel Patel (psychologist)',
};

const SCALES: readonly Scale[] = ['PHQ-9', 'GAD-7', 'ASRM', 'ISI', 'C-SSRS', 'WHODAS'];

const dayLabel = (day: number): string =>
  day === 0 ? 'today' : day < 0 ? `day −${Math.abs(day)}` : `day +${day}`;
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const levelText = (level: number | readonly [number, number]): string =>
  typeof level === 'number' ? String(level) : `${level[0]} → ${level[1]}`;

function ageOn(dateOfBirth: string, today: Date): number {
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  const hadBirthday =
    today.getUTCMonth() > born.getUTCMonth() ||
    (today.getUTCMonth() === born.getUTCMonth() && today.getUTCDate() >= born.getUTCDate());
  return today.getUTCFullYear() - born.getUTCFullYear() - (hadBirthday ? 0 : 1);
}

function renderCase(demoCase: DemoCase, today: Date): string {
  const { patient } = demoCase;
  const name = `${patient.firstName} ${patient.lastName}`;
  const lines: string[] = [];
  const push = (...text: string[]): void => { lines.push(...text); };

  push(
    `# ${demoCase.mrn} — ${name}`,
    '',
    `> ${demoCase.headline}`,
    '',
    '| | |',
    '|---|---|',
    `| Age and gender | ${ageOn(patient.dateOfBirth, today)}, ${patient.gender.replace('_', '-')}${patient.preferredName ? ` (goes by ${patient.preferredName})` : ''} |`,
    `| Setting | ${demoCase.setting} |`,
    `| Primary diagnosis | ${patient.primaryIcd10} |`,
    `| Presenting concern | ${cell(patient.primaryConcern)} |`,
    `| Current status | ${patient.status}; risk ${patient.riskLevel} (${patient.riskScore}/100) |`,
    `| Emergency contact | ${patient.emergencyContact.name} (${patient.emergencyContact.relationship}) |`,
    `| Record key | \`${demoCase.key}\` |`,
    '',
    'All days are relative to the date the case is loaded: day −30 is thirty days before, day +7 a week after.',
    '',
    '## Narrative',
    '',
    demoCase.narrative,
    '',
    '## What a clinician should see today',
    '',
    demoCase.todaysQuestion,
    '',
    '## What this case exercises in the product',
    '',
    ...demoCase.demonstrates.map((item) => `- ${item}`),
    '',
    '## Care team',
    '',
    ...demoCase.careTeam.map((member) => `- **${member.role}** — ${CLINICIANS[member.clinician]}`),
    '',
    '## Problem list',
    '',
    '| ICD-10-CM | Description | Since | Notes |',
    '|---|---|---|---|',
    ...demoCase.diagnoses.map((diagnosis) =>
      `| ${diagnosis.icd10}${diagnosis.primary ? ' (primary)' : ''} | ${cell(diagnosis.description)} | ${dayLabel(diagnosis.day)} | ${cell(diagnosis.notes ?? '')} |`),
    '',
    '## Medicines',
    '',
    '| Medicine | Dose | Schedule | From | To | Reason stopped | Logged adherence |',
    '|---|---|---|---|---|---|---|',
    ...demoCase.medications.map((med) => {
      const adherence = med.logged === false
        ? 'not logged (managed elsewhere)'
        : med.frequency === 'as_needed'
          ? 'as needed'
          : med.adherence.map((step) => `${Math.round(step.p * 100)}% from ${dayLabel(step.fromDay)}`).join('; ');
      return `| ${med.name} | ${med.dose} ${med.unit} | ${med.frequency.replace(/_/g, ' ')} | ${dayLabel(med.startDay)} | ${med.stopDay === undefined ? 'current' : dayLabel(med.stopDay)} | ${cell(med.stopReason ?? '')} | ${adherence} |`;
    }),
    '',
    '## Measures',
    '',
  );

  const days = [...new Set(demoCase.assessments.map((assessment) => assessment.day))].sort((a, b) => a - b);
  const used = SCALES.filter((scale) => demoCase.assessments.some((assessment) => assessment.scale === scale));
  push(`| When | ${used.join(' | ')} | Comment |`, `|---|${used.map(() => '---:').join('|')}|---|`);
  for (const day of days) {
    const onDay = demoCase.assessments.filter((assessment) => assessment.day === day);
    const scores = used.map((scale) => {
      const found = onDay.find((assessment) => assessment.scale === scale);
      if (!found) return '';
      const item9 = scale === 'PHQ-9' && found.fixedItems?.[8] ? ` (item 9: ${found.fixedItems[8]})` : '';
      return `${found.score}${item9}`;
    });
    const comment = onDay.map((assessment) => assessment.note).filter(Boolean).join(' ');
    push(`| ${dayLabel(day)} | ${scores.join(' | ')} | ${cell(comment)} |`);
  }

  push(
    '',
    '## Daily check-in course',
    '',
    'Daily rows are generated from these phases with day-to-day variation. Mood, coping, energy and cognition are 1–10 (higher is better); anxiety, stress and anhedonia are 1–10 (higher is worse).',
    '',
    '| Period | Phase | Check-in rate | Mood | Anxiety | Sleep (h) | Substance use |',
    '|---|---|---:|---:|---:|---:|---|',
    ...demoCase.phases.map((phase) => {
      const rate = typeof phase.checkInRate === 'number'
        ? `${Math.round(phase.checkInRate * 100)}%`
        : `${Math.round(phase.checkInRate[0] * 100)}% → ${Math.round(phase.checkInRate[1] * 100)}%`;
      const substance = phase.substance
        ? `${phase.substance.kind}, ${levelText(typeof phase.substance.rate === 'number' ? Math.round(phase.substance.rate * 100) : [Math.round(phase.substance.rate[0] * 100), Math.round(phase.substance.rate[1] * 100)])}% of days`
        : '';
      return `| ${dayLabel(phase.fromDay)} to ${dayLabel(phase.toDay)} | ${cell(phase.label)} | ${rate} | ${levelText(phase.mood)} | ${levelText(phase.anxiety)} | ${levelText(phase.sleepHours)} | ${substance} |`;
    }),
  );

  if (demoCase.suicidalIdeation?.length) {
    push(
      '',
      'Daily suicidal-ideation answers above zero (1 passing thoughts, 2 frequent thoughts, 3 thoughts with a plan): ' +
        demoCase.suicidalIdeation.map((si) => `${dayLabel(si.day)}: ${si.level}`).join(', ') + '.',
    );
  }
  if (demoCase.lifeEvents.length) {
    push('', '**Patient-entered life events**', '', ...demoCase.lifeEvents.map((event) => `- ${dayLabel(event.day)}: ${event.note}`));
  }

  push(
    '',
    '## Appointments',
    '',
    '| When | With | Type | Status | Minutes | Notes |',
    '|---|---|---|---|---:|---|',
    ...demoCase.appointments.map((appointment) =>
      `| ${dayLabel(appointment.day)}, ${String(appointment.hour).padStart(2, '0')}:00 | ${CLINICIANS[appointment.clinician].split(' (')[0]} | ${appointment.type.replace(/_/g, ' ')} | ${appointment.status === 'dna' ? 'did not attend' : appointment.status} | ${appointment.minutes} | ${cell(appointment.notes ?? '')} |`),
    '',
    '## Clinical notes',
  );
  for (const note of demoCase.notes) {
    push(
      '',
      `### ${dayLabel(note.day)} — ${note.type.replace(/_/g, ' ')} — ${CLINICIANS[note.author].split(' (')[0]}${note.isPrivate ? ' — private' : ''}`,
      '',
      note.body,
    );
  }

  push('', '## Journal entries', '');
  for (const entry of demoCase.journal) {
    push(`- **${dayLabel(entry.day)}** (${entry.shared ? 'shared with the care team' : 'private to the patient'}): ${entry.body}`);
  }

  push(
    '',
    '## Risk score history',
    '',
    '| When | Score | Band | Drivers |',
    '|---|---:|---|---|',
    ...demoCase.riskHistory.map((entry) => `| ${dayLabel(entry.day)} | ${entry.score} | ${entry.band} | ${cell(entry.drivers.join('; '))} |`),
    '',
    '## Alerts',
    '',
    `Scripted alerts are listed here. The database also raises threshold alerts automatically for PHQ-9 ≥ 15, GAD-7 ≥ 15, ASRM ≥ 6, C-SSRS ≥ 3 and any daily suicidal-ideation answer above zero. Alerts older than ${demoCase.acknowledgeAlertsOlderThanDays} days are loaded as acknowledged by the primary clinician.`,
    '',
    ...(demoCase.alerts.length
      ? demoCase.alerts.map((alert) => `- **${dayLabel(alert.day)}, ${alert.severity}** — ${alert.title.replace(`${name} — `, '')}: ${alert.body}`)
      : ['- None scripted.']),
  );

  const plan = demoCase.safetyPlan;
  if (plan) {
    const list = (items: readonly string[]): string[] => items.map((item) => `   - ${item}`);
    push(
      '',
      '## Safety plan (Stanley-Brown)',
      '',
      `Completed ${dayLabel(plan.day)} with ${CLINICIANS[plan.completedBy].split(' (')[0]}.`,
      '',
      '1. Warning signs', ...list(plan.warningSigns),
      '2. Things I can do on my own', ...list(plan.internalCoping),
      '3. People and places that distract me', ...list(plan.socialDistractions.map((item) => `${item.name}: ${item.detail}`)),
      '4. People I can ask for help', ...list(plan.supportContacts.map((item) => `${item.name} (${item.relationship})`)),
      `5. Professionals and agencies: ${plan.professionalName}, ${plan.professionalAgency}; 988 Suicide & Crisis Lifeline; ${plan.erAddress}`,
      `6. Making my environment safe: ${plan.meansRestriction}`,
      '',
      `If these steps are not enough: ${plan.emergencySteps}`,
      '',
      'Reasons for living', ...list(plan.reasonsForLiving),
    );
  }

  if (demoCase.agenda?.length) {
    push('', '## Patient agenda for the next visit', '', ...demoCase.agenda.map((item) => `- ${item}`));
  }

  return `${lines.join('\n')}\n`;
}

function renderIndex(today: Date): string {
  return `${[
    '# COPE reference clinical cases',
    '',
    'Ten fictional patients with complete, internally consistent records. They are the fixed reference set for designing, reviewing and testing the clinician web app: every screen in the overhaul plan should make sense when opened on these charts.',
    '',
    '**These are invented people.** Names, dates, phone numbers and histories are fictional; any resemblance to a real person is coincidental. Phone numbers use the reserved 555-01xx range.',
    '',
    'This folder is generated from `packages/db/src/demo-cases/cases/*.ts`. Edit the definitions and run `npm run db:casebook -w @cope/db`; do not edit these files by hand.',
    '',
    '| MRN | Patient | Age | Setting | Picture | Risk |',
    '|---|---|---:|---|---|---|',
    ...DEMO_CASES.map((demoCase) =>
      `| [${demoCase.mrn}](./${demoCase.key}.md) | ${demoCase.patient.firstName} ${demoCase.patient.lastName} | ${ageOn(demoCase.patient.dateOfBirth, today)} | ${demoCase.setting} | ${cell(demoCase.headline)} | ${demoCase.patient.riskLevel} |`),
    '',
    '## What the set covers',
    '',
    '| Capability | Cases |',
    '|---|---|',
    '| Response and remission on PHQ-9 / GAD-7 | REF-0001, REF-0005 |',
    '| Not improving; treat-to-target and caseload review | REF-0002, REF-0006, REF-0007 |',
    '| Suicide care pathway, C-SSRS and safety plan | REF-0004 (also REF-0007 for low-risk item 9) |',
    '| Mania early warning and lab monitoring | REF-0003 |',
    '| Disengagement and outreach | REF-0006 |',
    '| Antipsychotic switch and metabolic monitoring | REF-0008 |',
    '| Substance use, relapse and 42 CFR Part 2 consent | REF-0009 |',
    '| Relapse prevention and early warning signs | REF-0010 |',
    '| Collaborative care registry | REF-0001, REF-0006, REF-0010 |',
    '| Coordinated specialty care | REF-0008 |',
    '',
    '## How the data is built',
    '',
    '- Each case is a script: phases of daily check-in behaviour, scored instruments with fixed totals, notes, appointments, medicines and alerts, all dated relative to the day of loading.',
    '- `generate.ts` expands the script into daily rows deterministically. The same case on the same date always produces the same rows and ids.',
    '- `seed.ts` inserts with `ON CONFLICT DO NOTHING`. Running it again later only appends the days that have passed; it never updates or deletes clinical rows. Patients carry `research_cohort = \'reference_case\'` and MRNs `REF-0001` to `REF-0010`.',
    '- The live simulator skips these patients so that their scripted course is not overwritten.',
    '- Secure messages are not seeded because message bodies are encrypted with the deployment key.',
    '- Laboratory values, PCL-5, AUDIT, MoCA and similar results appear in the notes only: the schema has no table for them yet. That gap is intentional input for the plan.',
    '',
    '## Clinical review status',
    '',
    'Clinical content reviewed and approved by Sanjay Udoshi, MD, on 2026-12-28 (decision 3 in the overhaul plan). The patients are fictional and the set is for product design, review and testing; later changes to a case need a fresh sign-off.',
    '',
  ].join('\n')}`;
}

const problems = DEMO_CASES.flatMap(validateCase);
if (problems.length > 0) {
  process.stderr.write(`Case definitions are invalid:\n  ${problems.join('\n  ')}\n`);
  process.exit(1);
}

const today = new Date();
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'README.md'), renderIndex(today));
for (const demoCase of DEMO_CASES) {
  writeFileSync(join(OUT_DIR, `${demoCase.key}.md`), renderCase(demoCase, today));
}
process.stdout.write(`Wrote ${DEMO_CASES.length + 1} files to ${OUT_DIR}\n`);
