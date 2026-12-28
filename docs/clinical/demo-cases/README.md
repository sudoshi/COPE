# COPE reference clinical cases

Ten fictional patients with complete, internally consistent records. They are the fixed reference set for designing, reviewing and testing the clinician web app: every screen in the overhaul plan should make sense when opened on these charts.

**These are invented people.** Names, dates, phone numbers and histories are fictional; any resemblance to a real person is coincidental. Phone numbers use the reserved 555-01xx range.

This folder is generated from `packages/db/src/demo-cases/cases/*.ts`. Edit the definitions and run `npm run db:casebook -w @cope/db`; do not edit these files by hand.

| MRN | Patient | Age | Setting | Picture | Risk |
|---|---|---:|---|---|---|
| [REF-0001](./case-01-okonkwo-reyes.md) | Maya Okonkwo-Reyes | 34 | Collaborative care in primary care | Recurrent major depression responding to sertraline and behavioural activation; now in remission | low |
| [REF-0002](./case-02-whitaker.md) | Daniel Whitaker | 52 | Specialty outpatient psychiatry | Depression not improving after two adequate antidepressant trials, with insomnia and regular alcohol use | moderate |
| [REF-0003](./case-03-raman.md) | Priya Raman | 27 | Specialty outpatient psychiatry | Bipolar I disorder, euthymic for months, now in an emerging hypomanic episode with falling sleep and missed lithium | high |
| [REF-0004](./case-04-bell.md) | Marcus Bell | 41 | Specialty outpatient psychiatry | Severe depression with a recent suicidal crisis: active ideation with intent, firearm at home, now three weeks into a safety-planned recovery | high |
| [REF-0005](./case-05-vasquez.md) | Elena Vasquez | 23 | Specialty outpatient psychiatry | Generalised anxiety with panic attacks in a graduate student, improving on escitalopram and CBT with a high-stakes deadline ahead | low |
| [REF-0006](./case-06-hanley.md) | Robert Hanley | 68 | Collaborative care in primary care | Late-life depression with diabetes and coronary disease; partial response, then silence — no check-in for over two weeks and a missed visit | high |
| [REF-0007](./case-07-rahman.md) | Aisha Rahman | 31 | Specialty outpatient psychiatry | Postpartum depression with anxiety and intrusive thoughts in a breastfeeding mother; partial response at twelve weeks | moderate |
| [REF-0008](./case-08-nguyen.md) | Tyler Nguyen | 19 | Coordinated specialty care | First-episode psychosis in a 19-year-old: positive symptoms controlled, antipsychotic switched for prolactin and weight, metabolic monitoring now due | moderate |
| [REF-0009](./case-09-ellis.md) | Jordan Ellis | 29 | Specialty outpatient psychiatry | PTSD with alcohol use disorder: improving through trauma-focused therapy, with a brief relapse around an anniversary | moderate |
| [REF-0010](./case-10-lindqvist.md) | Grace Lindqvist | 45 | Collaborative care in primary care | Recurrent depression in sustained remission on a relapse-prevention plan, with insomnia and her own early warning signs now re-emerging | low |

## What the set covers

| Capability | Cases |
|---|---|
| Response and remission on PHQ-9 / GAD-7 | REF-0001, REF-0005 |
| Not improving; treat-to-target and caseload review | REF-0002, REF-0006, REF-0007 |
| Suicide care pathway, C-SSRS and safety plan | REF-0004 (also REF-0007 for low-risk item 9) |
| Mania early warning and lab monitoring | REF-0003 |
| Disengagement and outreach | REF-0006 |
| Antipsychotic switch and metabolic monitoring | REF-0008 |
| Substance use, relapse and 42 CFR Part 2 consent | REF-0009 |
| Relapse prevention and early warning signs | REF-0010 |
| Collaborative care registry | REF-0001, REF-0006, REF-0010 |
| Coordinated specialty care | REF-0008 |

## How the data is built

- Each case is a script: phases of daily check-in behaviour, scored instruments with fixed totals, notes, appointments, medicines and alerts, all dated relative to the day of loading.
- `generate.ts` expands the script into daily rows deterministically. The same case on the same date always produces the same rows and ids.
- `seed.ts` inserts with `ON CONFLICT DO NOTHING`. Running it again later only appends the days that have passed; it never updates or deletes clinical rows. Patients carry `research_cohort = 'reference_case'` and MRNs `REF-0001` to `REF-0010`.
- The live simulator skips these patients so that their scripted course is not overwritten.
- Secure messages are not seeded because message bodies are encrypted with the deployment key.
- Laboratory values, PCL-5, AUDIT, MoCA and similar results appear in the notes only: the schema has no table for them yet. That gap is intentional input for the plan.

## Clinical review status

Clinical content reviewed and approved by Sanjay Udoshi, MD, on 2026-12-28 (decision 3 in the overhaul plan). The patients are fictional and the set is for product design, review and testing; later changes to a case need a fresh sign-off.
