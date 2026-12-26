# COPE Human-Centered Stickiness & Retention Development Plan

**Document ID:** ACUM-COPE-DEV-002  
**Date:** December 26, 2026  
**Supersedes (Patient-Experience Priority):** Supplements and re-sequences patient-facing priorities from `07-COMPREHENSIVE-DEVELOPMENT-PLAN.md` (`ACUM-COPE-DEV-001`)  
**Primary Goalset Anchor:** `08-STICKINESS-ASSESSMENT-AND-CHECKLIST.md` (`ACUM-COPE-STICKINESS-001`)  
**Coordinated With:** Concord team (`codex:90ff7855` technical baseline & iOS sequence)  
**Status:** Master Execution Plan — **AUTHORIZED & IN EXECUTION** (Concord Lead: `antigravity:c8f5757a`; Lane B iOS: `codex:90ff7855`; aligned to verified `main` `b464d5d` & beta `2612260325`)

---

## 1. The Human Charter: Who We Are Building For

Most mental health software fails because it is designed by rested, high-executive-function engineers for an imaginary "optimal user." Real-world mental health app retention collapses to **3.3% at 30 days** (Baumel et al., *JMIR* 2019) because software routinely asks the most from people at the exact moments they have the least to give.

Every architectural decision, API schema, notification rule, and line of Swift/TypeScript/Kotlin in this plan is designed around **four real human moments**:

1. **The Heavy Morning (Severe Depression / Executive Dysfunction):**  
   *Maya wakes up feeling like gravity doubled. Opening a 10-screen survey feels impossible. If the app flashes a red "0-day streak" or demands a paragraph, she closes it and disappears for three weeks.*  
   **What COPE must be for her:** A warm, 15-second (or 1-tap *"Today is heavy"*) touchpoint that asks almost nothing, saves reliably even offline, never shames her for missed days, and quietly offers one tiny, human anchor.

2. **The Racing 2:00 AM (Bipolar Hypomania / Sleep Collapse):**  
   *Devon slept 4 hours three nights in a row, feels electric and irritable, and doesn't think anything is wrong. A generic "happy-to-sad" slider records him as a 9/10 "great mood" and misses the prodrome completely.*  
   **What COPE must be for him:** A calm, dual-axis check-in (separate depressed and elevated/wired signals + sleep duration) that flags early rhythm shifts to his care team and offers low-stimulus sleep protection—never judgment, never clinical scolding.

3. **The Crowded Room Spike (Acute Anxiety & Stigma Fear):**  
   *Priya's chest tightens in a work meeting. She is terrified a phone notification will announce "Rate your anxiety!" on her locked screen where a coworker can see it.*  
   **What COPE must be for her:** Discreet by default (100% PHI-free lock-screen copy, Face ID lock, frosted app-switcher preview), with a quiet **60-second haptic grounding/breathing sanctuary** reachable in one tap.

4. **The Quiet Tuesday Before the Appointment (Euthymic Drift & Recall Gap):**  
   *Jordan felt relatively stable for two weeks and forgot why he was logging—until he sits across from his psychiatrist and blanks on how his sleep, side effects, and anxiety shifted after the medication change.*  
   **What COPE must be for him:** The tool that turns 15 seconds a day into a **calm 2-week Pre-Visit Story and editable agenda**—so he walks into the clinic room feeling heard, prepared, and partnered with his clinician.

---

## 2. The Seven Human-First Product Laws (Enforced in Code & Review)

These are not marketing copy; they are **acceptance criteria** for every pull request in this plan:

1. **Law 1 — Respect the Low-Battery Brain:** Every core daily action must have a **≤20-second path** (and a 1-tap preservation check-in for heavy days). Depth is always *invited*, never coerced.
2. **Law 2 — Never Turn Healing into a Scoreboard:** No broken-streak penalties, no loss-aversion guilt copy, no red failure badges. Progress is framed as **living rhythm and return** (*"Welcome back — nothing was lost"*).
3. **Law 3 — Kill the Data Black Hole (The Witness Loop):** Logging must visibly lead somewhere—plain-language personal patterns, a clinician-connected thread with clear response expectations, or a pre-visit summary the person owns.
4. **Law 4 — Dignity on the Lock Screen:** Zero PHI in push banners, widgets, crash logs, or unauthenticated app-switcher snapshots. Privacy transparency (*"Who viewed your data"*) is a first-class patient screen.
5. **Law 5 — Adapt to the Person, Not a Static Form:** Bipolar-flagged care plans unlock dual-axis energy/mania tracking; unipolar care plans stay lean and uncluttered. Reminders adapt to user rhythm and auto-taper before causing fatigue.
6. **Law 6 — Meet Crisis with Warmth and Zero Dead Ends:** Verified 988 (Call/Text/Chat) and Crisis Text Line (741741) + the patient's cached Stanley-Brown Safety Plan are always ≤1 tap away, offline-capable, and never gated behind AI chat.
7. **Law 7 — Radical Honesty Over Demo Polish:** Never expose `.sample` data, unmonitored "care team" facades, or dead buttons to real users. A feature enters the main shell **only** when backed by verified live contracts, offline integrity, and clear clinical framing.

### Hard CI / PR Rejection Rules (Tier 4 Anti-Features)
Any PR introducing any of the following is automatically rejected:
- ❌ Punishing / zero-reset streaks or guilt-inducing reminder copy.
- ❌ Standalone "AI therapist" open-ended clinical chatbot or unescalated crisis AI replies.
- ❌ Interruptive alerts for routine check-ins or non-validated scores.
- ❌ Third-party ad, behavioral analytics, or tracking SDKs.
- ❌ Mandatory free-text fields to complete a daily check-in.
- ❌ Non-additive modifications to the protected auth system (`.claude/rules/auth-system.md`).
- ❌ Unapproved compressed-timeframe (≤24 h) automated suicide-prediction claims (FDA Jan 6, 2026 CDS Class II boundary).

---

## 3. Ground-Truth Technical Audit (December 26, 2026)

