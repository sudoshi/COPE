# COPE Mental Health App — Stickiness Assessment & Must-Have Feature Checklist

> **Date:** December 26, 2026\
> **Document ID:** ACUM-COPE-STICKINESS-001\
> **Status:** **PRIMARY GOALSET** — per operator direction, a new execution plan addressing every concern below is imperative.\
> **Scope:** Evidence-based retention/stickiness analysis for users with depression, anxiety, and bipolar disorder, grounded in COPE's actual codebase (`apps/api`, `apps/ios`, `COPEApp-Prototype`, `docs/strategy/`).

---

## 0. Current TestFlight Blocker Verification (2026-12-26)

All 3 original default-UI TestFlight blockers previously flagged in `cope-ios-tf-90ff` have been **verified resolved in the current working tree**:

1. **Consent/onboarding gates:** `apps/ios/COPE/Sources/COPEApp/RootView.swift` now enforces `PatientDestination.resolve(consents:onboarded:)` (`.consent` → `.intake` → `.home`), with explicit `.unavailable` / `restoreFailed` retry and sign-out states.
2. **Hero check-in submission & error handling:** `apps/ios/Packages/FeatureToday/Sources/FeatureToday/TodayDashboardView.swift` now invokes `begin()`, `CheckInView.swift` uses an `async throws` `onSubmit` with visible error alerts and `sending` state, and `AuthenticatedHomeView.swift` persists pending drafts to `DailyEntryDraftStore` before submit.
3. **Sample data & dead Profile controls:** `apps/ios/Packages/FeatureToday/Sources/FeatureToday/ProfileView.swift` now removes `.sample` data, fake settings rows, and onboarding replay, showing the real name, synthetic beta notice, Sign out confirmation dialog, version footer, and Acknowledgements.

---

## 1. Executive Verdict

Real-world retention in mental health apps is brutal: median **30-day retention is ~3.3%** and median daily active usage is **~4.0%** across 93 commercial apps (Baumel et al., *JMIR* 2019). Even in controlled clinical trials of depression apps, pooled dropout is **26.2%**—and **47.8%** after adjusting for publication bias (Torous et al., *J Affect Disord* 2020).

**The single most important takeaway for COPE:**\
COPE already sits on the winning side of the evidence—it is a **clinician-connected, privacy-first, bipolar-capable monitoring tool**, not a standalone wellness app or an AI chatbot. Human feedback/support + in-app mood monitoring are the two most consistent protective factors against dropout across the literature.

However, **right now COPE's patient UI undermines its own stickiness thesis**:
1. Several core retention loops exist in the backend API (`messages`, `insights`, `journal`, `medications`, `health-data`, `voice`, `sync`), **but are still missing or backed by `.sample` demo data on iOS**.
2. The hero check-in flow is **10 steps**—which risks severe drop-off during depressive/executive-dysfunction days unless paired with a 15-second "low-energy / quick log" path.
3. `CheckInView` currently initializes `CheckInViewModel(isBipolar: false)` hardcoded, bypassing COPE's biggest clinical wedge (dual-axis bipolar tracking).

---

## 2. What the Evidence Says Makes Mental Health Apps Sticky

