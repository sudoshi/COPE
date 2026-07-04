# COPE — Clinical Threshold Dossier (Advisor Sign-Off)

**Document status:** DRAFT — awaiting clinical advisor engagement (DG-2)
**Date prepared:** 2026-07-03
**Prepared under:** Phase 0.1 of `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`
**Governing decisions:** `docs/artifacts/DECISIONS.md` OQ-004; risk register R2; decision gates DG-2, DG-6

---

## 1. Purpose and Standing Advisory

> **Every numeric value in this dossier is PROVISIONAL.** All values are
> engineering starting points chosen during development. **None has been
> reviewed or signed off by a licensed clinician.** Per OQ-004 and risk R2,
> sign-off of every value below is a **hard gate for any pilot deployment**
> (plan Phase 8 exit criteria). This dossier is the review instrument: it puts
> each value, what it triggers, and its literature rationale (or the honest
> absence of one) in front of the advisor, with a disposition column to record
> the outcome.

Instructions for the advisor: for each row of the sign-off tables in §6,
record initials, date, and a disposition of **accept**, **modify** (with the
replacement value and rationale), or **defer** (with the condition for
revisiting). A value with no disposition is not deployable to a pilot.

Scope of sign-off requested (matches DG-2):

1. Alert-rule thresholds RULE-001…RULE-008 (§2)
2. Assessment severity cutoffs for all seven instruments (§3)
3. Composite risk-score weights and bands (§4)
4. Escalation semantics attached to each trigger (§2, §5)

---

## 2. Alert-Rule Thresholds (RULE-001 … RULE-008)

Sources of truth in code:
- `packages/shared/src/constants/index.ts` → `ALERT_THRESHOLDS`
- `apps/api/src/workers/rules-engine.ts` (RULE-005/006/007 constants are
  currently hardcoded in the worker, not in shared constants — flagged in §7)
- DB triggers in `packages/db/migrations/004_expanded_daily_entry.sql` /
  `005_validated_assessments.sql` (RULE-004 and assessment-driven alerts)

| Rule | Parameter | Current value | What it triggers | Literature rationale |
|---|---|---|---|---|
| RULE-001 Mood decline | `MOOD_DECLINE_WARNING_DELTA` | 7-day mood average ≥ **2.5** points (1–10 scale) below 28-day baseline | WARNING alert to care team | **No direct literature anchor.** Engineering starting point. The 7d-vs-28d baseline construction follows digital-phenotyping convention; the delta magnitude needs clinical calibration against false-positive tolerance. |
| RULE-001 Mood decline | `MOOD_DECLINE_CRITICAL_DELTA` | Delta ≥ **3.5** points | CRITICAL alert + WebSocket broadcast | Same as above. |
| RULE-002 Missed check-in | `MISSED_CHECK_IN_WARNING_DAYS` | **3** consecutive missed daily check-ins | WARNING alert | **No direct literature anchor.** Disengagement is an evidence-backed risk marker (post-discharge disengagement is treated as a high-risk window in the risk-score literature summarized in `riskScoring.ts` R04), but the specific 3-day cut is unvalidated. |
| RULE-002 Missed check-in | `MISSED_CHECK_IN_CRITICAL_DAYS` | **5** consecutive missed check-ins | CRITICAL alert | Same as above. |
| RULE-003 Trigger escalation | `TRIGGER_ESCALATION_SEVERITY` / `TRIGGER_ESCALATION_DAYS` | Any patient-logged trigger rated ≥ **7**/10 on ≥ **3** consecutive days | WARNING alert | **No direct literature anchor.** Engineering starting point. |
| RULE-004 Safety symptom | (no numeric threshold) | Any safety-flagged symptom in a daily entry (DB trigger `handle_safety_symptom()`) | Immediate CRITICAL alert + safety event, broadcast in real time by the worker | Categorical, not numeric: any endorsement of a safety symptom escalates. Consistent with zero-miss posture for SI-adjacent signals; advisor to confirm symptom list and severity mapping. |
| RULE-005 Medication adherence | `MISSED_THRESHOLD` (hardcoded in `rules-engine.ts`) | Active medication logged **not taken** on ≥ **3** days within the lookback window | WARNING alert | **Indirect anchor:** medication non-adherence carries AOR ≈ 3.09 for relapse in the meta-analytic literature cited in `riskScoring.ts` (R06). The 3-day cut itself is unvalidated. |
| RULE-006 Sleep disruption | `MIN_HOURS`, `LOOKBACK_DAYS` (hardcoded) | Sleep < **5 h** on **5** consecutive days | WARNING alert | **Indirect anchor:** short sleep and insomnia are associated with SI/attempt (meta-analytic OR ≈ 2.1–3.0, as cited in `riskScoring.ts` R08); sleep disruption is a leading indicator for mania. The 5h/5d cut is unvalidated; note bipolar patients may warrant a *reduced-need-for-sleep* rule (mania pole) that this rule does not capture. |
| RULE-007 Exercise decline | `LOOKBACK_DAYS` (hardcoded) | No exercise logged across ≥ **7** submitted entries | INFO alert (non-interruptive) | **No direct literature anchor.** Deliberately lowest severity; consistent with the anti-alert-fatigue guardrail (plan §3.4). |
| RULE-008 Journal sentiment | (LLM categorical output, not numeric) | AI-classified `crisis_indicators=true` → CRITICAL; `sentiment="concerning"` → WARNING. Only runs when AI is compliance-gated on (BAA signed or local inference). | CRITICAL or WARNING alert | **No validated instrument.** LLM judgment on defined criteria ("concerning" = hopelessness, worthlessness, passive SI; "crisis" = explicit active SI). Advisor must review the classification criteria, the failure mode (malformed responses are silently skipped), and whether an LLM may occupy this role at all pre-pilot. |

