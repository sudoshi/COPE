# COPE Comprehensive Development Plan

**Document ID:** ACUM-COPE-DEV-001
**Derived from:** `COPE_Project_Overview.docx` (ACUM-COPE-001, June 27 2026) — the consolidated strategy series (Parts I–IV)
**Grounded against:** repository state as of **July 3 2026** (commit `cdedca3`)
**Status:** Living plan — check off todos as they land; re-baseline at each phase gate

---

## 1. How to Read This Plan

The strategy overview defines **five pillars** (Communication; Engagement & Efficacy; Safety; Trust & Privacy; Clinical Validation & Interoperability), **eight workstreams** (W1–W8), a **native build roadmap** (P0–P8), and **four horizons** (0–4 / 3–8 / 6–14 / 12+ months). This plan flattens all of that into **nine executable phases plus three continuous tracks**, sequenced dependency-first, with concrete todos.

Each todo carries tags:

- **Effort:** `S` ≈ 1–2 wk · `M` ≈ 1–2 mo · `L` ≈ 3–6 mo
- **Surface:** `[api]` `[db]` `[web]` `[ios]` `[android]` `[shared]` `[infra]` `[clinical]` `[compliance]` `[docs]`
- **Source:** the workstream (W1–W8), native phase (P0–P8), or risk (R1–R9) it discharges

> **Hard rule inherited from project rules:** the authentication system is protected — *additions only*, never modifications (see `.claude/rules/auth-system.md`). Every phase below respects this.

---

## 2. Current-State Snapshot (July 3 2026 — deltas vs. the strategy doc)

The overview was written June 27 2026. The repo has already moved. The plan below is calibrated to **reality**, not the doc's assumptions:

| Area | Strategy doc assumed | Repo reality today | Plan impact |
|---|---|---|---|
| Native iOS | Not started (P0 pending) | **In progress** — 106 Swift files, SPM packages (`DesignSystem`, `FeatureToday`), Today/Journal/Medications wired to real API, real-auth routed into the gold-standard shell | P0–P2 are largely **done for iOS**; plan starts at "finish parity," not "start build" |
| Native Android | Not started | **Skeleton only** (~5 Kotlin files, Gradle scaffolding) | Android needs the full P0→P7 ladder |
| Shared core | KMP `commonMain` recommended | iOS is **fully-native Swift** (no KMP) | Decision gate DG-1 (§4) — KMP retrofit vs. fully-native + cross-tested scoring |
| Migrations | 20 | **21** (`021_daily_entries_notes.sql`) | Messaging migration lands as 022+ |
| Messaging | #1 product gap | **Still absent** — no `/messages` route | W1 remains top backend priority |
| API tests | ~3% coverage (R1) | **4 test files** in `apps/api/src` | R1 unresolved — Phase 0 critical path |
| Clinical thresholds | Provisional (R2, OQ-004) | Unchanged | Clinical sign-off remains a pilot gate |
| iOS UX fidelity | n/a | `06-IOS-GOLD-STANDARD-GAP-ANALYSIS.md` tracks divergence from the prototype/build bible | Folded into Phase 3 todos |

**Strengths to protect while executing** (Part I §7.1): clinical depth (21-domain daily entries, 7 validated instruments, bipolar mania pole) · FHIR R4 + OMOP + SNOMED/RxNorm/LOINC/ICD-10 wiring · compliance scaffolding (append-only audit, immutable consent, RLS, BAA-gated AI) · safety architecture (DB safety trigger, Stanley-Brown, C-SSRS) · web design-system rigor enforced in CI.

---

## 3. Guardrails (Anti-Goals — enforced across every phase)

1. **No standalone "AI therapist."** AI is augmentation only, with mandatory human escalation.
2. **No PDT-style prescribed-treatment core business** (the Pear Therapeutics reimbursement trap). FDA clearance only for specific modules where it unlocks G0552–G0554 reimbursement.
3. **No guilt-based engagement mechanics** — forgiving streaks, progress framing, never loss-aversion.
4. **No interruptive alerts for routine data** — interruption reserved for actionable, validated signals (C-SSRS-positive, reliable deterioration).
5. **No third-party ad or tracking SDKs, ever.** Privacy is a marketed differentiator.
6. **No non-additive changes to the protected auth system.**
7. **No PHI in any push payload, banner, log, or analytics event** — neutral copy only; details after in-app auth.
8. **Time-critical (≤24 h) suicide-risk alerting is the Class II trigger** (FDA CDS guidance, Jan 6 2026). Any feature approaching it goes through the regulatory workstream (Phase 8) *first*.

---

## 4. Decision Gates

Resolve these at the marked points; each blocks the work listed.

| Gate | Decision | Options & recommendation | Blocks |
|---|---|---|---|
| **DG-1** (Phase 1 start) | Shared clinical-scoring strategy | Doc recommends KMP `commonMain`; repo went fully-native Swift. **Recommend:** stay fully-native + OpenAPI codegen for DTOs + a **cross-platform scoring conformance test suite** (one JSON fixture set, three runners: TS/Swift/Kotlin). Revisit KMP only if Android drift proves costly. | Phase 4 (Android), scoring work in Phase 3 |
| **DG-2** (Phase 0) | Clinical advisor engagement | Licensed clinician(s) to sign off RULE-001…008 thresholds, assessment cutoffs, risk score (OQ-004). External + long-lead — engage **now**. | Pilot launch; Phase 6 relapse rules |
| **DG-3** (Phase 0) | Compliance certification path | SOC 2 Type II first, then HITRUST i1 → r2. Long-lead — engage auditor now. | Phase 7 enterprise sales |
| **DG-4** (Phase 2) | CoCM go-to-market as primary enterprise wedge | Confirm collaborative-care billing (99492–99494, 99484, RTM 98975/98978/98980/98981) as the wedge. | Phase 7 registry productization |
| **DG-5** (Phase 5) | Telehealth video vendor | HIPAA-BAA vendor (Daily / Twilio — Twilio creds already in `.env`). | Phase 9 video |
| **DG-6** (Phase 8) | Pursue 510(k)/De Novo for any module? | Only if it unlocks reimbursement (21 CFR 882.5801, product code PWE) or near-term risk alerting is wanted. | Near-term SI alerting; G0552–G0554 billing |

