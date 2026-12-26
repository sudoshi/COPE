# COPE Pilot Readiness & Digital Navigator Guide (Wave 6.4)

> **Purpose:** Prepare pilot clinics, clinicians, Digital Navigators, and engineering/compliance leads for COPE's first real-patient pilot while protecting human dignity, clinical safety, and regulatory boundaries.
>
> **Related Source Documents:**
> - Primary Stickiness Goalset: [`docs/strategy/08-STICKINESS-ASSESSMENT-AND-CHECKLIST.md`](../strategy/08-STICKINESS-ASSESSMENT-AND-CHECKLIST.md)
> - Master Development Plan: [`docs/strategy/09-HUMAN-CENTERED-STICKINESS-DEVELOPMENT-PLAN.md`](../strategy/09-HUMAN-CENTERED-STICKINESS-DEVELOPMENT-PLAN.md)
> - Clinical Threshold Dossier (DG-2): [`docs/clinical/THRESHOLD-DOSSIER.md`](../clinical/THRESHOLD-DOSSIER.md)
> - External Engagements & Regulatory Track: [`docs/compliance/EXTERNAL-ENGAGEMENTS.md`](../compliance/EXTERNAL-ENGAGEMENTS.md)
> - Compliance Verification Log: [`docs/compliance/VERIFICATION-LOG.md`](../compliance/VERIFICATION-LOG.md)
> - Field Encryption Specification: [`docs/security/FIELD-ENCRYPTION.md`](../security/FIELD-ENCRYPTION.md)
> - Quality Traceability: [`docs/quality/TRACEABILITY.md`](../quality/TRACEABILITY.md)

---

## 1. The 5-Minute Digital Navigator Warm-Start Script

Evidence across digital psychiatry pilots shows that a brief human warm-start with a Digital Navigator or care coordinator lifts 30-day retention dramatically compared to emailing a download link alone.

### Step 1 — Lead with Clinic-Room Payoff (60 seconds)
> *"COPE isn't homework and it isn't grading you. It's a quiet way to capture how your weeks actually felt so when you sit down with your clinician, you don't have to try to remember the last 14 days from memory. Before your next visit, it turns your check-ins into a short Pre-Visit Story you control."*

### Step 2 — Demonstrate the Heavy-Day Button First (45 seconds)
> *"On hard days when even sliders feel like too much, tap **Today feels heavy**. One tap saves that today was tough — no required text, no broken streaks, no guilt."*

### Step 3 — Set Privacy & Notification Boundaries Together (90 seconds)
1. **Lock-screen privacy:** Confirm notifications never show diagnoses, mood numbers, or medication names (*"A quiet moment for you, whenever you're ready"*).
2. **Quiet hours & low frequency:** Help the patient pick **one** calm daily window (or **No reminders for now**), plus quiet hours (default 10 PM – 8 AM). Reassure them COPE automatically backs off if nudges go unanswered.
3. **Journal privacy default:** Show the **Private (Only Me)** pill on Journal entries — nothing is shared with the clinic unless they intentionally toggle it on.
4. **Access transparency:** Point out **Who Viewed My Data** inside Profile so they can verify every clinical view themselves.
5. **Optional biometric lock:** Ask whether they share their phone with anyone; enable Face ID / App Lock if helpful.

### Step 4 — Clarify the Crisis Boundary Warmly & Clearly (45 seconds)
> *"Messages in COPE go to your care team during clinic hours (typically within 1 business day). It is **not** a 24/7 emergency monitor. If you ever feel unsafe or in crisis, **988** and **741741** are always one tap away — even offline — along with your personal Safety Plan."*

### Step 5 — Complete One 15-Second Check-In Together (60 seconds)
- Walk through their first Quick Check-In right in the room so they feel how fast (<20s) and gentle it is, then schedule a brief 2-minute check at their next clinic visit to look at their **Pre-Visit Story** together (*closing the Witness Loop*).

---

## 2. Clinician Habit Loop (How to Make COPE Effortless in 90 Seconds/Visit)

1. **Before the visit (30s):** Open the patient's **Pre-Visit Story & Shared Agenda** card in COPE Web (`PatientDetailPage`) to review their 14-day mood/sleep rhythm, medication log, and the questions they chose to share.
2. **During the visit (30s):** Acknowledge one concrete thing they logged (*"I saw sleep dipped early last week and you wanted to ask about morning grogginess"*). Feeling genuinely **witnessed** is the #1 driver of long-term adherence.
3. **Between visits (30s, optional):** Use a 1-tap **Structured Check-In Prompt** in COPE Web (`MessagesPage`) after a medication adjustment or rough week (*"How is the new medication settling?"*) and tap **Acknowledge** when they reply so they see an explicit *"Seen by care team"* confirmation.
4. **Caseload triage without alert fatigue:** Use the non-interruptive **Not on track** filter (`PatientsPage`, backed by PHQ-9 MCID = 5 pts, GAD-7 MCID = 4 pts, ASRM ≥ 6) during scheduled clinical reviews rather than turning on noisy routine push alerts.