### Why Users Actually Stay
| Evidence-Backed Driver | Key Finding / Source | Product Implication for COPE |
|---|---|---|
| **Human Support & Digital Therapeutic Alliance** | Lower dropout when apps include human feedback/support and mood monitoring (Torous et al., 2020; *World Psychiatry* 2025). Supported > self-guided. | Make the **care-team loop visible**: "Dr. Alvarez saw your check-in / replied," structured between-visit prompts, and shared pre-visit agendas. |
| **Solving a Real Clinical Pain Point ("The Clinic Room")** | Bipolar trackers like eMoods and True Colours retain users because they solve *forgetting symptoms between appointments* and catch early relapse signals (sleep drop >2h). | Frame onboarding and check-ins around **"10–20 seconds/day → a clear summary your clinician actually uses."** |
| **Actionable Insight Loops (Not Raw Charts)** | Personal informatics research shows users abandon apps that collect data without turning it into meaning ("data black hole"). | Surface plain-language correlations (*"On days you slept 7+ hrs, anxiety averaged 1.8 pts lower"*) and tie dips to micro-actions. |
| **Low Cognitive Load & State-Aware Design** | Depressed/anxious users experience executive dysfunction. Cognitive load is a first-order constraint, not polish (trauma-informed design, *PMC12304634*). | Offer a **1-tap / 15-second minimum check-in** alongside the full adaptive check-in. Progressive disclosure during Week 1. |
| **Evidence-Based Micro-Interventions** | Digital CBT-I (sleep) shows durable 12-mo gains; behavioral activation apps show large effects (*d*≈1.03); JITAIs/EMIs show small durable gains (*g*=0.15, stronger when <6 weeks to avoid fatigue; *BMJ Mental Health* 2025). | Pair tracking with brief, optional in-the-moment tools (breathing/grounding, sleep hygiene, 1 tiny behavioral activation step). |
| **Privacy & Safety Trust** | Mental health data carries high stigma; FTC enforcement (BetterHelp) scarred user trust. Casual device exposure (lock-screen previews) drives uninstalls. | PHI-free push banners, instant Face ID lock, plain-language privacy promise, patient-facing access log, and zero ad/tracking SDKs. |

### Why Users Abandon Mood-Tracking Apps
Qualitative studies consistently flag **five abandonment triggers**:
1. **Streak guilt & toxic gamification:** Missing a day during a depressive episode → broken streak → shame → avoiding the app entirely.
2. **Survey fatigue:** Multi-screen mandatory forms with free-text inputs turn self-care into homework.
3. **The "data black hole":** Logging daily for weeks with no clinician response, no pattern discovery, and no practical next step.
4. **Notification habituation & intrusion:** Static daily pings ("Log your mood!") cause desensitization and uninstalls.
5. **Privacy / stigma anxiety:** Fear of third-party sharing or someone glancing at a sensitive lock-screen notification.

> **Key clinical nuance:** Engagement correlates only modestly with outcomes (*r* = 0.16 in a 2025 meta-analysis of 28 studies). COPE should optimize for **meaningful, low-burden adherence and returning after a dip**, not raw daily screen time.

---

## 3. Current COPE Audit: Where You Stand Today

Grounded in the repository state (`apps/api/src/routes/*`, `apps/ios/Packages/FeatureToday/*`, `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`):

| Stickiness Pillar | Backend / API Status | Native iOS Patient UI Status | Honest Score |
|---|---|---|---|
| **1. Care-Team Connection (Messaging)** | ✅ Built (`/messages` route, WS `message.created`, crisis screen, response-time expectations) | ⚠️ `CareView.swift` still renders demo content; not wired to live threads | **2 / 5** |
| **2. Low-Friction Check-In** | ✅ Built (`daily-entries`, 21 clinical domains, notes) | ⚠️ 10-step `CheckInView` exists with dictation & submission alert, but **no 15-sec quick-log mode** and `isBipolar: false` is hardcoded | **2.5 / 5** |
| **3. Actionable Insights (No Data Black Hole)** | ✅ Built (`/insights`, `/risk-scores`, correlation cache) | ⚠️ `InsightsView.swift` uses `InsightsModel.sample` demo data | **1.5 / 5** |
| **4. Pre-Visit Prep & Shared Agenda** | ⚠️ Partial (data exists; summary/agenda endpoint planned) | ⚠️ `PreVisitView.swift` uses demo content | **1 / 5** |
| **5. Bipolar / Adaptive Clinical Depth** | ✅ Strong (dual-axis mood, mania/hypomania, 7 validated scales in `@cope/shared`) | ⚠️ `CheckInView` hardcodes `isBipolar: false`; `AssessmentView` defaults to PHQ-9 sample flow | **2 / 5** |
| **6. Medications & Sleep Loops** | ✅ Built (`/medications`, `/health-data`) | ⚠️ `MedicationsView.swift` logging not yet wired; local reminders & HealthKit not yet live | **2 / 5** |
| **7. Crisis Safety & Trust** | ✅ Strong (Stanley-Brown, C-SSRS, 988/741741, append-only audit, field encryption) | ◑ `SafetyPlanView` shows offline 988 Call/Text; `RootView` & `ProfileView` beta hardening landed; personal safety plan, access log, & account deletion still missing in default shell | **3.5 / 5** |
| **8. Forgiving Habit & Notification System** | ◑ `patient_push_tokens` table landed; prefs exist | ⚠️ Local `UNCalendarNotificationTrigger` reminders, AM/PM split, blackout windows, & lock-screen widgets not yet built | **1.5 / 5** |