---

## 5. Phase Overview

| Phase | Name | Horizon | Primary sources | Duration (overlapping) |
|---|---|---|---|---|
| **0** | Credibility Foundations (verification, long-lead starts) | H1 (mo 0–2) | W6, R1, R2 | 4–8 wk |
| **1** | Trust & Privacy Hardening | H1 (mo 0–3) | W5, R4, R5, R9 | 6–10 wk |
| **2** | Communication Backend (messages platform) | H1 (mo 1–3) | W1, R3 | 4–8 wk |
| **3** | Native iOS — Finish to Pilot-Ready Parity | H1–H2 (mo 0–5) | P1–P5, Part III | 12–18 wk |
| **4** | Native Android — Full Build | H2 (mo 2–8) | P0–P5 (Android) | 16–24 wk |
| **5** | The Connected Loop (messaging UI, safety, engagement) | H2 (mo 3–8) | W1, W4, W2, P6 | 12–16 wk |
| **6** | Passive Sensing & Digital Phenotyping | H2–H3 (mo 4–10) | W3 | 10–14 wk |
| **7** | Enterprise & Interoperability | H3 (mo 6–14) | W7, W8 | 16–28 wk |
| **8** | Regulatory & Clinical Validation | H3 (mo 6–14, starts mo 0) | W6 | continuous → gate |
| **9** | Outcomes & Scale | H4 (mo 12+) | Horizon 4 | ongoing |
| **T1–T3** | Continuous tracks: Quality/CI · Docs/Design-system · Release/Store | all | W6, P7, §8.3 | continuous |

Dependency spine: **0 → (1 ∥ 2 ∥ 3) → 4 ∥ 5 → 6 → 7 → 9**, with 8 running in parallel from month 0 and gating the pilot.

---

## Phase 0 — Credibility Foundations (start immediately; weeks 0–8)

**Thesis (Part I §7.2, W6):** Verification — not features — is the credibility gap. Docs claim "80%+ coverage"; the API has 4 test files. Alert thresholds are provisional. For an FDA SaMD posture this must be fixed before any pilot, and the long-lead external engagements must start now.

**Exit criteria:** measured-coverage CI gate live and enforced; clinical advisor engaged with a signed statement of work; SOC 2 auditor engaged; docs reconciled to ground truth.

### 0.1 Long-lead external engagements (start day 1)
- [ ] `[clinical]` **Engage licensed clinical advisor(s)** for threshold sign-off — RULE-001…008, assessment cutoffs, risk-score weights (DG-2, OQ-004, R2) — `M` (external)
- [x] `[clinical]` Deliver the advisor a threshold dossier: every `ALERT_THRESHOLDS` value with its literature rationale (PHQ-9 reliable change = 5 pts, remission < 5; GAD-7 MCID = 4 pts; C-SSRS trigger levels) — `S`
- [ ] `[compliance]` **Engage SOC 2 Type II auditor**; open the evidence-collection window (DG-3) — `L` (long-lead)
- [ ] `[compliance]` Commission the **HIPAA Security Risk Assessment**, scoped to the Dec 27 2024 Security Rule NPRM (MFA, encryption at rest + in transit, asset inventory/network map, 6-month vulnerability scans, annual pen test, 72-hour restoration) — `M`