---

## 3. Real-Patient Pilot Gate Checklist (Wave 6.4 Sign-Off)

No real patient is onboarded onto production until every gate below has recorded owner sign-off:

| Gate | Requirement | Verification / Artifact | Status |
|---|---|---|---|
| **G1 — Clinical Threshold Sign-Off (DG-2 / OQ-004)** | Written clinical advisor approval on all `ALERT_THRESHOLDS`, relapse rules, C-SSRS screener bands, and WHODAS simple-score bands | [`docs/clinical/THRESHOLD-DOSSIER.md`](../clinical/THRESHOLD-DOSSIER.md) | Pending Advisor Sign-Off |
| **G2 — Cross-Platform Scoring Parity (DG-1)** | 100% pass across all 7 scales (`PHQ-9`, `GAD-7`, `ASRM`, `ISI`, `C-SSRS`, `WHODAS`, `QIDS-SR`) in TypeScript (`scoring-conformance.test.ts`), Swift (`CopeCore` XCTest — Wave 5.1), and Kotlin (JUnit — Wave 6.1) | `packages/shared/fixtures/scoring/*.json` | TS 111/111 Passing; Swift Wave 5.1 |
| **G3 — Tier 4 Anti-Feature & Zero-PHI Hygiene** | Zero ad/tracking SDKs, neutral allowlisted push payloads, zero guilt-streak copy, zero raw GPS in passive health, zero PHI in `stickiness_telemetry_events` or journal `audit_log` | `apps/api/src/services/tier4-guardrails.test.ts` + iOS NSE/Widget tests | Automated CI Gate Passing |
| **G4 — Device & Physical Hardware Verification** | Physical iPhone verification of Secure Enclave biometric lock, app-switcher blur, on-device voice dictation stop-on-lock, offline Safety Plan (<200ms), and pre-production live clinician round-trip | [`docs/IOS-TESTFLIGHT-CHECKLIST.md`](../IOS-TESTFLIGHT-CHECKLIST.md) & [`docs/IOS-DICTATION-CHECKLIST.md`](../IOS-DICTATION-CHECKLIST.md) | Pending Pre-Prod Device Run |
| **G5 — Regulatory & Store Compliance** | Non-Device CDS classification memo (FDA Jan 6, 2026 guidance), HIPAA Security Risk Assessment, BAA inventory (incl. AI provider if AI reflection enabled), App Store 1.4.1 / 5.1.1 / 5.1.3 & Play Health declarations | [`docs/compliance/EXTERNAL-ENGAGEMENTS.md`](../compliance/EXTERNAL-ENGAGEMENTS.md) & [`docs/compliance/VERIFICATION-LOG.md`](../compliance/VERIFICATION-LOG.md) | Pending Legal/Compliance Sign-Off |
| **G6 — Accessibility & Language Equity (Wave 6.2)** | WCAG 2.2 AA audit (Dynamic Type AX5, VoiceOver, Reduce Motion, 3.2.6 Consistent Help, 3.3.7 Redundant Entry, 3.3.8 Accessible Auth) + Spanish (`es-US`) localization plan | Wave 6.2 Audit | Pending Wave 5–6 Completion |
| **G7 — Healthy Stickiness Telemetry Baseline** | First-party zero-PHI dashboard live (`StickinessSummaryCard`) monitoring D7/D30 retention, Bad-Day Recovery, median Quick-Log time (target ≤20s), Pre-Visit share rate, and auto-taper rate (target <15%) | `GET /api/v1/metrics/stickiness/summary` | Live in Web Dashboard |

---

## 4. Pilot Review Cadence (First 30 Days)

- **Weekly 15-minute clinic huddle:** Review aggregate **Stickiness & Engagement** metrics on the dashboard (never individual surveillance).
  - If **auto-taper or mute rate > 15%**, immediately soften default notification frequency.
  - If **median Quick-Log time > 20s**, audit friction in the check-in flow.
  - If **Bad-Day Recovery** dips, review return-after-gap messaging and clinician acknowledgement lag.
- **Stop-ship / pause trigger:** Any scoring mismatch (`SCORE_MISMATCH`), unintended PHI exposure on a lock screen or log, or broken 988 offline crisis path immediately pauses new patient enrollment until resolved and verified.