---

## 4. Must-Have Features Checklist (Prioritized)

### Tier 1 — Table-Stakes Retention (Must Have Before Real-Patient Pilot)
Without these, users will churn within Days 1–14 regardless of visual polish.

- [ ] **Two-speed Daily Check-In ("Bad-Day Mode" + Full Check-In)**
  - Default **15–20 second Quick Check-In**: Mood + (Elevated axis if bipolar) + Sleep hours + Anxiety + single-tap Done.
  - Optional **"Add more detail"** expansion to the full 10-step flow (feelings, body map, triggers, reflection, dictation).
  - Never force free text or multi-screen completion to save an entry.
- [ ] **Live Care-Team Messaging Loop (`CareView` → `/messages`)**
  - Real async thread with care team, clear response-time expectations (*"Usually replies within 1 business day"*), and visible **read / clinician-viewed confirmation** so logging never feels like a void.
  - Persistent **non-crisis framing** + instant 988/741741 handoff if crisis language is detected.
- [ ] **Live Insights & Plain-Language Correlations (`InsightsView` → `/insights/me`)**
  - Remove `.sample` data; show real 14/30-day mood + sleep overlay (Swift Charts).
  - At least 1–2 human-readable pattern cards (*"Sleep under 6 hrs was followed by higher anxiety on 4 of 5 days"*), gated by minimum data threshold with clear empty-state copy (*"Check in 5 times to unlock your first pattern"*).
- [ ] **Working Pre-Visit Summary & Shared Agenda (`PreVisitView`)**
  - Auto-generated 2-week digest (mood range, avg sleep, med adherence, latest PHQ-9/GAD-7/ASRM, top flagged events).
  - Editable patient agenda (*"What I want to talk about"*) with one-tap share to care team or exportable PDF.
- [ ] **Forgiving Streaks & Compassionate Re-Engagement**
  - Track *"days you showed up"* / rolling 14-day view or freeze-day-protected streaks—never reset harshly to `0` after a rough day.
  - Re-engagement copy after a gap must be warm and zero-guilt (*"No pressure—whenever you're ready, a quick check-in is here"*).
- [ ] **Offline-First Persistence & Honest Save Feedback**
  - Encrypted local draft + outbox queueing (GRDB/SQLCipher or existing encrypted store) so check-ins submitted on poor cellular/Wi-Fi are never lost.
  - Clear visual confirmation (*"Saved on device — will sync"* vs. *"Synced"*).
- [ ] **Consent, Privacy & Control Basics**
  - Keep real consent & onboarding gates enforced before entering the app (done in `RootView.swift`).
  - **PHI-free push notifications** (neutral lock-screen copy only; details after auth).
  - **Sign-out** (done in `ProfileView.swift`), **Face ID / biometric app lock**, **in-app account deletion** (App Store 5.1.1), and a **patient-facing access log** (*"Who viewed my data"*).
- [ ] **Always-Available Safety Plan & 988 Access (≤1 Tap)**
  - Keep hardcoded offline 988 (Call/Text/Chat) & Crisis Text Line 741741 reachable from every major tab and check-in safety branch.
  - Wire the patient's personalized **Stanley-Brown Safety Plan** with offline cache.

---

### Tier 2 — Condition-Specific Depth (COPE's Competitive Wedge)
This is what differentiates COPE from Daylio, Bearable, Headspace, and standalone trackers.

- [ ] **Adaptive Condition Branching (Fix Hardcoded `isBipolar: false`)**
  - Drive mania/hypomania dual-axis items from the patient's clinical profile/intake (elevated mood, racing thoughts, irritability, decreased need for sleep).
  - Skip irrelevant mania questions for unipolar-only patients to reduce survey fatigue.