Before sequencing work, this plan anchors to **verified repository reality** (reconciling `apps/api`, `apps/ios`, and `codex:90ff7855`'s beta audit):

### What Already Works Well (Protect & Build On)
- **TestFlight safety & truth baseline (verified resolved):**
  - `apps/ios/COPE/Sources/COPEApp/RootView.swift` enforces `PatientDestination.resolve(consents:onboarded:)` (`.consent` → `.intake` → `.home`) with explicit retry & sign-out states.
  - `apps/ios/COPE/Sources/COPEApp/AuthenticatedHomeView.swift` persists drafts via `DailyEntryDraftStore` before submit, surfaces explicit retry/unconfirmed state, and confirms server `submittedAt`.
  - `apps/ios/Packages/FeatureToday/Sources/FeatureToday/ProfileView.swift` removes `.sample` data and fake rows, exposing real name, Sign out confirmation, version footer, and Acknowledgements.
  - `apps/ios/Packages/FeatureToday/Sources/FeatureToday/SafetyPlanView.swift` provides offline-ready 988 Call/Text actions.
- **Rich live backend already built (`apps/api/src/routes/`):**
  - `/api/v1/messages` (6 REST endpoints + WS `message.created` + response-time expectations + deterministic crisis screening + field encryption + `/sync` schema v2).
  - `/api/v1/insights/me`, `/me/ai`, `/me/ai/history`, `/:patientId/risk-history`.
  - `/api/v1/medications/today`, `/`, `/:id`, `/:id/logs` (GET/POST).
  - `/api/v1/journal` (POST/GET), `/:id` (GET/PATCH), `/:id/share` (PATCH).
  - `/api/v1/safety/resources`, personal safety plan GET & sign POST.
  - `/api/v1/daily-entries` (`/today`, `/`, `/:id`, `/:id/submit`, `/date/:date` — 21 clinical-domain columns).
  - `/api/v1/assessments` (`/`, `/:id/fhir`, pending).
  - `/api/v1/health-data` (`/sync`, `/me`), `/api/v1/voice/transcribe`, `/api/v1/patients/me` (+ intake, symptoms, triggers, strategies), `/api/v1/notifications`.

### Exact Gaps Blocking Stickiness Right Now
| Surface | Current Code Reality | Impact on the Human User |
|---|---|---|
| **Check-In Step Engine** (`CheckInViewModel.swift`, `CheckInView.swift`) | `steps` hardcoded to 5 fixed steps (`[.mood, .sleep, .anxiety, .safety, .reflection]`); `CheckInView` hardcodes `CheckInViewModel(isBipolar: false)`. `DailyEntryDraft` only serializes 6 fields. | No 15-sec Quick / Heavy-Day mode; bipolar users never see dual-axis mania/energy regulation; rich backend domains go unused. |
| **Main Shell & Tabs** (`MainShellView.swift`, `CareView.swift`) | Intentionally stripped to 3 tabs (`Today · [+ FAB] · Care · You`) for safe beta; `CareView` is support-only; `InsightsView`, `MedicationsView`, `JournalView`, `PreVisitView`, `AssessmentView` still default to `.sample` models and are unwired. | Patients have no Care-Team messaging, no Insights/patterns, no Pre-Visit summary, no Med tracking, and no Journal — creating a data black hole. |
| **Privacy & Trust Controls** | `ProfileView` has sign-out only; missing Face ID/Enclave lock, app-switcher blur, inactivity lock, patient-facing access log, data export, and in-app account deletion (App Store 5.1.1). | High-stigma anxiety & App Store compliance gap. |
| **Habit & Reminder System** | `patient_push_tokens` table landed, but no local `UNCalendarNotificationTrigger` scheduling, no AM/PM split, no anti-fatigue caps/quiet hours, no forgiving rhythm visualization, no quick-log widget. | Users either forget COPE or mute/uninstall from clumsy static pings. |
| **Offline Persistence** | File-based `DailyEntryDraftStore` handles pending daily entry only; no unified GRDB+SQLCipher local store or full `/sync` pull/push engine for messages, journals, meds, and safety plan. | Poor connectivity breaks trust across messaging, journaling, and safety plans. |
| **Additive Backend Endpoints Needed** | Missing: `GET /api/v1/patients/me/access-log`, `POST /api/v1/patients/me/delete-request` (or self-delete workflow), `GET/PUT /api/v1/pre-visit/current`, structured between-visit prompt endpoint, and explicit patient clinical-domain flags (e.g., `bipolarTrackingEnabled`) on `GET /api/v1/patients/me`. | Blocks patient transparency, clinic-room payoff, and adaptive branching. |

---

## 4. Signature Human-Centered Innovations (Design Specifications)

Before the wave breakdown, these **five signature experiences** define how COPE feels different from every other mental health app:

### A. The Three-Gear Check-In ("Meet Me Where My Battery Is")
Instead of forcing one rigid form every day, the check-in adapts to the person's bandwidth (wire field: `check_in_mode: "heavy_day" | "quick" | "full"` — single canonical name, never `energy_mode`):
1. **Gear 1 — Heavy Day (1-Tap Preservation, ~5 sec):**  
   A quiet link always accessible on the first screen (never auto-logged): *"Today feels too heavy for questions."* Tapping it logs a compassionate check-in (`check_in_mode = "heavy_day"`) requiring **no scores**, **no fabricated mood or negative safety**, and **no `core_complete = true` by default**; optionally opens the gentle safety check or a separate opt-in care-team alert once live workflows exist.
2. **Gear 2 — Quick Check-In (Default, ≤20 sec):**  
   Single calm screen capturing core clinical anchors without unconfirmed defaults:
   - `mood_score` (1–10), `anxiety_score` (1–10), `sleep_hours` (0–24 quarter hours), and `mania_score` (1–10 when `bipolar_pole_enabled = true`).
   - Primary CTA: **"Save check-in"** + quiet secondary link: **"Add more detail →"** (medication logs and opt-in care alerts stay separate and gated on live workflows).
3. **Gear 3 — Full Adaptive Check-In (Optional Depth, ~60–90 sec):**  
   Expands gracefully into the full warm, one-question-per-screen flow: `sleep_quality`, `energy_score`, `anhedonia_score` (1–10), `sleep_latency_minutes`, `racing_thoughts`, `decreased_sleep_need`, `somatic_anxiety`, `feeling_codes`, `body_region_codes`, `body_all_over`, `triggers` (`[{trigger_id, severity}]`), `suicidal_ideation` (0–3 nullable), and `notes` (max 1000, using local dictation only until physical speech acceptance is confirmed). No silent conversion of categorical 0–2 scales into 1–10 scores.

### B. "Living Rhythm" (Forgiving Streaks Without Shame)
- Replace bare day counters with a **14-day soft lantern/pebble ribbon** showing *presence*, not perfection (*"You showed up 10 of the last 14 days"*).
- **Automatic Grace Days:** Missing 1–2 days never triggers a red reset or "streak lost" message.
- **Pause / Recovery Mode:** Users can toggle *"Taking a breather"* (vacation, hospitalization, or overwhelm) so reminders pause cleanly without losing history.
- **Compassionate Return:** Returning after ≥3 missed days opens with: *"Good to see you. Pick up wherever you are today."*

### C. "The Witness Loop" (Closing the Void)
- Every check-in card on Today clearly states who sees it (*"Private to you & Dr. Alvarez's care team"* vs. *"Just for you"*).
- When a clinician views a trend or replies in Care, Today surfaces a calm, human cue (*"Dr. Alvarez checked in · 2h ago"*).
- **Clinician Structured Micro-Prompts:** Clinicians can send gentle templated check-ins (*"How is the new evening dose feeling this week?"*) that appear as tap-to-answer cards in `CareView`, reducing typing burden.
- **Pre-Visit Story:** 48 hours before an appointment (or on demand), COPE compiles a gentle 2-week digest (mood range, sleep average, med consistency, latest validated scores, and notable shifts) paired with an **editable patient agenda** (*"What I want to make sure we cover"*) that shares to the care team or exports to a clean clinical PDF.

### D. 60-Second Micro-Sanctuaries (Optional In-the-Moment Relief)
Never forced, never gamified, always zero-clutter:
- **Anxiety Spike (≥7/10 or quick-access tile):** *"Want 60 seconds to steady your breathing?"* → gentle animated + haptic-paced 4-4-4-4 box breathing or 5-4-3-2-1 sensory grounding.
- **Low Mood / Inertia (≤3/10):** Optional **1 Tiny Anchor** (Behavioral Activation): *"No big goals today. Want to pick one tiny thing?"* (Drink water · Open a window · Step outside 2 min · Text one safe person · Rest without guilt).
- **Sleep Drop (≥2h below baseline) or Elevated Energy:** Calm **Sleep Protection / CBT-I Wind-Down** card (dim lights, reduce stimulation, gentle stimulus-control guidance — especially protective for bipolar relapse prevention).

### E. Privacy as Emotional Safety ("Dignity by Default")
- **PHI-Free Notifications:** Every push/local notification uses warm, completely neutral copy (*"A quiet moment for you"*, *"Evening check-in when you're ready"*) — zero diagnosis words, zero medication names, zero mood scores on lock screens.
- **Patient Access Log ("Who Viewed My Data"):** Plain-English timeline read directly from `audit_log` showing clinicians/events that accessed the patient's record.
- **Per-Entry Journal Sovereignty:** Every journal entry explicitly defaults to **Private (only me)** with a conscious, revocable toggle to **Share with care team**.

---

## 5. Phased Execution Plan (Waves 0–6)

Aligned directly with `codex:90ff7855`'s validated technical sequence while coordinating API, iOS, Web, Clinical, and Android cleanly.

```
Wave 0 (Contracts, Privacy & Truth Gates)
   │
   ├──▶ Wave 1 (Three-Gear Adaptive Check-In + Offline Integrity)
   │       │
   │       ├──▶ Wave 2 (Live Care Messaging, Live Insights, Live Safety Plan, Profile)
   │       │       │
   │       │       ├──▶ Wave 3 (Pre-Visit Story, Live Meds, Voice Journal, Week-1 Onboarding)
   │       │       │       │
   │       │       │       └──▶ Wave 4 (Living Rhythm, Anti-Fatigue Reminders, Micro-Sanctuaries, Widgets)
   │       │       │               │
   │       │       │               └──▶ Wave 5 (Validated PROMs, HealthKit Passive Sensing, Clinician Web Loop)
   │       │       │                       │
   │       │       │                       └──▶ Wave 6 (Android Parity, WCAG 2.2 AA, Healthy Metrics, Pilot Gate)
   │       │       │
   │       └───────┴──▶ Continuous Safety, Tier 4 Guardrails & Clinical Advisor Sign-Off (DG-2)
```

---

### Wave 0 — Contract Audit, Truthfulness, Privacy/Safety Gates & Accessibility/Metrics Design (Weeks 1–2)
**Human Outcome:** *Before expanding features, the patient's identity, consent, privacy, accessibility baselines, and clinical profile are rock-solid, truthful, and verified end-to-end.*

#### Deliverables
- [x] **0.1 Live API ↔ OpenAPI ↔ iOS Contract Audit `[api][shared][ios]`**
  - Audit all live routes in `apps/api/src/routes/{messages,insights,medications,journal,safety,daily-entries,assessments,health-data,notifications,patients,voice}` against `docs/api/openapi.json` and `packages/mobile-contracts/generated/ios` (`COPEOpenAPI`).
  - Regenerate `COPEOpenAPI` cleanly; eliminate hand-rolled drift where generated DTOs cover the endpoint.
- [x] **0.2 Patient Clinical Profile & Adaptive Flags (`snake_case` wire, Swift `trackingProfile`) `[db][api][shared]`**
  - `GET /api/v1/patients/me`: keep IANA `timezone` and return `tracking_profile`:
    - `bipolar_pole_enabled: Bool` (effective, **read-only**, server-resolved)
    - `bipolar_pole_source: "care_plan" | "patient" | "none"` (**read-only**)
    - `bipolar_pole_opt_in: Bool`
    - `check_in_mode_default: "quick" | "full"`
    - `am_pm_split_enabled: Bool`
    - `reminders_paused_until: RFC3339 | null`
    - `revision: Int`
  - `PATCH /api/v1/patients/me`: nested partial `tracking_profile` preferences only (+ optional `base_revision`). Server resolves care-plan flags and **never** lets `PATCH` overwrite clinician care-plan flags. Omit preserves; explicit `null` clears `reminders_paused_until`. Missing profile defaults to `none` / `quick` with zero inferred diagnosis. Revision conflict returns `409` + canonical state.
- [x] **0.3 Patient Trust & Store-Compliance Endpoints `[db][api]`**
  - Add `GET /api/v1/patients/me/access-log`: paginated, redacted, patient-authenticated read model over append-only `audit_log` (*"Who viewed your data"* — clinician role/display name, timestamp, surface accessed, zero sensitive internals).
  - Add `POST /api/v1/patients/me/export` (portable JSON patient record, auth + status + redaction tests) and `POST /api/v1/patients/me/delete-request` (App Store 5.1.1 in-app account deletion workflow with status tracking, HIPAA retention clarity, and purge tests).
- [x] **0.4 iOS Device-Level Privacy Hardening `[ios]` (Lane B — `codex:90ff7855`)**
  - Opt-in Keychain/Secure Enclave key-bound biometric unlock (`.biometryCurrentSet`) with graceful reauth recovery on biometric enrollment change.
  - Opaque scene cover on resignActive/background, configurable inactivity timer that **stops active dictation on lock**, isolated per-account encrypted drafts, while retaining offline public 988 safety help.
  - Enforce PHI-free push/local payload policy and verify zero third-party analytics/ad SDKs.
- [x] **0.5 Wave 0 Accessibility, First-Party Metrics Design & Clinical Gate `[ios][api][compliance][clinical]`** *(engineering baselines & zero-PHI metrics complete; DG-2 clinical sign-off tracked for Wave 6.4 pilot gate)*
  - Lock WCAG 2.2 AA baselines (Dynamic Type AX5, VoiceOver labels/traits, Reduce Motion, 3.2.6/3.3.7/3.3.8) and first-party zero-PHI aggregate metric definitions **upfront in Wave 0** (verified end-to-end in Wave 6).
  - Verify zero non-additive changes to protected auth (`.claude/rules/auth-system.md`).
  - Track clinical advisor sign-off (DG-2 / OQ-004) before any automated thresholds or clinical copy go live.

**Exit Gate:** OpenAPI spec & `COPEOpenAPI` match live API 100%; `patients/me` exposes `tracking_profile` with `409` revision protection; access-log/export/delete-request pass auth, pagination, redaction, and purge tests; iOS locks with Secure Enclave biometrics, stops dictation on lock, and covers scene opaquely; all tests green.

---

### Wave 1 — The Human Check-In: Three-Gear, Adaptive & Unbreakable Offline (Weeks 2–5)
**Human Outcome:** *A depressed user can check in within 15 seconds (or 1 tap on an unbearable day) without losing data on bad Wi-Fi, while a bipolar user finally gets dual-axis tracking tailored to them.*

#### Verified Backend Blockers Discharged in Wave 1
1. `packages/shared/src/schemas/index.ts:123` + `apps/api/src/routes/mobile-openapi-schemas.ts:254` currently require `mood_score` (blocks Heavy Day).
2. `apps/api/src/routes/daily-entries/index.ts:28` computes `today` in UTC instead of the patient's IANA `timezone`.
3. `apps/api/src/routes/daily-entries/index.ts:55–95` forces `core_complete = TRUE` and uses `COALESCE`, which cannot clear previously set values.
4. `apps/api/src/routes/daily-entries/index.ts:100–114` drops `sleep_quality` when upserting `sleep_logs`.

#### Deliverables
- [x] **1.1 Atomic, Idempotent Three-Gear `daily-entries` Backend Contract `[db][shared][api]` (Lane A)**
  - `POST /api/v1/daily-entries`: accepts patient-local `entry_date` (`YYYY-MM-DD`), `check_in_mode: "heavy_day" | "quick" | "full"`, `client_mutation_id` (UUID idempotency dedupe for save & submit), `base_revision` (`Int?`, returning `409` + canonical state on conflict), and optional `period: "day" | "am" | "pm"` (enabled cleanly for split merge).
  - Heavy Day requires no scores, fabricates no mood/safety values, and does not force `core_complete = true`.
  - Atomic transaction for parent + child logs (`sleep_logs` incl. `sleep_quality` & `sleep_latency_minutes`, `exercise_logs`, `trigger_logs`, `symptom_logs`, `wellness_logs`), storing `energy_score`, `feeling_codes`, `body_region_codes`, `body_all_over`, `revision`, and `last_client_mutation_id`.
  - **Patch semantics:** omitted field = preserve; explicit `null` or `[]` = clear allowed value. Preserve backward compatibility for legacy payloads!
  - Fix `GET /api/v1/daily-entries/today` to compute "today" in the patient's IANA `timezone` (handling DST cleanly), and return canonical full payload (`id`, `entry_date`, `check_in_mode`, `revision`, `last_saved_at`, `submitted_at`, `core_complete`, and all answers) on GET by date/today and write responses.
  - Validate account ownership on every read/write/submit and test: replay after lost ACK, `heavy_day → full` same day, `409` conflict, account switch, and DST transitions.
- [x] **1.2 Fix Hardcoded Flags & Fixed Steps in `CheckInViewModel` `[ios]` (Lane B)**
  - Remove hardcoded `CheckInViewModel(isBipolar: false)` in `CheckInView.swift` and fixed 5-step array in `CheckInViewModel.swift`.
  - Drive step composition dynamically from `CheckInMode` (`.heavyDay`, `.quick`, `.full`) and `patient.trackingProfile.bipolarPoleEnabled`, with revised explicit controls (no silent conversion of 0–2 categorical scales).
- [x] **1.3 Build Three-Gear Check-In UX & Direct Durable `save → submit` Replay `[ios]` (Lane B)** *(verified: 51 tests incl. lost-ACK relaunch; 7.08s simulated Quick median)*
  - Implement Heavy Day (always accessible, never auto-logged), Quick Mode (≤20s), and Full Adaptive Flow (using local dictation only until physical speech acceptance is confirmed).
  - Prefer **direct durable `save → submit` replay** with `client_mutation_id` + isolated per-account encrypted storage until `/sync` parity is proven (deferring `/sync` v3+ until safe message storage is verified).
  - Never rely on background delivery for crisis handling; keep offline 988/741741 help and shared Safety Handoff immediately available inline.

**Exit Gate:** Median Quick Check-In completes in ≤20s in UI testing; Heavy-Day 1-tap works offline and syncs on reconnect; bipolar-flagged test account sees dual-axis mania/energy step while unipolar account does not; zero lost drafts in airplane-mode E2E test.

---

### Wave 2 — Closing the Void: Live Care Messaging, Live Insights, Live Safety Plan & Profile (Weeks 4–8)
**Human Outcome:** *COPE stops feeling like a lonely diary. Patients can message their care team, see real plain-language patterns from their own check-ins, open their personal Stanley-Brown safety plan offline, and inspect who viewed their data.*

> **Rule of Restoration:** Tabs return to the 5-slot `MainShellView` (`Today · Insights · [+ FAB] · Care · You`) **only** once each view is wired to real API/local-DB data with zero `.sample` fallback in production builds.

#### Deliverables
- [x] **2.1 Live Care-Team Messaging (`CareView` → `/api/v1/messages` + WS) `[ios][api]`**
  - Build a resilient `Networking` WebSocket actor (heartbeat, exponential backoff, token refresh re-auth) subscribing to `message.created`.
  - Wire `CareView` to real care-team threads, explicit distinct states (**`queued` / `sent` / `read` / `acknowledged`**), response-time expectations banner returned by API (*"Replies within 1 business day — not for emergencies"*), and persistent 988 footer.
  - Handle deterministic crisis-language response from `POST /api/v1/messages` by immediately presenting the shared Safety Handoff card (988/741741 + safety plan; never rely on background delivery for crisis handling).
  - Support offline message viewing and queued outbound drafts via direct durable replay (and `/sync` v3+ only once safe message storage parity is proven).
- [x] **2.2 Live Insights & Correlation Engine (`InsightsView` → `/api/v1/insights/me`) `[ios][api]`**
  - Remove `InsightsModel.sample` from production paths.
  - Render real 14/30-day Mood + Sleep dual-overlay chart (`ScrubChart` / Swift Charts) + bipolar energy axis when enabled.
  - Surface 1–2 plain-language correlation cards from `patient_correlation_cache` (*"On days you slept 7+ hours, anxiety averaged 1.8 points lower"*).
  - Design an encouraging, honest empty state before threshold (*"Check in 5 times to unlock your first personal pattern — you're at 2 of 5"*).
  - Gate AI weekly reflection strictly behind patient AI consent + BAA check, clearly labeled *"Reflection aid — not a clinical diagnosis"*.
- [x] **2.3 Personalized Stanley-Brown Safety Plan (`SafetyPlanView` → `/api/v1/safety/my-plan`) `[ios]`**
  - Combine the permanent offline 988/741741 crisis card with the patient's versioned Stanley-Brown Safety Plan (Warning Signs, Internal Coping, Social Distractions, People to Ask for Help with 1-tap `tel:`/`sms:`, Professionals, Making Environment Safe, Reasons for Living).
  - Cache encrypted locally so the personal plan opens in **<200ms completely offline**.
  - Support in-app collaborative signing (`POST /api/v1/safety/my-plan/sign`).
- [x] **2.4 Live Profile & Privacy Sovereignty (`ProfileView`) `[ios]`** *(verified: 71 distinct passing tests, unsigned Release build green, zero demo strings)*
  - Keep real name, Sign Out, version footer, and Acknowledgements; add wired live controls (no dead rows):
    - **Your Privacy Promise** card → opens **Patient Access Log** (`GET /api/v1/patients/me/access-log`).
    - **Notifications & Quiet Hours** (wired to `/api/v1/notifications/prefs` + local schedule).
    - **Face ID & App Lock** (real toggle bound to Enclave crypto).
    - **Consent & Sharing** (relocated from legacy `CareView`, live `GET/POST /api/v1/consent`).
    - **Export My Data** & **Delete My Account** (App Store 5.1.1).

**Exit Gate:** Zero `.sample` models reachable in Release builds; live message round-trip tested between clinician web and iOS; personal Safety Plan opens in airplane mode; Patient Access Log displays real `audit_log` entries.

---

### Wave 3 — The Clinic-Room Payoff & Daily Utility: Pre-Visit Story, Medications, Voice Journal & Week-1 Onboarding (Weeks 7–11)
**Human Outcome:** *Users experience the "aha!" moment that makes COPE indispensable: walking into therapy or psychiatry with an effortless 2-week story, tracking meds without nagging, and speaking a 20-second voice journal when typing feels too hard.*

#### Deliverables
- [x] **3.1 Pre-Visit Story & Shared Agenda (`PreVisitView` + `/api/v1/pre-visit`) `[api][ios][web]`**
  - Add `GET /api/v1/pre-visit/current` and `PUT /api/v1/pre-visit/current/agenda` (auto-compiling last 14 days: mood trajectory, sleep average & notable drops, medication consistency, latest PHQ-9/GAD-7/ASRM scores, and top triggers).
  - Wire `PreVisitView` so patients can toggle which items to include, add freeform questions (*"Ask about morning grogginess"*), tap **"Share with my care team"**, or generate a clean **clinical PDF export** (accessible even if their provider isn't on COPE yet).
- [x] **3.2 Live Medications & Side-Effect Logging (`MedicationsView`) `[ios]`**
  - Wire `MedicationsView` to `GET /api/v1/medications/today` and `POST /api/v1/medications/:id/logs`.
  - Support warm, non-judgmental status chips: **Taken · Late · Skipped** + optional 1-tap side-effect tags (*Drowsy, Nausea, Restless, Brain fog, Headache, Other*).
  - Allow adding/editing personal med reminders and displaying gentle adherence trends without shame language.
- [x] **3.3 Voice-First Journal with Selective Sovereignty (`JournalView`) `[ios]`** *(simulator verified; physical on-device dictation check tracked before TestFlight)*
  - Wire `JournalView` to `GET/POST/PATCH /api/v1/journal`, `PATCH /api/v1/journal/:id/share`, and `POST /api/v1/voice/transcribe` (multipart audio upload + on-device dictation fallback).
  - Clear, unmistakable per-entry privacy pill: **Private (Only Me)** (default) vs. **Shared with Care Team**.
  - Rotating gentle, optional prompts (never mandatory) + encrypted local **FTS5 search**.
- [x] **3.4 Progressive Week-1 Onboarding ("Value Before Effort") `[ios]`** *(verified: 38.84s onboarding-to-first-Quick-save on simulator; 66 app unit + 4 UI + 3 FeatureToday tests passing)*
  - Unify `OnboardingConsentView` + `OnboardingIntakeView` + `OnboardingView` into a calm, 5-screen Day-1 flow:
    1. **Warm Welcome & Why COPE Helps** (preview of the Pre-Visit Story — immediate clinic-room value).
    2. **Privacy Promise** (plain English: no ads, no data selling, PHI-free lock screens, revocable sharing).
    3. **Your Care Focus** (select conditions/goals → configures adaptive dual-axis bipolar vs. unipolar flow).
    4. **Your Rhythm** (choose 1 optional check-in window, or *"No reminders for now"*).
    5. **Your First 15-Second Check-In** (immediate low-friction win before landing on Today).
  - **Days 2–7 Progressive Disclosure:** Introduce triggers, body map, journal prompts, and med reminders gradually as quiet dismissible cards on Today—never a Day-1 configuration wall.

**Exit Gate:** Patient can complete onboarding → first check-in in <90s total; Pre-Visit PDF and care-team share verified; voice journal transcribes and saves privately by default; medication logs persist and appear on clinician timeline.

---

### Wave 4 — Living Rhythm, Anti-Fatigue Reminders, Micro-Sanctuaries & Quick-Log Surfaces (Weeks 10–14)
**Human Outcome:** *COPE becomes a gentle, zero-guilt daily companion that shows up at the right moment, backs off when ignored, and offers 60 seconds of real relief during hard moments.*

#### Deliverables
- [x] **4.1 Living Rhythm & Compassionate Recovery (`TodayDashboardView`) `[ios]`** *(14-day Living Rhythm ribbon, Grace Days, "Take a breather" pause wired to `reminders_paused_until`, compassionate welcome-back copy & zero-PHI `bad_day_returned` verified)*
  - Replace bare streak numbers with the **14-day Living Rhythm ribbon** (*"Showed up X of last 14 days"* + soft visual dots).
  - Implement **Grace Days** and **Pause / Taking a Breather** mode in Profile + Today.
  - Dynamic compassionate welcome-back copy after ≥3-day gaps (never *"You broke your streak"*).
- [x] **4.2 Anti-Fatigue Local & Push Notification Engine `[ios][api]`** *(local `UNCalendarNotificationTrigger` with AM/PM split, daily cap, ≥4h spacing, quiet hours, 5-ignored auto-taper, `COPENoteService` NSE, and native APNs HTTP/2 sender with `mutable-content=1` & pause/quiet-hours/local-dedupe guards verified)*
  - Schedule local `UNCalendarNotificationTrigger` reminders for check-in (optional **AM sleep / PM mood** split) and medications.
  - Ship an iOS **Notification Service Extension (NSE)** guaranteeing neutral, PHI-free lock-screen copy for all remote pushes (`"New note in COPE"`, `"A quiet moment to check in"`).
  - Enforce hard **Anti-Fatigue Guardrails**:
    - Daily prompt cap (default max 1–2/day; user-adjustable).
    - Minimum 4-hour spacing between non-med nudges.
    - Absolute user-defined quiet / blackout hours (default 10 PM – 8 AM).
    - **Auto-taper rule:** If 5 consecutive check-in notifications are ignored, stop daily pings and show one gentle in-app/single card: *"We noticed notifications might feel noisy right now. Want to pause or adjust them?"*
- [x] **4.3 60-Second Micro-Sanctuaries `[ios]`** *(Steady Breath 4-4-4-4 + CoreHaptics respecting Reduce Motion, 5-4-3-2-1 Grounding, One Tiny Anchor with `/patients/me/strategies`, Sleep Wind-Down, zero-PHI `micro_sanctuary_used` verified)*
  - **Steady Breath / Grounding:** 1-tap from Today or post-high-anxiety check-in (≥7/10); 4-4-4-4 visual + gentle CoreHaptics pacing + 5-4-3-2-1 sensory grounding option; respects Reduce Motion.
  - **One Tiny Anchor (Behavioral Activation):** Offered gently when mood ≤3/10 or anhedonia is elevated; 1-tap selection from low-effort daily anchors + clinician-curated strategies from `/api/v1/patients/me/strategies`.
  - **Sleep Protection / CBT-I Foundations:** Bite-sized sleep-regularity card triggered gently when sleep drops ≥2 hrs below personal 14-day median or during elevated bipolar energy.
- [x] **4.4 Ultra-Low-Friction Lock-Screen & Widget Quick-Log `[ios]`** *(`COPEMoment` discreet zero-PHI WidgetKit + `LogMood` AppIntent + Siri shortcut verified)*
  - Interactive `WidgetKit` widget (discreet neutral appearance — no clinical labels on lock screen!) + actionable notification quick-actions + Siri App Shortcut (*"Check in with COPE"*) sharing one `LogMood` AppIntent.
- [x] **4.5 Structured Between-Visit Clinician Prompts `[api][ios][web]`** *(verified across API `structured-prompts.ts`, iOS Wave 2 quick-reply chips, and Web `MessagesPage.tsx` composer)*
  - Add templated prompt message type to `/api/v1/messages` so clinicians can send 1-tap structured check-ins (*"How is the new medication settling?"* with quick-reply chips) that link directly to the patient timeline.

**Exit Gate:** Zero PHI in any notification or widget snapshot verified via automated test; auto-taper triggers after 5 ignored nudges; haptic grounding respects Reduce Motion; AM/PM split writes cleanly to the same `entry_date` record without overwriting AM sleep data.

---

### Wave 5 — Validated Clinical Anchors, Passive Sensing & Clinician Loop Alignment (Weeks 13–18)
**Human Outcome:** *Weekly clinical scales feel calm and meaningful (showing genuine progress, not scary raw scores), passive Apple Health sleep/activity quietly cuts manual entry burden, and clinicians can act on deterioration without alert fatigue.*

#### Deliverables
- [x] **5.1 Full Validated Assessment Suite (`AssessmentView` + `CopeCore`) `[ios][shared]`** *(`CopeCore` SPM package + Swift XCTest conformance runner passing 100% of all 7 shared JSON fixture files; live one-question-per-screen `AssessmentsView` with `"q1".."qN"` keys, Reliable Change summary, and mandatory inline Safety Handoff verified)*
  - Move validated scoring, severity banding, Reliable Change Index (PHQ-9 MCID = 5 pts, remission <5; GAD-7 MCID = 4 pts, remission <5), and real validated item copy for **PHQ-9, GAD-7, ASRM, ISI, C-SSRS, WHODAS 2.0, and QIDS-SR** into a dedicated `CopeCore` SPM package.
  - Wire **Swift XCTest runner** against the shared cross-platform JSON conformance fixture corpus (`packages/shared` — any scoring divergence fails CI).
  - One question per screen with gentle auto-advance, calm result interpretation (*"Down 4 points since two weeks ago — meaningful progress"*), and mandatory shared Safety Handoff on PHQ-9 Item 9 > 0 or C-SSRS positive.
- [x] **5.2 Opt-In HealthKit Passive Sensing (`HealthKit` → `/api/v1/health-data/sync`) `[ios][api]`** *(granular per-signal revocable consent UI, silent read denial returning `nil` never `0h`, on-device rhythm derivation, zero raw GPS, `POST /health-data/sync` verified)*
  - Granular, revocable, per-signal consent UI (*Sleep · Steps & Activity · Heart Rate Variability · Mindful Minutes · State of Mind*) explaining *why* each signal helps (less manual typing + earlier sleep-shift awareness).
  - Pre-fill morning sleep hours from `HKCategoryType.sleepAnalysis` (editable by user).
  - Compute derived rhythm indicators **on-device** (sleep-regularity index, 7-day sleep delta, activity variance) — transmit derived clinical indicators, **never raw GPS traces**.
  - Design for Apple's silent read denial (empty results never treated as "0 hours slept").
- [x] **5.3 Clinician Web Console Alignment (`apps/web`) `[web][api]`** *(live messaging, structured prompt composer, Pre-Visit shared agenda viewer, stickiness summary, and non-interruptive Reliable Change / Not-On-Track caseload triage verified)*
  - Surface live patient messaging threads, structured prompt composer, Pre-Visit shared agendas, and **Not-On-Track / Reliable Change** caseload sorting so clinicians close the loop fast without alert fatigue.
  - Maintain strict alert-fatigue discipline: non-interruptive by default; interruptive alerts reserved strictly for clinically signed-off high-acuity signals (DG-2).

**Exit Gate:** All 7 assessment scales pass shared cross-platform scoring fixtures in Swift & TypeScript; HealthKit pre-fills sleep gracefully when granted and degrades invisibly when denied; clinician web can view a patient's Pre-Visit agenda and send a structured prompt received live on iOS.

---

### Wave 6 — Native Android Parity, Accessibility, Equity, Healthy Metrics & Pilot Gate (Weeks 16–24)
**Human Outcome:** *Mental health care isn't iPhone-only. Android patients get the exact same warm, private, low-burden experience, every screen works seamlessly with assistive tech, and COPE measures healthy human outcomes before welcoming its first real-patient pilot.*

#### Deliverables
- [ ] **6.1 Native Android Parity Build (`apps/android`) `[android]` *(Separate Lane D — outside current iOS scope until Wave 2+ iOS contracts stabilize)***
  - Port Waves 0–5 on Jetpack Compose + Material 3, Room + SQLCipher + Tink, `BiometricPrompt` + `CryptoObject`, `FLAG_SECURE`, Health Connect 1.1 (normalizing HRV RMSSD vs. iOS SDNN server-side), Glance quick-log widget, FCM data-only PHI-free notifications, and JUnit runner for the shared scoring conformance fixtures.
- [ ] **6.2 Full WCAG 2.2 AA & Trauma-Informed Accessibility Audit `[ios][android][web]`**
  - Dynamic Type up to AX5 / Android 200% font scale (zero clipping or truncation on `Fraunces`/`Figtree`).
  - VoiceOver & TalkBack audit across Three-Gear Check-In, Care, Safety Plan, and Assessments.
  - Explicit WCAG checks: **3.2.6 Consistent Help** (fixed 988 placement), **3.3.7 Redundant Entry** (never re-ask already known intake/sleep data), **3.3.8 Accessible Authentication** (password managers, paste, and biometrics always allowed).
  - Prepare i18n string extraction for top patient languages (starting with Spanish `es-US`, given strong evidence that cultural/linguistic adaptation cuts dropout below ~11%).
- [x] **6.3 First-Party, Privacy-Safe Healthy Stickiness Metrics `[api][web]`** *(zero-PHI `stickiness_telemetry_events` ingest + `StickinessSummaryCard` live on Web Dashboard; automated CI guardrails verified)*
  - Instrument strictly first-party, zero-PHI aggregated product metrics (zero third-party SDKs):
    - **D7 / D30 Active Check-In Retention** (benchmark: dramatically exceed 3.3% commercial median)
    - **Bad-Day Recovery Rate** (% returning within 7 days after a ≥3-day gap or mood ≤3/10)
    - **Quick-Log Completion Time** (target median ≤20s)
    - **Care-Team Loop Closure Rate** (% of shared check-ins/messages acknowledged before next visit)
    - **Pre-Visit Summary Share Rate** (% of scheduled visits with agenda attached)
    - **Notification Opt-Out / Auto-Taper Rate** (target <15%; rising triggers prompt-frequency review)
- [ ] **6.4 Real-Patient Pilot Gate `[clinical][compliance][infra]`**
  - Clinical advisor written sign-off on all `ALERT_THRESHOLDS` and relapse rules (DG-2).
  - Completed SaMD CDS classification memo (confirming Non-Device CDS boundaries under FDA Jan 6, 2026 guidance).
  - Completed HIPAA Security Risk Assessment (aligned to NPRM) + BAA inventory verified + App Store (1.4.1 / 5.1.1 / 5.1.3) & Play Health declarations passed.
  - Digital Navigator onboarding guide for pilot clinic staff.

**Exit Gate:** iOS + Android feature & scoring parity green; WCAG 2.2 AA audit zero critical/high issues; privacy-safe stickiness dashboard live; all clinical & compliance gates signed off for first real-patient pilot.

---

## 6. Compassionate Copywriting Guide ("How COPE Speaks")

Language *is* clinical UX. Every string across iOS, Android, Web, and notifications must follow this voice:

| Moment | ❌ Never Say (Guilt / Cold / Clinical) | ✅ Say This (Warm / Trauma-Informed / Human) |
|---|---|---|
| **Missed 4 days** | *"You broke your 12-day streak! Log now to restart."* | *"Good to see you. Pick up wherever you are today — nothing was lost."* |
| **Heavy depressive day** | *"Please complete all 10 required fields."* | *"Today feels heavy? One tap is enough. You don't have to explain."* |
| **Skipped medication** | *"Non-adherent dose recorded. Take meds as prescribed."* | *"Logged as skipped. Want to note a side effect or reason for your care team?"* |
| **Lock-screen notification** | *"Time to log your depression & anxiety symptoms!"* | *"A quiet moment for you, whenever you're ready."* |
| **Insights empty state** | *"Insufficient data (0/5 entries)."* | *"Check in 5 times to start noticing personal patterns. You're at 2 of 5."* |
| **Offline check-in save** | *"Network error 503. Submission failed."* | *"Saved safely on your phone. We'll sync it automatically when you're back online."* |
| **Elevated SI / Safety** | *"CRITICAL RISK ALERT TRIGGERED."* | *"Thank you for being honest about how hard things feel right now. You don't have to carry this alone — free, confidential support is one tap away."* |
| **Notification fatigue** | *(Keep pinging daily forever)* | *"We've paused reminders for a bit so we don't add noise. Turn them back on anytime."* |
| **Data privacy** | *"View HIPAA Privacy Policy (42 pages)."* | *"Your words are never sold or used for ads. See exactly who has viewed your record."* |

---

## 7. Concord Team Coordination & Lane Ownership

To execute cleanly without file collisions across Concord agents:

| Lane | Primary Scope / Directories | Key Dependencies |
|---|---|---|
| **Lane A — API & Shared Contracts** | `apps/api/src/routes/{patients,pre-visit,messages,insights,sync}/*`, `packages/shared/*`, `docs/api/openapi.json`, migrations `022+` | Owns OpenAPI regen & additive backend contracts (Wave 0.1–0.3, 3.1, 4.5). Never weakens `.claude/rules/auth-system.md`. |
| **Lane B — Native iOS Patient App** | `apps/ios/COPE/Sources/*`, `apps/ios/Packages/{DesignSystem,CopeCore,FeatureToday}/*`, `apps/ios/COPE/Tests/*` | Consumes regenerated `COPEOpenAPI`; executes Waves 0.4, 1, 2, 3, 4, 5.1–5.2 sequentially (`codex:90ff7855` currently active here). |
| **Lane C — Clinician Web Loop** | `apps/web/src/*` | Builds clinician messaging threads, structured check-in composer, Pre-Visit agenda viewer, Not-On-Track triage (Waves 2.1, 3.1, 4.5, 5.3). |
| **Lane D — Native Android Parity** | `apps/android/*` | Launches once Wave 2 iOS contracts & SQLCipher `/sync` behavior stabilize (Wave 6.1). |
| **Lane E — Safety, Scoring & QA Gate** | `packages/shared` scoring fixtures, `apps/ios/COPE/UITests/*`, accessibility & Tier 4 guardrail audits | Enforces cross-platform scoring parity, PHI-free notification tests, offline airplane-mode tests, and WCAG 2.2 AA gates across every wave. |

### Concord Handoff Rules
1. Always call `start_work` declaring exact `expected_files` before editing; resolve overlaps before writing code.
2. Never restore a hidden iOS tab (`Insights`, `Care`, `Medications`, `Journal`, `PreVisit`) in `MainShellView` until its live API wiring, error state, and empty state pass tests — **no `.sample` leaks in Release builds**.
3. Every wave ends with a peer check via Concord on safety paths, Tier 4 anti-feature compliance, and zero-PHI notification hygiene.

---

## 8. Immediate Next Step (Wave 0 Kickoff)

Upon operator authorization to move from planning into execution:
1. **Lane A (API/Shared):** Audit OpenAPI vs. live routes, add `trackingProfile` flags on `GET/PATCH /api/v1/patients/me`, add `GET /api/v1/patients/me/access-log`, and regenerate `COPEOpenAPI`.
2. **Lane B (iOS):** Implement Wave 0.4 device privacy hardening (Enclave biometric lock + app-switcher blur + inactivity lock), then immediately begin **Wave 1** (removing hardcoded `isBipolar: false` and fixed 5 steps to ship the **Three-Gear Adaptive Check-In** + encrypted offline persistence).
3. **Human / Clinical Track (parallel):** Continue clinical advisor threshold sign-off (DG-2) so pilot release is never blocked by regulatory sign-off once Wave 2–3 land.