### 0.2 Real test suite + measured-coverage CI gate (R1)
- [x] `[api]` Rules-engine unit tests — every RULE-001…008 branch, baseline math, trigger escalation, safety-symptom → CRITICAL + auto-crisis path — `M`
- [x] `[api]` Auth integration tests (additive only — test, don't touch): bcrypt login (clinician + patient), MFA enroll/activate/verify, refresh rotation + RFC 6819 reuse detection, forced password change, OIDC exchange — `M`
- [ ] `[api]` Daily-entry → alert E2E: submit entry with safety symptom → assert CRITICAL alert + WS `ALERT_CREATED` + patient status flip — `S`
- [x] `[api]` Assessment scoring tests: PHQ-9/GAD-7/ISI/C-SSRS/ASRM/WHODAS/QIDS-SR scoring + severity banding against published fixtures — `S`
- [x] `[api]` De-identification compliance tests: OMOP Safe-Harbour export strips all 18 identifiers — `S`
- [x] `[api]` Sync protocol tests: pull/push changeset shape, `last_pulled_at` semantics, server-wins conflict, `schema_version` negotiation — `S`
- [x] `[infra]` **Measured-coverage gate in CI** (CI already runs typecheck + CodeQL + dep-scan): fail under threshold; start honest (e.g., 40%), ratchet upward per merge window — `S`
- [x] `[shared]` **Cross-platform scoring conformance fixtures** (DG-1): one JSON fixture corpus (inputs → expected scores/bands) consumed by vitest (TS), XCTest (Swift), and JUnit (Kotlin) — divergence is a patient-safety defect — `M` *(corpus + TS runner landed 2026-07-03; Swift/Kotlin runners pending — contract published in fixtures README)*

### 0.3 Documentation truth reconciliation (Part I §7.3)
- [x] `[docs]` Rewrite DEVLOG / V1.1 plan claims to ground truth (actual coverage %, actual mobile completeness) — FDA-grade quality records cannot overstate — `S`
- [x] `[docs]` Update root `README` from v0.4a to the real v1.1a scope — `S`
- [x] `[docs]` Stand up a lightweight quality-management record structure (requirements ↔ tests ↔ risks traceability) as the seed of a future QMS — `M`

### 0.4 Verify-before-implementation checklist (Appendix B — burn it down now)
- [x] `[clinical]` Confirm LOINC codes for **ISI, ASRM, WHODAS** at loinc.org (PHQ-9 44261-6, GAD-7 70274-6, C-SSRS 93245-9/93373-9 already confirmed) — `S`
- [x] `[compliance]` Check whether the HIPAA Security Rule NPRM has been finalized; recheck CDS guidance status — `S`
- [ ] `[ios]` Verify SQLiteData package version; PowerSync Cloud HIPAA/SOC 2 status (claimed Jan 2026) — `S`
- [ ] `[android]` Verify current Compose BOM / library versions; Play organization-account migration status — `S`
- [ ] `[infra]` Verify FCM (Google Cloud) BAA coverage for any push path touching PHI-adjacent metadata — `S`
- [ ] `[api]` Verify exact US Core must-support lists for the target cert version; current QHIN roster — `S`

---

## Phase 1 — Trust & Privacy Hardening (weeks 0–12, parallel with Phase 0)

**Thesis (W5):** The teletherapy sector is FTC-scarred; COPE markets privacy as a feature. This phase closes risks R4 (PHI at rest), R5 (prompt injection), and part of R9 (operational hardening), and it gates enterprise sales and the SaMD posture — do it early.

**Exit criteria:** journals/notes (and messages, once they exist) field-encrypted; audit log provably append-only; LLM inputs sanitized; patient-facing access log shipped or scheduled.

### 1.1 Field-level encryption (R4)
- [x] `[db]` `[api]` Design the envelope-encryption scheme for highest-sensitivity columns (journal bodies, clinician notes, future message bodies): per-org or per-patient data keys wrapped by a KMS master key; key-rotation story documented — `M`
- [ ] `[db]` Migration 022+: add encrypted columns + backfill job + dual-read window; never a big-bang rewrite of PHI tables — `M`
- [ ] `[api]` Encrypt/decrypt at the service boundary; ensure FTS/search paths degrade gracefully (search encrypted fields via app-layer index or accept reduced scope; decide explicitly) — `M`

### 1.2 Audit-log immutability + access transparency (R9, W5)
- [x] `[db]` Enforce append-only on `audit_log` at the DB level (REVOKE UPDATE/DELETE; trigger-guard; consider a hash-chain column for tamper evidence) — `S`
- [ ] `[api]` Anomalous-access alerting: flag unusual clinician access patterns (volume, off-hours, non-caseload patients) — `M`
- [ ] `[web]` `[api]` **Patient-facing access log** ("who viewed your data") — read model over the audit log, exposed via `/patients/me` — `M`

### 1.3 AI-surface hardening (R5)
- [x] `[api]` Prompt-injection hardening: sanitize/segment user free-text (journal, notes) before any LLM context; structural delimiters + instruction-hierarchy prompt design + output validation — `S`
- [x] `[api]` Crisis-language guardrail on every AI surface: detected crisis language → hand off to human + surface 988/741741, never an AI dead-end (also feeds W4) — `S`
- [x] `[api]` Red-team test set for the LLM snapshot pipeline (injection attempts, PHI-exfil probes) wired into CI — `S`

### 1.4 Operational hardening (R9)
- [x] `[infra]` DLQ monitoring + alerting for all five BullMQ queues — `S`
- [x] `[infra]` Request tracing (correlation IDs end-to-end: client → Fastify → worker → DB) — `S`
- [x] `[api]` Report TTL cleanup job; orphaned-file sweep — `S`
- [ ] `[api]` OpenAPI spec generation from Fastify JSON-Schema (also feeds DG-1 DTO codegen) — `M`
- [ ] `[web]` Caseload pagination (risk at 500+ patients); revisit the aggressive 30 s `staleTime` — `S`

---

## Phase 2 — Communication Backend (weeks 4–12)

**Thesis (W1, R3):** Messaging is COPE's #1 product gap and the strategy's tentpole. Backend-led: the schema, API, and real-time contracts land first so iOS (Phase 3), web, and Android (Phase 4) can build UI against a stable contract.

**Exit criteria:** care-team-scoped threads with full audit; WS fan-out live; sync changeset extended additively; response-time-expectation and escalation semantics encoded in the API, not just the UI.

### 2.1 Data model + API
- [x] `[db]` Migration: `message_threads` + `messages` tables — **care-team-scoped** (not per-clinician, matching the OQ-009 journal model); RLS policies for patient/care-team visibility; append-only bodies (edits create versions) — `M`
- [x] `[api]` `/api/v1/messages` REST: list threads, thread detail, post message, mark-read; Zod schemas in `@cope/shared`; rate limits; full audit logging — `M`
- [x] `[api]` WS event `message.created` over the existing `/api/v1/ws` + Redis pub/sub channels — `S`
- [x] `[shared]` Types/schemas/constants for messaging (thread status, participant roles, read receipts) exported from `@cope/shared` — `S`
- [x] `[db]` `[api]` Field-level encryption for message bodies from day one (inherits Phase 1.1 scheme — do not ship plaintext then migrate) — `S`

### 2.2 Structured communication primitives
- [ ] `[api]` **Structured between-visit check-ins:** clinician sends a templated prompt ("How's the new dose?"); patient responds with text + optional structured data; thread attaches to the patient timeline — `M`
- [ ] `[api]` **Pre-visit summary & shared agenda:** auto-generated trend digest + patient-set agenda items attached to the appointment record (shared-decision-making pattern) — `M`
- [ ] `[api]` **Escalation pathway, productized:** safety alert → time-bound clinician action with audit trail; patient-visible "your team has been notified" state machine (shared with W4, Phase 5.2) — `M`

### 2.3 Contract extensions for offline clients
- [x] `[api]` Extend `/sync` changeset **additively** with the messages tables; bump `schema_version` negotiation path — `S` *(landed 2026-07-03; messaging delivered only to schema_version >= 2 clients)*
- [ ] `[api]` Extend push-token model to APNs + FCM token types and multiple devices per patient (`patient_notification_preferences.push_token` today) — `S` *(partial 2026-07-03: `patient_push_tokens` table landed in migration 022; registration endpoint + dispatch pending)*

### 2.4 Guardrails (encoded, not aspirational)
- [ ] `[api]` `[web]` Messaging is **not a crisis channel**: response-time expectations returned by the API and displayed on every thread; crisis-language detection routes to 988 / safety plan — `S` *(API side landed 2026-07-03 — expectation hours + copy on every thread, deterministic crisis screen creates a critical alert and returns 988/741741 resources; web display pending)*
- [ ] `[api]` Minimum-necessary scoping + explicit consent surface for messaging participation — `S`
- [ ] `[web]` Clinician messaging UI in the web console (threads, structured check-in composer, escalation queue) — `M`

---

## Phase 3 — Native iOS: Finish to Pilot-Ready Parity (weeks 0–20, already in flight)

**Thesis (Part III, adjusted):** iOS is past P0–P2 (shell, auth, Today/Journal/Medications wired). The remaining work is the doc's P3–P5 plus the gold-standard design reconciliation (`06-IOS-GOLD-STANDARD-GAP-ANALYSIS.md`) and the security hardening the SaMD posture requires.

**Exit criteria:** full feature-parity matrix (Part III §2) green on iOS; offline-encrypted store + background sync verified; MASVS L2 checks pass; WCAG 2.2 AA audit clean; TestFlight pilot build approved.

### 3.1 Design-layer reconciliation (gold standard)
- [ ] `[ios]` Close the gap analysis: converge the Swift design layer on the prototype/build-bible (Fraunces/Figtree, teal `#2a9d8f`, mood gradient red→blue, low-stimulus calm palette, one primary action per screen) — `M`
- [ ] `[ios]` Design-system tokens enforced in the `DesignSystem` SPM package (mirror the web's CI-enforced rigor: no ad-hoc font sizes/colors in feature code) — `S`

### 3.2 Offline + sync (P3)
- [ ] `[ios]` GRDB.swift + **SQLCipher** (GRDBCipher) AES-256 encrypted local store; key in Keychain wrapped by Secure Enclave; `NSFileProtectionComplete` — `M`
- [ ] `[ios]` Sync engine speaking the existing WatermelonDB-shaped `/sync` wire protocol (created/updated/deleted per table, `last_pulled_at` unix-ms, `server_id` + `updated_at`); local DB as single source of truth; outbox for pushes; WS invalidation triggers pulls — `M`
- [ ] `[ios]` Background sync: `BGTaskScheduler` + background `URLSession` + silent push; expedited path for a just-submitted C-SSRS crisis assessment — `M`
- [ ] `[ios]` Conflict resolution: field-level LWW on server timestamps for single-author records; explicit merge UI for co-edited free text (safety plan, journal) — never silently drop PHI — `M`
- [ ] `[ios]` Append-only/versioned local records for assessments + journal (audit-trail discipline) — `S`

### 3.3 Feature parity completion (P4–P5 + Expo gap closure)
- [ ] `[ios]` **Clinical intake wizard** (blocks self-serve enrollment; stub in Expo) — `M`
- [ ] `[ios]` Daily check-in: full multi-domain parity + **adaptive flow** (skip mania pole for unipolar), split AM (sleep) / PM (mood/activity) prompts, C-SSRS branch + safety modal — `M`
- [ ] `[ios]` Journal **detail/edit** view, rich text, prompts, FTS5 search over the encrypted store, voice-capture → `/voice/transcribe` flow completed — `M`
- [ ] `[ios]` All assessments: PHQ-9, GAD-7, ASRM, ISI, C-SSRS + **WHODAS, QIDS-SR** (backend-ready); "pending/due" surfacing + scheduling — `M`
- [ ] `[ios]` Medication local reminders actually firing (`UNCalendarNotificationTrigger`); side-effect capture — `S`
- [ ] `[ios]` **Trend charts** (Swift Charts): mood/sleep/exercise trends + correlation insights from `patient_correlation_cache` ("when you exercised, mood was +X") — `M`
- [ ] `[ios]` Patient **safety-plan view/sign** (Stanley-Brown; backend supports versioning + signatures) + one-tap 988 call/text/chat + Crisis Text Line 741741, ≤1 tap from everywhere — `M`
- [ ] `[ios]` HealthKit integration: State of Mind (read/write mirror of in-app mood), native PHQ-9/GAD-7 types, sleep stages, HRV (SDNN), mobility, mindful minutes; `HKObserverQuery` + background delivery → `POST /health-data/sync`; design for silently-denied reads (empty results) — `L`
- [ ] `[ios]` Notifications: APNs `.timeSensitive` for reminders; **`.critical` entitlement application** (Apple-reviewed) reserved for clinically-validated crisis only; Notification Service Extension composing PHI-free banners — `M`

### 3.4 Security hardening (MASVS L2+R, Part III §6)
- [ ] `[ios]` Biometric unlock bound to a Keychain/Enclave **crypto operation** (not `evaluatePolicy` presence-only); `.biometryCurrentSet` — `S`
- [ ] `[ios]` SPKI cert pinning (URLSessionDelegate/TrustKit, ≥1 backup pin); ATS strict — `S`
- [ ] `[ios]` Best-effort jailbreak detection gating sensitive actions (server-verified where possible) — `S`
- [ ] `[ios]` App-switcher blur on `resignActive`; auto-logoff 2–5 min inactivity → clear in-memory PHI, biometric re-auth (reuse the existing 5-min pattern) — `S`
- [ ] `[ios]` Hygiene sweep: no PHI in logs/crash/analytics; no hardcoded secrets (proxy third-party keys via backend); MobSF + secret-scan in CI — `S`

### 3.5 Accessibility + store readiness (P7 slice)
- [ ] `[ios]` WCAG 2.2 AA: Dynamic Type to largest sizes, VoiceOver labels/hints/traits, Reduce Motion honored; **3.3.8 Accessible Authentication** (paste + biometric allowed — must accommodate the forced-password-change modal); **3.2.6 Consistent Help** (fixed 988 placement); **3.3.7 Redundant Entry** in assessments — `M`
- [ ] `[ios]` App Store: 1.4.1 medical accuracy docs, 5.1.1 in-app account deletion (submit as legal entity), 5.1.3 no ad/data-mining of health data; Accessibility Nutrition Labels; verify 988/741741 numbers in-app — `S`
- [ ] `[ios]` TestFlight staged rollout; Xcode Cloud pipeline with the scoring-conformance fixtures (Phase 0.2) in the gate — `S`

---

## Phase 4 — Native Android: Full Build (weeks 8–32)

**Thesis (Part III, P0–P7 for Android):** Android is a skeleton. Build it on the doc's recommended stack, reusing every contract iOS validated (API, sync protocol, scoring fixtures, design tokens). DG-1's outcome determines whether scoring is ported Kotlin-natively (cross-tested) or extracted into a KMP module both platforms consume.

**Exit criteria:** Android reaches the same parity matrix as iOS; encrypted-at-rest verified; Play review passed; internal → closed → open staged rollout under way.

### 4.1 Foundations (P0–P1)
- [ ] `[android]` Now-in-Android modularization: `:app` + `:feature:*` + `:core:{data,database,network,datastore,designsystem,model,domain,security}`; PHI-touching `:core:security`/`:core:database` isolated — `M`
- [ ] `[android]` Stack setup: Compose + Material 3 (current BOM), layered + UDF architecture, ViewModel + single `uiState` StateFlow (`stateIn(..., WhileSubscribed(5000))`, `collectAsStateWithLifecycle()`), Hilt + KSP, Retrofit + OkHttp + kotlinx.serialization, Navigation 3 — `M`
- [ ] `[android]` Auth vertical (additions only): bcrypt login, TOTP MFA, rotating refresh with reuse detection, forced password change, OIDC; Keystore (TEE/StrongBox) + key attestation; `BiometricPrompt` + `CryptoObject`, `BIOMETRIC_STRONG`, `setInvalidatedByBiometricEnrollment(true)` — `M`
- [ ] `[android]` Design system: port the gold-standard tokens (Fraunces/Figtree, teal, mood gradient) into `:core:designsystem` — `S`
- [ ] `[android]` CI: Gradle Play Publisher or Fastlane supply, Play App Signing, scoring-conformance fixtures in the gate, MobSF + secret scan — `S`

### 4.2 Clinical core (P2–P4)
- [ ] `[android]` Daily check-in: full multi-domain, adaptive (skip mania for unipolar), AM/PM split, C-SSRS branch + safety modal, offline writes — `L`
- [ ] `[android]` Scoring + thresholds in domain-layer use cases, validated against the shared fixture corpus (DG-1) — `M`
- [ ] `[android]` Offline store: Room 2.8 + KSP (suspend/Flow DAOs, Room-3.0-KMP-ready) + **SQLCipher** (`sqlcipher-android` 4.6+, `SupportOpenHelperFactory`) + Google Tink for field crypto; keys in Keystore/StrongBox. **Jetpack Security Crypto is deprecated — do not use** — `M`
- [ ] `[android]` Sync engine on the `/sync` wire protocol; WorkManager scheduling (expedited work for crisis assessments); conflict UI matching iOS semantics — `M`
- [ ] `[android]` Assessments (all seven), medications + reminders (`AlarmManager.setAlarmClock()` / `setExactAndAllowWhileIdle()`, handle `SCHEDULE_EXACT_ALARM` on 14+), journal (detail/edit, prompts, search, voice) — `L`

### 4.3 Insights, health, safety (P5)
- [ ] `[android]` Trend charts (Compose) + correlation insights — `M`
- [ ] `[android]` Health Connect 1.1: `SleepSessionRecord`, steps/exercise, HR/resting HR, HRV RMSSD (note: iOS uses SDNN — normalize server-side), `MindfulnessSessionRecord`; `READ_HEALTH_DATA_IN_BACKGROUND`/`_HISTORY`; **no mood/valence record exists — COPE owns the mood schema on Android** — `M`
- [ ] `[android]` Safety plan view/sign, one-tap 988/741741, crisis resources ≤1 tap everywhere — `M`
- [ ] `[android]` Notifications: FCM HTTP v1 **data-only** → client-composed generic banners; channels (`crisis_alerts` HIGH heads-up, `med_reminders`, `checkin_reminders`, `sync_status` LOW); `POST_NOTIFICATIONS` runtime permission; full-screen intent opt-in only — `M`

### 4.4 Hardening + store (P7 slice)
- [ ] `[android]` `FLAG_SECURE` on every PHI window; Play Integrity (server-verified) gating sensitive actions; SPKI pinning (Network Security Config `<pin-set>` + OkHttp `CertificatePinner`, `cleartextTrafficPermitted=false`); auto-logoff parity with iOS — `M`
- [ ] `[android]` WCAG 2.2 AA: `Modifier.semantics`, 48 dp targets, sp text, TalkBack + Accessibility Scanner passes; same 3.3.8/3.2.6/3.3.7 criteria as iOS — `M`
- [ ] `[android]` Play compliance: health declaration ("Mental and behavioral health"), Medical Device labeling (verified label if cleared, else "not a medical device" disclaimer), organization account, in-app + web account deletion, Data Safety form (health data, app-functionality only, no ad sharing, encrypted in transit) — `S`
- [ ] `[android]` Staged rollout: internal → closed → open → production — `S`

---

## Phase 5 — The Connected Loop: Messaging UI, Safety Productized, Engagement (weeks 12–32)

**Thesis (W1 + W4 + W2, P6):** With the messaging backend live (Phase 2) and iOS at parity (Phase 3), close the loop end-to-end: two-way communication, productized safety escalation, and evidence-based engagement mechanics. W1 and W4 share escalation/messaging plumbing — build them together.

**Exit criteria:** patient ↔ care-team messaging live on iOS + web (Android follows Phase 4); safety escalation fully audited with patient-visible state; forgiving engagement mechanics shipped; first evidence-based module in the app.

### 5.1 Secure messaging clients (W1)
- [ ] `[ios]` Messaging UI: threads, composer, read states, response-time expectations banner, structured check-in response flow — `M`
- [ ] `[web]` Clinician-side polish: escalation queue, templated between-visit prompts, thread-to-timeline attachment (extends Phase 2.4) — `M`
- [ ] `[ios]` `[api]` Offline messaging via the extended sync changeset; push notification ("New secure message" — no PHI) deep-linking after auth — `M`
- [ ] `[android]` Messaging UI parity (lands with Phase 4 P6 slice) — `M`

### 5.2 Safety, productized (W4)
- [ ] `[ios]` `[android]` **One-tap safety surface everywhere:** safety plan + 988 (call/text/chat) + 741741 always ≤1 tap; means-restriction guidance; reasons-for-living — `M`
- [ ] `[api]` `[web]` **Automated, audited escalation:** C-SSRS/SI threshold or safety symptom → CRITICAL alert (exists) + care-team notification with response SLA + patient-visible "your team is notified" state + immediate resources — `M`
- [ ] `[api]` Optional **emergency-contact pathway** (consent-gated) — addresses R6 (no automated SI escalation beyond the alert) — `M`
- [ ] `[web]` `[ios]` **Collaborative safety planning:** patient + clinician co-edit, version, and sign (backend ready) — `S`
- [ ] `[clinical]` Escalation SLAs + crisis-workflow protocol signed off by the clinical advisor (ties to DG-2) — `S`

### 5.3 Engagement & efficacy mechanics (W2)
- [ ] `[ios]` `[android]` **Forgiving streaks** (freeze/grace days), progress framing (never loss-aversion), self-scheduled reminders — `S`
- [ ] `[api]` `[ios]` **Personalized, context-aware notifications:** per-patient best-send-time learning, hard frequency caps (fatigue discipline) — `M`
- [ ] `[web]` **Digital-navigator surface:** non-clinician "care guide" role in the web console (onboarding, troubleshooting, tailoring) + in-app onboarding concierge — the highest-evidence retention lever — `M`
- [ ] `[ios]` **Quick-log surfaces:** interactive WidgetKit widget, Control Center control, Siri App Shortcut ("Log my mood in COPE"), watchOS complication — one shared LogMood intent — `M`
- [ ] `[android]` Quick-log: Glance home-screen widget + Wear OS Tile (same LogMood semantics) — `M`
- [ ] `[ios]` `[api]` **First evidence-based module: digital CBT-I** (strongest single bet; sleep is a leading indicator for depression and bipolar relapse) — content + logic, clinician-visible progress — `L`
- [ ] `[ios]` `[api]` **Behavioral activation module:** activity scheduling tied to the mood correlations COPE already computes — `M`

---

## Phase 6 — Passive Sensing & Digital Phenotyping (weeks 16–40)

**Thesis (W3):** Passive signals (sleep, mobility, activity, HRV) track affect and relapse risk — bidirectional mobility↔mood links matter especially for bipolar. `passive_health_snapshots` + ingest already exist; native unlocks the full signal set. This is the data moat. Correlations are modest — build for **relapse-signal, not diagnosis**.

**Exit criteria:** full signal set flowing on both platforms with granular consent; derived features computed on-device; relapse-signal rules drafted and awaiting (or holding) clinical sign-off.

- [ ] `[ios]` `[android]` Complete the full native health-signal set (sleep stages, HRV, gait/mobility, mindful minutes, background delivery) — carried from Phases 3.3/4.3 — `M`
- [ ] `[ios]` `[android]` **On-device derived features:** sleep-regularity index, activity variance, social/mobility proxies — computed on-device; **transmit derived indicators, never raw location traces**. (SensorKit is research/IRB-only — use HealthKit + CoreMotion + consented CoreLocation / Health Connect + Activity Recognition) — `L`
- [ ] `[shared]` `[api]` Feature schema + ingest path for derived phenotyping features (additive to `/health-data/sync`) — `M`
- [ ] `[ios]` `[android]` **Granular, revocable, per-signal consent** with transparent "what we use and why" (EMA-reactivity discipline: keep prompts brief/sparse) — `M`
- [ ] `[api]` **Relapse-signal rules (RULE-009+, additive):** e.g., >2 h sleep drop + reduced mobility + elevated ASRM → early hypomania warning. **Provisional — hard-gated on clinical sign-off (OQ-004 discipline, DG-2)** — `L`
- [ ] `[api]` `[clinical]` Validation protocol for relapse signals (sensitivity/specificity targets, bias review across demographics) before any rule goes live — `M`
- [ ] `[ios]` `[api]` **JITAIs/EMIs** (after the passive pipeline is live): context-triggered micro-interventions — e.g., coping-skill nudge when mobility + mood drop together — `L`

---

## Phase 7 — Enterprise & Interoperability (months 6–14)

**Thesis (W7 + W8):** FHIR R4 read + OMOP + code systems are a real moat; the next step is bidirectional, embeddable interoperability (live inside Epic/Oracle, not beside them) and the CoCM/RTM billing productization that turns clinical depth into a reimbursable enterprise product. Long-lead certifications from DG-3 mature here.

**Exit criteria:** SMART on FHIR launch works in the Epic sandbox; US Core conformance demonstrated; CoCM registry billing-ready; SOC 2 Type II report issued; SAML + SCIM shipped.

### 7.1 SMART on FHIR + conformance (W7)
- [ ] `[api]` **SMART App Launch v2.2.0:** EHR launch + standalone + Backend Services (asymmetric JWT), OAuth2/OIDC + PKCE, `.well-known/smart-configuration`, v2 granular scopes — `L`
- [ ] `[api]` Conform to the regulatory floor: **USCDI v3 / US Core 6.1.0** (plan the SVAP advance to STU 9.0.0) — `L`
- [ ] `[api]` **Assessment → FHIR pattern done right:** QuestionnaireResponse → derived scored Observation (`category=survey`, LOINC) via HL7 SDC extraction; encode confirmed LOINC; ship ISI/ASRM/WHODAS only after Phase 0.4 verification — `M`
- [ ] `[api]` **FHIR write + key resources:** CarePlan (safety/treatment plans), RiskAssessment (algorithmic risk), Communication (messaging/outreach), Provenance (required for exchange); track the US Behavioral Health Profiles IG — `M`
- [ ] `[api]` Epic path: fhir.epic.com sandbox → prod → Showroom/Connection Hub; Oracle Health via the Cerner code Console (per-site provisioning expected) — `M`
- [ ] `[api]` TEFCA awareness: design for QHIN-mediated exchange (verify current roster) — `S`

### 7.2 CoCM registry + RTM billing productization (W8)
- [ ] `[web]` `[api]` **Treat-to-target tracking:** ≥50% reduction goal per patient, re-measure each contact, plan-change prompt at 10–12 weeks; prefer the **Reliable Change Index** (PHQ-9 = 5 pts, GAD-7 = 4 pts; remission < 5) over a flat 50% for individuals — `M`
- [ ] `[web]` **Behavioral-health care-manager workflow** + Systematic Caseload Review prioritizing not-improving / new / complex patients (the de Jong "Not-On-Track" signal is where the outcome effect lives) — `M`
- [ ] `[api]` `[web]` **CoCM time log** + billing-ready summaries for 99492/99493/99494/G2214 + BHI 99484 (CMS's six required elements map onto existing features — close the gaps: treating-provider order record, time log, no-duplicate-E/M checks) — `M`
- [ ] `[api]` **RTM support:** 98975 (setup), 98978 (device/monitoring supply), 98980/98981 (20-min management) + 2026 short-duration codes — correct family for self-reported behavioral data, therapist-billable — `M`
- [ ] `[web]` Alert-fatigue discipline in the clinician console: tier by severity, route by role, non-interruptive by default, mine override reasons, kill never-actioned alerts — `M`

### 7.3 Enterprise security ladder (W8, DG-3 matures)
- [ ] `[compliance]` **SOC 2 Type II** observation window complete → report issued — `L` (started Phase 0)
- [ ] `[compliance]` **HITRUST** e1 → i1 (r2 as the enterprise gold-standard goal); consider the AI Security add-on — `L`
- [ ] `[api]` **SAML 2.0 SSO** + **SCIM 2.0 provisioning** (OIDC + MFA exist; these are the gaps at 1000+ seats) — `M`
- [ ] `[infra]` US data residency guarantees; TLS 1.2+/1.3 + AES-256 posture documented; immutable audit logs with anomalous-access alerting (from Phase 1.2) — `S`
- [ ] `[compliance]` HHS 405(d) HICP attestation (OCR safe-harbor mitigation); Shared Assessments SIG/VSA questionnaire pack pre-filled for buyers — `M`
- [ ] `[compliance]` Publish an **HTI-1-style 31-attribute "model card"** + Intervention Risk Management doc for every predictive DSI (risk score, relapse rules) — ethical and procurement-winning — `M`

---

## Phase 8 — Regulatory & Clinical Validation (starts month 0; gates the pilot; matures months 6–14)

**Thesis (W6, Part II B4):** The credibility gate. A transparent dashboard of scores/trends is likely Non-Device CDS; **time-critical near-term (≤24 h) suicide-risk alerting is the single feature most likely to make COPE a Class II device** — design around the line deliberately, and keep the quality record FDA-grade.

**Exit criteria (pilot gate):** 100% of clinical thresholds signed off; SaMD classification memo complete; HIPAA SRA done; risk score validated with bias review; docs = ground truth.

- [ ] `[clinical]` **Threshold sign-off completed** (DG-2): every RULE-001…008 value, assessment cutoffs, and risk-score weights signed by the licensed advisor with documented literature rationale — **hard pilot gate** — `M`
- [ ] `[compliance]` **Formal SaMD classification memo:** feature-by-feature CDS analysis against §520(o)(1)(E) and the Jan 6 2026 guidance; explicitly document which features stay Non-Device (transparent dashboards, trends, non-urgent suggestions) and which would trigger Class II (near-term SI alerts) — `M`
- [ ] `[compliance]` **HIPAA Security Risk Assessment** completed to NPRM standard (from Phase 0.1) — `M`
- [ ] `[api]` `[clinical]` **Risk-score validation + bias/fairness review** (Coley 2021 showed suicide models underperforming for Black and AI/AN patients; calibration reporting per the BMC Medicine critique) — present risk as a flag prompting assessment, never a verdict; log clinician acknowledgment — `L`
- [ ] `[compliance]` **Responsible-presentation standards** encoded in UI: limitations/fairness caveats inline, 988/741741 surfaced with any risk display, thresholds calibrated to limit false positives (Belsher 2019: PPV ≤ 0.01 at population base rates) — `S`
- [ ] `[compliance]` If DG-6 = pursue clearance: 510(k)/De Novo under 21 CFR 882.5801 (product code PWE) + **PCCP** (Dec 2024 final guidance: Description of Modifications + Modification Protocol + Impact Assessment) for any AI/ML — `L`
- [ ] `[docs]` Quality record maintenance: requirements ↔ test ↔ risk traceability current at every release (seeded in Phase 0.3) — continuous
- [ ] `[compliance]` BAA inventory: every CSP touching PHI (including "no-view" encrypted hosting) with subcontractor flow-down verified — `S`

---

## Phase 9 — Outcomes & Scale (months 12+)

**Thesis (Horizon 4):** With the loop closed, validated, and sellable, invest in the differentiators that compound.

- [ ] `[clinical]` `[compliance]` **Clinical-value validation:** PHTI (Peterson/ICER) and/or DiMe V3+ evaluation; ATA accreditation — payer differentiators — `L`
- [ ] `[api]` `[web]` **Outcomes-based pricing story:** instrumented remission/response rates (Guo-style MBC evidence) packaged for payer negotiations — `M`
- [ ] `[api]` `[ios]` `[android]` **Telehealth video** (DG-5): HIPAA-BAA vendor integration launched from the appointment record; hybrid pathway (async messaging + video + in-person escalation) — `L`
- [ ] `[api]` `[clinical]` **Bipolar-relapse early warning as the flagship validated differentiator:** graduate Phase 6 relapse rules through clinical validation into a marketed capability — `L`
- [ ] `[ios]` `[android]` `[web]` **Multi-language + cultural adaptation** (deep participatory adaptation correlates with dropout < 11% vs ~18% median) — `L`
- [ ] `[ios]` `[android]` **Clinician companion mobile app (P8):** read-first triage + secure messaging + alert triage + safety-plan review — `L`
- [ ] `[web]` **Responsive clinician web** (R7): tablet/phone layouts for the console (the doc defers full re-platforming; responsiveness is the requirement) — `M`

---

## Continuous Tracks (run for the life of the program)

### T1 — Quality & CI (W6)
- [ ] Coverage ratchet: raise the CI coverage floor each merge window until the target band is reached and held
- [ ] Scoring-conformance fixtures run on **every** platform pipeline (TS/Swift/Kotlin) — a red fixture is a patient-safety stop-ship
- [ ] Native UI test suites (XCUITest / Compose testing) for check-in, assessment, and crisis flows
- [ ] MobSF + dependency + secret scanning on every mobile build; CodeQL stays green
- [ ] SLSA provenance / SBOM per release build (SaMD auditability)

### T2 — Docs & Design System
- [ ] DEVLOG discipline: entries reflect measured reality (post-Phase 0 reconciliation)
- [ ] Web design-system contract stays CI-enforced (`check-readability.sh`, ESLint fontSize ban); extend the same rigor to iOS/Android token usage
- [ ] `DECISIONS.md` updated at every decision gate (DG-1…DG-6 outcomes recorded as OQ-011+)
- [ ] Keep `@cope/shared` the single source of truth; OpenAPI-generated DTOs versioned and diffed in CI

### T3 — Release & Store Operations
- [ ] iOS: Xcode Cloud primary + thin Fastlane (screenshots/metadata/privacy labels); TestFlight ring discipline
- [ ] Android: Play App Signing, staged rollout rings, org account maintained
- [ ] Store metadata compliance re-checked at every release (crisis numbers correct, privacy labels current, health declarations accurate)
- [ ] Backend: blue/green or rolling deploys with migration gating; `/sync` `schema_version` compatibility window policy

---

## 6. The First 120 Days (concrete cut-line)

Matching the overview's "where to start" (and adjusted to the repo being mid-flight on iOS):

**Now (weeks 0–4):**
1. Engage the clinical advisor (DG-2) and the SOC 2 auditor (DG-3) — long-lead, zero code
2. Stand up the test suite + measured-coverage CI gate (Phase 0.2) and the scoring-conformance fixtures
3. Reconcile docs to ground truth (Phase 0.3); burn down the verify-checklist (Phase 0.4)
4. Resolve DG-1 (recommend: fully-native + fixtures + OpenAPI codegen)

**Build (weeks 2–12):**
5. Prompt-injection hardening + audit-log immutability (Phase 1 quick wins: `S`-sized)
6. Field-level encryption design + migration (Phase 1.1)
7. Messages backend: schema → REST → WS → sync extension (Phase 2)
8. iOS: offline/SQLCipher + sync engine + intake wizard + charts (Phase 3.2–3.3, continuing current momentum)

**Decide & sequence (weeks 8–16):**
9. Confirm the CoCM go-to-market (DG-4)
10. Kick off Android foundations (Phase 4.1) once the iOS sync engine has validated the contract
11. Apply for the APNs critical-alerts entitlement (long Apple review lead time)

---

## 7. Success Metrics (unchanged from the overview — measure from day one)

| Pillar | Leading metric | Target signal |
|---|---|---|
| Engagement | 30-day retention; weekly active check-in rate | Beat the ~3% real-world benchmark by an order of magnitude in connected-care cohorts |
| Communication | % patients with ≥1 two-way thread/month; clinician response within policy SLA | Majority active; SLA adherence auditable |
| Clinical (MBC) | % at-risk patients surfaced & actioned; time-to-response | Faster response/remission vs baseline (Guo-style) |
| Safety | Time from SI/safety signal → clinician acknowledgment | Minutes, fully audited; zero AI dead-ends |
| Trust | Privacy incidents; audit completeness | Zero; immutable, patient-visible access logs |
| Enterprise | SOC 2 Type II + HITRUST; live EHR integrations; CoCM-billable orgs | Certifications obtained; ≥1 Epic/Oracle integration; reimbursement demonstrated |
| Quality | Measured test coverage; thresholds clinically signed off | Coverage gate enforced; 100% of clinical thresholds signed off pre-pilot |

---

## 8. Risk Register → Phase Mapping

| Risk (Part I §7.2) | Severity | Discharged by |
|---|---|---|
| R1 — Test-coverage discrepancy | High | Phase 0.2, Track T1 |
| R2 — Unvalidated thresholds/risk score | High (regulatory) | Phase 0.1, Phase 8 (DG-2 gate) |
| R3 — No clinician↔patient messaging | High (product) | Phase 2 + Phase 5.1 |
| R4 — PHI at rest | Med-High | Phase 1.1 (server), Phases 3.2/4.2 (device) |
| R5 — Prompt-injection surface | Medium | Phase 1.3 |
| R6 — No automated SI escalation beyond alert | Medium | Phase 5.2 (emergency-contact pathway, SLA state machine) |
| R7 — Web desktop-only | Medium | Phase 9 (responsive console) |
| R8 — Expo app not release-ready | Medium | Superseded by Phases 3–4 (native replacement) |
| R9 — Operational hardening gaps | Medium | Phase 1.2/1.4 |

---

## 9. Dependency Diagram (text form)

```
Phase 0 (credibility) ─┬─→ Phase 1 (privacy) ──→ Phase 2 (messages BE) ─→ Phase 5 (loop UI)
                       ├─→ Phase 3 (iOS parity) ─┬─→ Phase 5 (loop UI) ─→ Phase 6 (phenotyping)
                       │                         └─→ Phase 4 (Android) ─→ Phase 5/6 parity
                       └─→ Phase 8 (regulatory, continuous) ══ PILOT GATE ══
Phase 1 + Phase 8 ────→ Phase 7 (enterprise/interop) ─→ Phase 9 (outcomes & scale)
DG-2 (clinical sign-off) gates: pilot launch, Phase 6 relapse rules, near-term alerting
DG-3 (SOC 2 start) feeds Phase 7.3 certification timeline
```

---

*Closing note (from the overview): COPE already holds the asset that is hardest to build — a research-grade clinical backend with interoperability, safety scaffolding, and a collaborative-care data model. This plan exposes that value through best-in-class native apps, closes the communication loop, proves it with clinical validation, and sells it through collaborative-care billing.*