Alert de-duplication semantics (advisor should confirm): a rule will not
re-fire while an open (unacknowledged, un-auto-resolved) alert for the same
rule exists for the patient.

---

## 3. Assessment Severity Cutoffs

Sources of truth in code: `packages/shared/src/scoring/{phq-9,gad-7,isi,asrm}.ts`;
DB trigger in `packages/db/migrations/005_validated_assessments.sql`; patient-facing
result copy in `apps/mobile/app/assessments/[scale].tsx`.

**Implementation honesty note:** of the seven instruments the platform
supports, only **four** (PHQ-9, GAD-7, ISI, ASRM) have scoring/banding
implemented in the shared scoring package. **C-SSRS** is handled by a DB
trigger plus screener copy. **WHODAS 2.0 and QIDS-SR are accepted by the
backend but have no implemented scoring bands anywhere** — rows for them below
document the published bands they *should* adopt, pending advisor confirmation.

### 3.1 PHQ-9 (depression)

Implemented bands (`phq-9.ts`), matching Kroenke et al. 2001:

| Score | Band |
|---|---|
| 0–4 | minimal |
| 5–9 | mild |
| 10–14 | moderate |
| 15–19 | moderately severe |
| 20–27 | severe |

Additional triggers:
- **Item 9 > 0** sets flag `suicidal_ideation_item_positive` (direct SI screen).
- **DB trigger:** total ≥ **20** → alert flagged for immediate clinical review.
- **Mobile app** treats ≥ **15** as the alert threshold in patient-facing copy
  ("your care team has been notified" at ≥ 20; "consider contacting your care
  team" at 15–19). Advisor to confirm the 15 vs 20 split.

Rationale: bands per Kroenke, Spitzer & Williams 2001 (original validation).
Reliable change ≈ **5 points** (Jacobson–Truax method applied to PHQ-9;
McMillan, Gilbody & Richards 2010); **remission < 5** — both already adopted by
plan Phase 7.2 for treat-to-target logic and requiring the same sign-off.

### 3.2 GAD-7 (anxiety)

Implemented bands (`gad-7.ts`), matching Spitzer et al. 2006:

| Score | Band |
|---|---|
| 0–4 | minimal |
| 5–9 | mild |
| 10–14 | moderate |
| 15–21 | severe |

MCID ≈ **4 points** (Toussaint et al. 2020; the plan uses this for
reliable-change tracking). Mobile copy flags ≥ 15 as "consider contacting your
care team."

### 3.3 ISI (insomnia)

Implemented bands (`isi.ts`), matching Bastien, Vallières & Morin 2001:

| Score | Band |
|---|---|
| 0–7 | no clinically significant insomnia |
| 8–14 | subthreshold |
| 15–21 | moderate |
| 22–28 | severe |

Morin et al. 2011 supports ≥ 10 as a community-detection cutoff and defines
treatment-response change scores — relevant if ISI is later wired into alerts
(it currently is not). **Terminology note:** the ISI has **no LOINC code**; the
code previously recorded in constants (89794-0) does not exist
(see `docs/compliance/VERIFICATION-LOG.md`, 2026-07-03).

### 3.4 ASRM (mania)

Implemented (`asrm.ts`): positive screen at total ≥ **6**
(`ASRM_POSITIVE_SCREEN_CUTOFF`), banded `high_probability` / `low_probability`.

Rationale: Altman et al. 1997 — cutoff ≥ 6 yields sensitivity 85.5%,
specificity 87.3% for manic/hypomanic episode. Mobile copy at ≥ 6: "Possible
manic or hypomanic episode. Please contact your care team."

### 3.5 C-SSRS (suicidality)

No shared scoring module; behavior is split across two surfaces:

| Surface | Value | Behavior |
|---|---|---|
| DB trigger (`005_validated_assessments.sql`) | score ≥ **3** | CRITICAL alert: "indicates active suicidal ideation with intent. Immediate clinical review required." + 988 in alert body |
| Mobile screener copy | ≥ **2** | "Elevated suicidal ideation. Your care team has been notified. If you are in crisis, call or text 988 now." |
| Mobile screener copy | ≥ **1** | "Passive ideation noted. Your care team will follow up." |

Rationale: Posner et al. 2011 (C-SSRS validation; ideation levels 3–5 = ideation
with method/intent/plan carry escalating risk). **The mapping of a single
numeric "score" onto C-SSRS ideation levels needs explicit advisor review** —
the C-SSRS is ordinal-categorical, not a sum score, and the ≥2 (mobile) vs ≥3
(DB trigger) inconsistency must be resolved as part of sign-off.

**Regulatory note (plan guardrail 8 / DG-6):** time-critical (≤ 24 h)
suicide-risk alerting is the identified FDA Class II trigger. The C-SSRS
escalation path sits closest to that line; its design belongs to the Phase 8
regulatory workstream as well as to this clinical sign-off.

### 3.6 WHODAS 2.0 (functioning/disability) — IMPLEMENTED, BANDS PROVISIONAL

Scoring landed 2026-07-03 in `packages/shared/src/scoring/whodas.ts`
(12-item simple-sum, raw 0–48 plus percent, per the WHO manual — Üstün et
al., WHO 2010) with conformance fixtures. WHO publishes no canonical
severity cutoffs, so the implemented bands are engineering provisionals
and are marked as such in the module header:

| Raw sum (0–48) | Band |
|---|---|
| 0–4 | none |
| 5–14 | mild |
| 15–24 | moderate |
| 25–36 | severe |
| 37–48 | extreme |

**Advisor to confirm or replace these bands before WHODAS results drive any
UI copy or alerting.** No LOINC code exists for WHODAS (verification log,
2026-07-03).

### 3.7 QIDS-SR (depression, 16-item) — IMPLEMENTED, PENDING SIGN-OFF

Scoring landed 2026-07-03 in `packages/shared/src/scoring/qids-sr.ts` using
the published domain-max method (max within sleep/appetite-weight/psychomotor
domains; Rush et al. 2003) with conformance fixtures, including an SI flag on
item 12. Published bands implemented as-is:

| Score | Band |
|---|---|
| 0–5 | none |
| 6–10 | mild |
| 11–15 | moderate |
| 16–20 | severe |
| 21–27 | very severe |

No LOINC code found (verification log, 2026-07-03).

---

## 4. Composite Risk Score (`apps/api/src/services/riskScoring.ts`)

Ten graduated rules, over-allocated to a maximum of 132 and capped at 100.
Weights and the literature anchors claimed in code:

| Rule | Signal | Max weight | Anchor cited in code |
|---|---|---|---|
| R01 | C-SSRS ideation (graduated + recency decay) | 35 | OR 1.5–6.9 per ideation level (Columbia validation, Posner 2011) |
| R02 | PHQ-9 severity + trajectory | 20 | MCID 5 pts; Jacobson–Truax decay model |
| R03 | Low-mood streak | 15 | Digital-phenotyping evidence (unspecified) |
| R04 | Engagement / missed check-ins | 12 | Post-discharge disengagement as high-risk window |
| R05 | ASRM mania screen | 10 | Altman 1997, sensitivity 85.5% at cutoff 6 |
| R06 | Medication non-adherence | 10 | AOR 3.09 relapse (meta-analysis) |
| R07 | Social withdrawal | 8 | Dose-response with SI (MDD studies) |
| R08 | Sleep disruption | 7 | OR 2.10–3.0 for SI/attempt (meta-analysis) |
| R09 | GAD-7 anxiety trajectory | 7 | Comorbid anxiety amplifies depression risk |
| R10 | PHQ-9 item 9 SI screen | 8 | Direct SI question |

Bands: **0–24 low · 25–49 moderate · 50–74 high · 75–100 critical.**

Sign-off must cover: each weight, the graduation curves, the over-allocation
design (multiple co-occurring risks intentionally saturate to critical), and
the band cutoffs. Phase 8 additionally requires a bias/fairness review before
pilot (Coley 2021: suicide-risk models underperform for Black and AI/AN
patients; Belsher 2019: PPV ≤ 0.01 at population base rates — risk must be
presented as a flag prompting assessment, never a verdict).

---

## 5. Escalation Semantics Attached to Sign-Off

The advisor is signing not only values but what happens when they fire:

- WARNING → dashboard alert feed; non-interruptive.
- CRITICAL → alert feed + real-time WebSocket broadcast to connected
  clinicians. **No response-time SLA is currently enforced in product** —
  the escalation SLA protocol is a named advisor deliverable
  (`docs/compliance/EXTERNAL-ENGAGEMENTS.md` §1) and a Phase 5.2 build item.
- No automated escalation beyond the alert exists today (risk R6): no
  emergency-contact pathway, no automatic 911/988 dispatch. Patient-facing
  crisis copy (988 / 741741) is surfaced in the app.

---

## 6. Sign-Off Tables

Disposition: **accept** / **modify** (record replacement + rationale) / **defer**.

### 6.1 Alert-rule values

| # | Value | Current | Advisor initials | Date | Disposition | Notes |
|---|---|---|---|---|---|---|
| 1 | RULE-001 warning delta | 2.5 pts | | | | |
| 2 | RULE-001 critical delta | 3.5 pts | | | | |
| 3 | RULE-002 warning days | 3 d | | | | |
| 4 | RULE-002 critical days | 5 d | | | | |
| 5 | RULE-003 severity cut | ≥ 7/10 | | | | |
| 6 | RULE-003 consecutive days | 3 d | | | | |
| 7 | RULE-004 any-safety-symptom → CRITICAL | categorical | | | | |
| 8 | RULE-005 missed-med days | 3 d | | | | |
| 9 | RULE-006 sleep floor | < 5 h | | | | |
| 10 | RULE-006 consecutive days | 5 d | | | | |
| 11 | RULE-007 no-exercise days | 7 d | | | | |
| 12 | RULE-008 LLM criteria ("concerning"/"crisis") | categorical | | | | |

### 6.2 Assessment cutoffs

| # | Value | Current | Advisor initials | Date | Disposition | Notes |
|---|---|---|---|---|---|---|
| 13 | PHQ-9 bands | 5/10/15/20 | | | | |
| 14 | PHQ-9 item-9 flag | any > 0 | | | | |
| 15 | PHQ-9 DB-trigger alert | ≥ 20 | | | | |
| 16 | PHQ-9 mobile alert copy | ≥ 15 | | | | |
| 17 | GAD-7 bands | 5/10/15 | | | | |
| 18 | ISI bands | 8/15/22 | | | | |
| 19 | ASRM positive screen | ≥ 6 | | | | |
| 20 | C-SSRS DB-trigger CRITICAL | ≥ 3 | | | | |
| 21 | C-SSRS mobile escalation copy | ≥ 1 / ≥ 2 | | | | |
| 22 | WHODAS bands | none (to define) | | | | |
| 23 | QIDS-SR bands | none (Rush 2003 proposed) | | | | |

### 6.3 Risk score

| # | Value | Current | Advisor initials | Date | Disposition | Notes |
|---|---|---|---|---|---|---|
| 24 | R01–R10 weights | 35/20/15/12/10/10/8/7/7/8 | | | | |
| 25 | Risk bands | 25/50/75 | | | | |
| 26 | Over-allocation cap design | max 132 → cap 100 | | | | |

---

## 7. Engineering Follow-Ups Surfaced by This Dossier

(Not blocking sign-off; recorded so they are not lost.)

1. ~~RULE-005/006/007 constants are hardcoded in `rules-engine.ts` rather than
   in `ALERT_THRESHOLDS`~~ — **done 2026-07-03**: all three now live in
   `ALERT_THRESHOLDS` (`MED_NONADHERENCE_MISSED_DAYS`,
   `SLEEP_DISRUPTION_MIN_HOURS`/`_DAYS`, `EXERCISE_INACTIVITY_DAYS`).
2. C-SSRS ≥ 2 (mobile) vs ≥ 3 (DB trigger) inconsistency — resolve per advisor
   disposition (row 20/21).
3. PHQ-9 ≥ 15 (mobile copy) vs ≥ 20 (DB trigger) split — confirm intent
   (rows 15/16).
4. ~~WHODAS/QIDS-SR scoring modules must be implemented in
   `packages/shared/src/scoring/`~~ — **done 2026-07-03** (both implemented
   with conformance fixtures; see §3.6–3.7). Band sign-off still required
   before patient-facing result copy.

---

## 8. References

- Kroenke K, Spitzer RL, Williams JBW. The PHQ-9: validity of a brief depression severity measure. *J Gen Intern Med.* 2001;16(9):606–613.
- McMillan D, Gilbody S, Richards D. Defining successful treatment outcome in depression using the PHQ-9: a comparison of methods. *J Affect Disord.* 2010;127(1–3):122–129. (Reliable change ≈ 5 points; remission < 5.)
- Spitzer RL, Kroenke K, Williams JBW, Löwe B. A brief measure for assessing generalized anxiety disorder: the GAD-7. *Arch Intern Med.* 2006;166(10):1092–1097.
- Toussaint A, Hüsing P, Gumz A, et al. Sensitivity to change and minimal clinically important difference of the 7-item Generalized Anxiety Disorder Questionnaire (GAD-7). *J Affect Disord.* 2020;265:395–401. (MCID ≈ 4 points.)
- Bastien CH, Vallières A, Morin CM. Validation of the Insomnia Severity Index as an outcome measure for insomnia research. *Sleep Med.* 2001;2(4):297–307.
- Morin CM, Belleville G, Bélanger L, Ivers H. The Insomnia Severity Index: psychometric indicators to detect insomnia cases and evaluate treatment response. *Sleep.* 2011;34(5):601–608.
- Altman EG, Hedeker D, Peterson JL, Davis JM. The Altman Self-Rating Mania Scale. *Biol Psychiatry.* 1997;42(10):948–955.
- Posner K, Brown GK, Stanley B, et al. The Columbia–Suicide Severity Rating Scale: initial validity and internal consistency findings from three multisite studies with adolescents and adults. *Am J Psychiatry.* 2011;168(12):1266–1277.
- Rush AJ, Trivedi MH, Ibrahim HM, et al. The 16-item Quick Inventory of Depressive Symptomatology (QIDS), clinician rating (QIDS-C), and self-report (QIDS-SR). *Biol Psychiatry.* 2003;54(5):573–583.
- Üstün TB, Kostanjsek N, Chatterji S, Rehm J (eds). *Measuring Health and Disability: Manual for WHO Disability Assessment Schedule (WHODAS 2.0).* Geneva: World Health Organization; 2010.
- Belsher BE, Smolenski DJ, Pruitt LD, et al. Prediction models for suicide attempts and deaths: a systematic review and simulation. *JAMA Psychiatry.* 2019;76(6):642–651.
- Coley RY, Johnson E, Simon GE, Cruz M, Shortreed SM. Racial/ethnic disparities in the performance of prediction models for death by suicide after mental health visits. *JAMA Psychiatry.* 2021;78(7):726–734.