- [ ] **Split AM / PM Check-In Option**
  - Morning micro-prompt (≤10 sec): sleep hours, bed/wake time, sleep quality, restedness.
  - Evening micro-prompt (≤15 sec): mood, anxiety, energy, meds, optional note.
  - User-controlled toggle during onboarding or in Profile (never force two pings if user wants one).
- [ ] **Medication Adherence, Side-Effect Capture & Local Reminders**
  - Wire `MedicationsView` to `GET /medications/today` + `POST /medications/:id/logs`.
  - One-tap *Taken / Skipped / Late* + optional side-effect tag.
  - Local `UNCalendarNotificationTrigger` reminders with snooze and zero-PHI banner text.
- [ ] **In-the-Moment Micro-Interventions (Low-Stimulus Relief)**
  - 1-tap **60-second grounding / box-breathing** for acute anxiety spikes (accessible straight from Today or high-anxiety check-in).
  - Optional 1-line **behavioral activation** prompt when mood/energy is very low (*"Pick one tiny thing for today: drink water, step outside 2 min, text one person"*).
  - Bite-sized **sleep hygiene / CBT-I nudges** when sleep drops below personal baseline.
- [ ] **Lock-Screen Widget & Actionable Notification Quick-Log**
  - Interactive notification action or iOS widget allowing a 1-tap mood check-in without navigating deep menus.
- [ ] **Voice-First Journaling + Search + Selective Sharing**
  - Wire `JournalView` to `/journal` + `/voice/transcribe` (low friction when typing feels heavy).
  - Clear per-entry toggle: **Private (only me)** vs. **Shared with care team**—emotional safety drives honest journaling.
  - Full-text search over encrypted local entries.
- [ ] **Structured Between-Visit Clinician Prompts**
  - Allow clinicians to send quick templated check-ins (*"How's the new dose feeling this week?"*) that render as native cards with quick-reply chips.

---

### Tier 3 — Long-Term Habit & Clinical Loops
Features that reduce manual burden over months 2–12 and improve clinical outcomes.

- [ ] **Progressive Week-1 Onboarding (Value Before Effort)**
  - Day 1: Explain *why* COPE is different (care-team connected + dual-axis if relevant), preview the Pre-Visit summary, do **1 fast check-in**, and set 1 optional reminder window.
  - Days 2–7: Gradually unlock tags, triggers, body map, journal prompts, and med tracking—no Day-1 configuration wall.
- [ ] **Passive Sensing to Cut Manual Burden (HealthKit / Health Connect)**
  - Auto-fill sleep duration, steps/activity, HRV, and mindful minutes (with explicit, revocable consent).
  - Graceful fallback when permissions are denied (Apple hides read denials by returning empty sets).
  - Early-warning rule hooks (e.g., sleep drop ≥2 hrs from baseline) reviewed by clinicians—never alarmist push alerts.
- [ ] **Smart Notification Guardrails (Anti-Fatigue Engine)**
  - Hard cap on prompts per day (default 1–2 max).
  - Minimum spacing between alerts + strict user-configured quiet/blackout hours.
  - Pause/taper reminders automatically if ignored 5× in a row, replaced with a single gentle *"Want fewer reminders?"* prompt.
- [ ] **Full-Scale Validated Assessments (Weekly/Biweekly Anchors)**
  - Replace demo item flows with real validated wording for PHQ-9, GAD-7, ASRM, ISI, C-SSRS, WHODAS 2.0, and QIDS-SR.
  - Auto-advance one question per screen + instant plain-language result card showing **reliable change vs. prior score** (not just raw numbers) + item-9/C-SSRS safety handoff.
- [ ] **Gentle Digital Navigator / Check-In Context**
  - Track-level opt-in cues (*"You're not alone—your care team reviews these trends before your visit"*), plus clear "pause tracking" vacation/recovery mode.
- [ ] **Cultural, Linguistic & Accessibility Fidelity**
  - Full Dynamic Type (especially large sizes on `Fraunces`/`Figtree`), VoiceOver traits, Reduce Motion, and WCAG 2.2 AA contrast.
  - Plain, non-judgmental, trauma-informed reading level throughout; plan localization for top patient languages (deep cultural adaptation cuts dropout below ~11%).

---

### Tier 4 — Explicit Anti-Features (Do NOT Build)
Protecting retention also means refusing patterns that actively harm mental health users:

- ❌ **Loss-aversion / punishing streaks** (no red broken-streak flames, no "You lost your 12-day streak!").
- ❌ **Standalone "AI therapist" chat** (high clinical, sycophancy, and regulatory risk; keep AI strictly augmentation + human escalation).
- ❌ **Interruptive alerts for routine data** (leads to 49–96% alert override rates and uninstalls).
- ❌ **Third-party ad, behavioral analytics, or tracking SDKs** (destroys COPE's trust wedge).
- ❌ **Mandatory long free-text daily forms** (kills adherence during depressive/high-anxiety phases).
- ❌ **PHI in push banners, lock screens, logs, or unauthenticated app-switcher previews.**

---

## 5. How to Measure *Healthy* Stickiness

Don't optimize for raw screen time or opens/day—a healthy user who checks in for 20 seconds and closes the app is a *win*. Track:

| Metric | Why It Matters | Healthy Target Direction |
|---|---|---|
| **D7 / D30 Check-In Retention** | Standard benchmark vs. ~3.3% commercial 30-day median | Significantly above commercial baseline in clinician-connected pilot |
| **Bad-Day Recovery Rate** | % of users who return within 7 days *after* a 3+ day gap or low mood (≤3/10) | High = low shame/guilt, forgiving UX works |
| **Quick-Log Completion Time** | Measures cognitive/emotional burden | Median **≤20–30 sec** for quick mode |
| **Care-Team Loop Closure Rate** | % of shared check-ins/messages acknowledged before or at next visit | Core driver of long-term retention |
| **Pre-Visit Summary Share Rate** | % of scheduled visits with an app-generated summary/agenda attached | Proves "clinic-room" utility |
| **Notification Opt-Out / Mute Rate** | Early warning signal for reminder fatigue | Low (<15–20%); rising = reduce frequency |
| **Medication Log Consistency** | Actionable adherence utility (especially bipolar) | Sustained multi-week completion |

---

## 6. Top 5 Highest-Leverage Actions for the New Plan

1. **Close the loop on real data first (remove `.sample` leakage):** Wire `InsightsView`, `CareView` (`/messages`), `MedicationsView`, `JournalView`, and `PreVisitView` to COPE's existing APIs so patients never hit a fake screen or a data black hole.
2. **Add a 15-second Quick Check-In / "Bad-Day Mode"** beside the full 10-step `CheckInView`, and **stop hardcoding `isBipolar: false`** so bipolar patients immediately see COPE's dual-axis advantage.
3. **Wire local medication & check-in reminders** with PHI-free lock-screen text, user-selected AM/PM windows, and anti-fatigue caps/quiet hours.
4. **Ship forgiving streak framing + compassionate gap recovery** across Today and reminders, and finish **personal Stanley-Brown safety plan, Face ID lock, access log, and in-app account deletion**.
5. **Instrument the healthy retention metrics above** (privacy-safe, zero third-party SDKs) before the first real-patient beta cohort.

---

## Key Sources
- Baumel, A. et al. (2019). *Objective User Engagement With Mental Health Apps: Systematic Search and Panel-Based Usage Analysis.* JMIR.
- Torous, J. et al. (2020). *Dropout Rates in Clinical Trials of Smartphone Apps for Depressive Symptoms: A Systematic Review and Meta-Analysis.* Journal of Affective Disorders.
- Torous, J., Linardon, J., Goldberg, S. et al. (2025). *The evolving field of digital mental health.* World Psychiatry, 24(2):156–174.
- *BMJ Mental Health* (2025). Systematic review and meta-analysis of JITAIs/EMIs for depression, anxiety, and well-being (`10.1136/bmjment-2025-301641`).
- Qualitative personal informatics / mood-tracker abandonment literature (streak guilt, survey fatigue, data black hole, privacy anxiety).
- COPE internal sources: `COPEApp-Prototype/MobileAppCoreDesignPrinciples.md`, `docs/strategy/02-BEST-PRACTICES-AND-COMPETITIVE-LANDSCAPE.md`, `docs/strategy/06-IOS-GOLD-STANDARD-GAP-ANALYSIS.md`, `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`.
