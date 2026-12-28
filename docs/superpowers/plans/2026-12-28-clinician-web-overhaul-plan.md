# COPE Clinician Web Overhaul — Design and Development Plan

| | |
|---|---|
| **Status** | Approved by the owner 2026-12-28 |
| **Date** | 2026-12-28 |
| **Scope** | `apps/web` (clinician dashboard), plus the API routes, shared schemas and additive migrations it needs. The mobile and iOS apps are out of scope. |
| **Concord lead** | Claude Code (this session), by direct instruction of the owner |
| **Lanes** | A = Claude Code, B = Antigravity, C = Codex |

Item IDs (`P2-W1-03`) are stable handles for Concord slice assignment. A box is ticked only when the
item meets the Definition of Done in section 6.

---

## 1. Decisions already made

| # | Decision | Source |
|---|---|---|
| D1 | Deliver **in place, wave by wave** on `main`. No parallel app, no long-lived branch. | Owner |
| D2 | Backend work **in support of web** is in scope (routes, `@cope/shared` schemas, additive migrations). | Owner |
| D3 | **Role-aware, both care settings**: specialty psychiatry/psychology panels and collaborative care (CoCM) in primary care. | Owner |
| D4 | **Structure from Medgnosis, look from the COPE mobile app.** Keep the Medgnosis Panel/Patient layout, density, keyboard workflows and token architecture; take colour, type, surfaces and the raised C branding from the native iOS design tokens, in light and dark. Clinical severity colours stay distinct from the brand accent. (Amended 2026-12-28; originally "Medgnosis as it is, COPE blue accent".) Codex makes the first pass on the theme; Lane A reviews and revises. | Owner |
| D5 | Protected auth area: **visual-only restyle** of Login, Register, MFA, ChangePasswordModal and AppShell, **plus** the fix for admin logins being signed as `clinician`. All flows, endpoints and test ids preserved. | Owner |
| D6 | All four large modules are in the plan: **billing ledger, SMART on FHIR launch, quality and outcomes reporting, AI documentation and explainable risk**. | Owner |
| D7 | Three implementation lanes: Claude Code, Antigravity, Codex. | Owner |
| D8 | The two confirmed API authorization holes are **hotfixed before the overhaul** (`fix/clinician-authz-medications-care-team`, merge approved 2026-12-28). | Owner |
| D9 | Order of the independent phases: **quality reporting, AI and explainable risk, SMART on FHIR, billing ledger**. | Owner |
| D10 | **The owner (Dr. Udoshi) gives clinical sign-off** on thresholds, alert tiers and clinical wording. | Owner |
| D11 | The M3 gate is an **internal heuristic review**, not external clinician sessions. | Owner |
| D12 | The **researcher role loses every patient-identifiable view**. Self-registered demo accounts hold that role. | Owner |
| D13 | A mixed old/new interface on cope.acumenus.net during Phases 1–2 is acceptable. | Owner |
| D14 | **Ten detailed synthetic clinical cases** are the reference data set for demos, heuristic review and E2E tests. | Owner |

### Decisions taken by the lead (say so if any is wrong)

| # | Decision | Why |
|---|---|---|
| L1 | "Medgnosis UX/UI" means the current **Aetheris** system (neomorphic surfaces, two-tier Panel/Patient cockpit, 44px top bar, mode-aware left rail), not the older Clinical Obsidian look. | Aetheris replaced Clinical Obsidian in Medgnosis around 2026-12-20. |
| L2 | **Tailwind v3.4**, matching Medgnosis, not v4. | The token bridge, `tailwindcss-animate` and the shadcn primitives lift across nearly verbatim on v3. A v4 move can be done later for both apps together. |
| L3 | **Minimum text size 12px (0.75rem).** Medgnosis's 8.5–11.5px text is not ported. | COPE already enforces readability in CI; none of the Aetheris specs set a floor; WCAG audit is a release gate. |
| L4 | **Every view is URL-addressable** (patient section, filters, search, page). | Medgnosis keeps cockpit section in Zustand, so sections cannot be deep-linked or restored. COPE needs links from alerts, messages and worklist rows. |
| L5 | **Hover is never the only path.** Every hover-reveal has a focus and click/tap equivalent. | The Aetheris specs define no keyboard or touch fallback; clinicians use tablets. |
| L6 | New modules ship **behind feature flags** until their milestone gate passes. | Every commit to `main` auto-deploys to cope.acumenus.net, which is the demo environment. |
| L7 | Billing rules are **data, not code**: versioned by effective date and reviewed before each release. | RTM rules changed in 2026 and again for 2027; several thresholds could not be verified from primary sources. |
| L8 | Six legacy dark palettes (crimson-gold etc.) are **retired**; COPE gets the Medgnosis palette engine with a default palette taken from the COPE iOS tokens, in light and dark. | D4 as amended. Old palette ids map to `cope-blue` on first load so nobody lands on a missing theme. |

---

## 2. Where we are starting from

### 2.1 COPE clinician web today

- **No design system.** Plain global CSS with custom properties, dark only, about 500 inline-style
  lines across the two largest pages. No Tailwind, Radix or shadcn. Three font sets are loaded at
  once. `components/ui` holds two components.
- **Data layer is not what the docs say.** TanStack Query is mounted but never used; every fetch is
  `useEffect` + `useState`, often with silent catches. Stores are hand-rolled, not Zustand.
  Responses are type-cast, not Zod-validated. Three components each open their own WebSocket.
- **Two oversized pages:** `PatientDetailPage.tsx` (2,861 lines) and `AdminPage.tsx` (1,997).
- **Information architecture leads with averages, not work.** There is no single list of who needs
  attention across alerts, messages, agendas and off-track patients. Patient tabs are not in the URL.
- **Defects found during the audit** (all scheduled in Phase 0):
  - Global alert *Escalate* sends `{note}`; the API requires `escalate_to_clinician_id`. It fails silently.
  - The chart's *Escalate Alert* button only sets status to crisis, with no confirmation.
  - Pending invites never render (response unwrapped twice).
  - *Generate Report* passes `?patientId=` that ReportsPage ignores.
  - "90-day" mood views read a 30-day database view.
  - Password and MFA logins sign the JWT as `clinician`, so admins get 403 on `/admin/*`.
  - Critical-alert badge can overcount.
  - Empty states such as "All patients are stable" can also be shown after a failed fetch.
- **Trust problems in Admin:** mock FHIR connections that name real health systems; hardcoded
  security claims (FIDO2, 14-character passwords, 15-minute idle logout) that the product does not
  implement; buttons that do nothing.
- **Backend exists but UI does not use it:** safety plans, starting and closing message threads,
  adding and editing medications, care-team changes, risk history, MFA enrolment, user management,
  FHIR export.
- **No backend at all for:** tasks, appointments routes, note edit/sign, alert-routing rule
  management, CoCM time log, clinician notification preferences, clinician access to full daily
  entries, FHIR endpoint management.

### 2.2 Medgnosis Aetheris, what ports and what does not

| Ports nearly verbatim | Needs adapting | Stays in Medgnosis |
|---|---|---|
| Token files (RGB-channel tokens, light and dark), palette engine, theme store, Tailwind bridge, `cn()`, 21 `ui/*` primitives, `aetheris.css`, `SuitePageHeader`, `DataBoundary`, `QueryError`, `SeverityBadge`, `Pagination`, `ConfirmModal`, `LiveRegion`, test setup stubs | `AppShell`, `ClinicalNavRail`, `CommandPalette`, keyboard shortcuts, `AlertSlideOver`, cockpit store (mixes layout with clinical state) | Organ lab workbench, somatic calculators, HCC/RAF, eCQM bundles, SuperNote, Abby, admin content |

Known Aetheris defects to fix while porting, not copy: undefined `--neo-border`, `--neo-border-strong`
and `--chart-label`; undefined `text-soft` class; stale `--color-*` hex values; glow shadows that
hard-code the old teal; `bg-primary/10`-style opacity modifiers not working; palettes that do not
recolour `--sig-info` surfaces; ⌘K bound in two places; `text-data-*` sized for a 17px root.

### 2.3 What clinicians need (research summary)

Ranked capabilities, with the phase that delivers each:

| # | Capability | Phase |
|---|---|---|
| 1 | Role-specific "needs action today" worklist | 3 |
| 2 | Tiered alert lifecycle: acknowledge, documented action, escalation timers, on-call routing | 3 |
| 3 | C-SSRS-driven risk pathway with documented risk level and mitigation plan | 3 |
| 4 | Score trends with severity bands, baseline, response/remission flags, treatment milestones | 3 |
| 5 | Not-on-track detection with a treat-to-target prompt | 3 |
| 6 | CoCM registry and systematic caseload review | 4 |
| 7 | Structured safety plan with follow-up tasks | 3 |
| 8 | One-screen pre-visit summary | 3 |
| 9 | Billing ledger for CoCM, BHI and RTM | 8 |
| 10 | Disengagement and overdue-measure detection with outreach tasks | 4 |
| 11 | Medication timeline, adherence, side-effect and lab-due tracking | 3 |
| 12 | SMART on FHIR launch and score write-back | 7 |
| 13 | Programme and quality reporting, equity-stratified | 5 |
| 14 | Consent- and visibility-aware display (Part 2, patient-visible flags, audit) | 7 |
| 15 | Explainable risk scoring | 6 |

What the evidence says to avoid, adopted here as design rules:

- One undifferentiated alert stream. Alerts are tiered, owned and closed with a documented action.
- Treating PHQ-9 item 9 like C-SSRS intent or plan. "Act now" is reserved for the latter.
- Raw passive-sensor streams on the default view. Passive data is summarised and collapsed.
- Opaque risk scores. Every score shows its inputs, limits and intended use.
- Dashboards that only display data. A 2024 RCT found no outcome change from dashboards alone;
  every trend view carries a next action (treat-to-target, task, outreach).
- Hard-coded billing rules (L7).

Evidence caveats to carry into build: CoCM and RTM minute thresholds, the 98986 descriptor, lithium
and metabolic monitoring intervals, and which HEDIS measures are equity-stratified were **not
verified from primary sources**. Each is a checklist item in the phase that depends on it.

---

## 3. Target design

### 3.1 Principles

1. **Work first, averages second.** The home view is a ranked queue, not a KPI wall.
2. **Two tiers, one frame.** Panel (many patients) and Patient (one patient) share shell, theme and
   staged work; switching never loses context.
3. **Signals are semantic.** Five signal colours carry meaning only: info, optimal, caution,
   critical, derived. Normal data stays neutral. Accent colour (COPE blue) is for brand and focus,
   never for clinical status.
4. **Errors never look like "all clear".** Every data region goes through one boundary:
   loading, error, empty, data.
5. **No interruptive modals for routine data.** Only safety-critical confirmations and the forced
   password change block the screen.
6. **Risk is a prompt, not a verdict.** Scores are shown with inputs and limits; deterministic rules,
   not an LLM, decide safety flags.
7. **Messaging is not a crisis channel**, and the UI says so wherever a patient message is read.

### 3.2 Information architecture

```
/panel                    role-aware home: worklist + panel signals
/panel/alerts             alert triage (tiered, SLA-aware)
/panel/safety             suicide care pathway registry
/panel/roster             all patients (server-paged)
/panel/messages           inbox
/panel/registry           CoCM registry                    (care-manager roles)
/panel/caseload-review    systematic caseload review       (care manager + psychiatric consultant)
/patients/:id/summary     pre-visit summary (default)
/patients/:id/measures    instruments, trends, treat-to-target
/patients/:id/risk        C-SSRS, safety plan, risk history
/patients/:id/medications
/patients/:id/journal
/patients/:id/notes
/patients/:id/messages
/patients/:id/care-team
/patients/:id/billing     time and day ledger for this patient
/analytics/trends | quality | cohorts | reports
/billing                  monthly eligibility cockpit
/settings/*               profile, security (MFA), appearance, notifications
/admin/*                  users, roles, audit, integrations, alert routing, billing rules
```

Legacy routes (`/dashboard`, `/patients`, `/alerts`, `/messages`, `/trends`, `/reports`, `/cohort`,
`/admin`) redirect to their new homes for the life of the programme.

**Left rail** (184px, 52px collapsed), acuity-ordered, with live counts:

| Band | Panel tier | Patient tier |
|---|---|---|
| I — Safety and action | Today, Alerts, Safety pathway | Summary, Risk |
| II — Detection and measurement | Not on track, Overdue measures, Disengaged, Messages | Measures, Medications, Journal |
| III — Coordination and context | Registry, Caseload review, Roster, Billing | Notes, Messages, Care team, Billing |

**Role defaults** (roles are the existing `clinicians.role` values):

| Role | Home emphasis | Extra rail items |
|---|---|---|
| psychiatrist, psychologist | Own panel worklist, today's schedule | Caseload review (as consultant) |
| gp | PCP summary of shared patients, consult recommendations | — |
| care_coordinator, nurse | Registry, outreach tasks, time ledger | Registry, Billing |
| researcher | Analytics | Cohorts only; no patient-identifiable worklist |
| admin | Programme metrics | Admin |

**Top bar** (44px): brand, Panel/Patient switcher, schedule cadence toggle (All / Today / Async
deteriorators), search, connection dot, theme toggle, alert bell, user menu.

**Staging drawer** (`S`): three columns — actions and tasks queued this session; a human-readable
note draft; pre-commit safety check and patient takeaway. Never shows raw JSON.

**Keyboard:** `⌘K` and `/` search, `[` rail, `L` theme, `P` tier, `S` staging drawer, `G` then a
letter for navigation. Single-letter shortcuts are disabled while focus is in any input.

### 3.3 Design system

- Tailwind 3.4 + `tailwindcss-animate`; RGB-channel tokens in `styles/themes/tokens-{base,dark,light}.css`;
  shadcn semantic names bridged in `tailwind.config.ts`.
- Theme: `auto | dark | light` × palette. Stored as `cope_theme`, `cope_palette`.
- Palettes: `cope-blue` (default), plus arctic, sage, sapphire, plum from Medgnosis.
- Fonts: Inter (UI) and Fira Code (data), flat 16px root, `tabular-nums` on every number.
- Primitives in `components/ui/*`; app composites in `components/shared/*`; feature code in
  `features/<domain>/{api,components,hooks,routes}`.
- Readability CI check is rewritten for Tailwind: it bans arbitrary text sizes below 12px
  (`text-[11px]`, inline `fontSize`) and emoji in UI strings.

### 3.4 Front-end architecture

- **API client v2:** one module that attaches the token, handles 401 with a single refresh-and-retry,
  and parses every response with a Zod schema from `@cope/shared`. Entity types come from
  `@cope/shared` only.
- **Server state:** TanStack Query hooks per feature, with a query-key factory. No `useEffect` fetching.
- **Client state:** Zustand for auth (existing store wrapped, behaviour unchanged), theme, shell and
  staging drawer.
- **Realtime:** one socket provider for the app; it handles `alert.created`, `message.created` and
  `patient.status_changed` and invalidates the matching queries.
- **Session logic leaves the shell:** token refresh, socket and shortcuts move from `AppShell.tsx`
  into hooks; `AppShell` keeps layout and the `mustChangePassword` gate.
- **Routing:** route-level code splitting. Auth CSS is imported by the components that use it so the
  forced-password modal can never render unstyled.
- **File size:** no file over 800 lines; pages are composed from feature sections of 200–400 lines.

---

## 4. Programme structure

```
Phase 0  Safety net ───────────── M0  Known defects closed, guard rails in place
Phase 1  Design system + platform  M1  New shell live in prod, old pages inside it
Phase 2  Page migration ────────── M2  Feature parity on the new system; legacy CSS deleted
Phase 3  Core clinical workflows ─ M3  Clinical core ready for clinician usability testing
Phase 4  Collaborative care ────── M4  Care-manager and consultant workflows complete
Phase 5  Quality reports ──────┐
Phase 6  AI + explainable risk ├── M5–M8  independent of each other; priority order as listed
Phase 7  SMART on FHIR ────────┤
Phase 8  Billing ledger ───────┘
Phase 9  Hardening and release ─── M9  Pilot-ready release
```

Phases 0–4 are sequential. Phases 5–8 depend only on Phase 3 (and 4 for billing). They are
started in the owner's priority order (quality, AI, SMART, billing) and may overlap across lanes. Phase 9 items that are continuous (accessibility, tests) start in Phase 1.

**Lane ownership** (default; the lead may reassign per wave):

| Lane | Agent | Owns |
|---|---|---|
| A | Claude Code | Architecture, shell, protected auth area, safety-critical clinical logic, integration and review of every wave |
| B | Antigravity | Page and component implementation in `apps/web/src/features/*` and `components/*` |
| C | Codex | API routes, `@cope/shared` schemas, migrations, API tests; independent audits at each milestone |

---

## 5. Phases, waves and checklists

### Phase 0 — Safety net (Milestone M0)

Goal: close what the audit found and put guard rails in place before any large change.

**Wave 0.1 — Security and correctness** (Lane A, C)

- [x] `P0-W1-01` Merge the authorization hotfix (`canAccessPatient` on medications and care-team changes) after owner review.
- [ ] `P0-W1-02` Audit every clinician route for the same pattern (org + care-team or admin). List findings; fix each with a test. *(Lane C audit, Lane A fixes)*
- [x] `P0-W1-03` Fix JWT role for admin on password and MFA login so `/admin/*` and `/research/*` work without OIDC. Additive change inside the protected auth files; all endpoints preserved. Refresh re-reads the role, so open sessions correct themselves. *(Audit `A-01`, `A-02`; clears `B-01`, `J-01` once confirmed live.)*
- [x] `P0-W1-04` Fix alert Escalate: clinician picker, correct payload, visible error.
- [x] `P0-W1-05` Replace the chart "Escalate Alert" button's silent status change with a confirmed, audited action. *(Audit `F-03`.)*
- [x] `P0-W1-06` Fix pending invites not rendering.
- [x] `P0-W1-07` Make Reports read `patientId` from the URL.
- [x] `P0-W1-08` Add a 90-day mood view (additive migration) or relabel the 30-day views truthfully. *(Audit `F-04`.)*
- [x] `P0-W1-09` Fix the critical-alert badge overcount.

**Wave 0.2 — Truthfulness** (Lane B)

- [x] `P0-W2-01` Remove mock FHIR connections that name real health systems; show an honest "not configured" state.
- [x] `P0-W2-02` Remove hardcoded security claims in Admin; show values read from configuration only.
- [x] `P0-W2-03` Hide or wire every dead button (LDAP import, Add User, Edit User).
- [ ] `P0-W2-04` Replace "MindLog" branding on Register; put demo-credential buttons on Login behind an environment flag.
- [ ] `P0-W2-05` Make every "all clear" empty state distinguishable from a failed fetch. (Done for Alerts, Dashboard and Patients; other pages remain.)

**Wave 0.3 — Guard rails** (Lane A)

- [ ] `P0-W3-01` Feature-flag mechanism (server-provided, per organisation, default off) with a `useFlag()` hook.
- [ ] `P0-W3-02` Playwright E2E job in CI against a seeded database; patient-detail tests may no longer skip silently.
- [ ] `P0-W3-03` Baseline screenshots of every current page, kept as the "before" record.
- [ ] `P0-W3-04` Working agreement recorded in the repo: worktrees under `work_folder/`, no `npm ci` in worktrees, merges to `main` batched per wave because each commit restarts prod, migrations additive only and applied with owner confirmation.
- [ ] `P0-W3-05` Reconcile the C-SSRS and PHQ-9 threshold mismatch between mobile copy and the database trigger; record the clinical decision.

**Wave 0.4 — Reference cases and parked work** (Lane A)

- [x] `P0-W4-01` Ten synthetic clinical cases: case book in `docs/clinical/demo-cases/`, typed definitions and an idempotent, additive seeder in `packages/db`.
- [x] `P0-W4-02` Load the cases into the demo database (owner confirmation required for the write).
- [ ] `P0-W4-03` Review Codex's parked work (`codex/clinician-obsidian-shell-wip`, Concord task `cope-clinician-medgnosis-1228`). Salvage the pieces that satisfy Phase 0 items (alert recipient picker, server-backed alert counts); the legacy-CSS "Obsidian" restyle and the `AppShell.tsx` edits are superseded by Phase 1.
- [ ] `P0-W4-04` Enforce D12: researcher role blocked from patient-identifiable routes server-side, with negative tests; rail and home adjusted.

**Wave 0.5 — Functional audit blockers** (Lane A lead; B and C as assigned)

Added 2026-12-28 from `2026-12-28-clinician-web-functional-audit.md`. Six of the fifteen blockers map to items above (`A-01`, `A-02`, `B-01`, `J-01` to `P0-W1-03`; `F-03` to `P0-W1-05`; `F-04` to `P0-W1-08`). The other nine are below. Items marked "Likely" in the audit are reproduced before they are fixed.

- [x] `P0-W5-01` Trends: fix the `population-breakdown` query (`entry_date`, not `log_date`), with a route test on the SQL it sends. The same handler let an admin read every organisation; all four queries are now scoped to the caller's organisation. *(Audit `H-01`. A test that runs route SQL against a real schema waits for the seeded-database CI job, `P0-W3-02`.)*
- [x] `P0-W5-02` Chart: merge the partial status and risk response into the open patient, show a notice when the save fails, and put an error boundary around every page so one failure cannot blank the app. *(Audit `F-01`.)*
- [x] `P0-W5-03` Chart: offer Resolve on acknowledged alerts. *(Audit `F-02`.)*
- [x] `P0-W5-04` Alerts: give an escalated alert a recipient view, a notification and follow-on actions; check the recipient is in the organisation and on the care team. *(Audit `E-01`.)*
- [x] `P0-W5-05` Cohort Builder: reproduce the results-panel crash once access works, coerce numeric fields at the API boundary, add an error boundary. *(Audit `J-02`.)*
- [x] `P0-W5-06` Reports: rewrite the Individual Patient report queries against the real schema, with a test that generates one report end to end. *(Audit `I-02`.)*
- [x] `P0-W5-07` Reports: hide Population Summary and Handover until each has a generator; build them in Phase 5. *(Audit `I-01`.)*
- [x] `P0-W5-08` Admin: add staff. Align the role list in the API with the database constraint, then add the create or invite screen. *(Audit `B-02`.)*
- [x] `P0-W5-09` Crisis status. *(Audit `L-01`.)*
  - [x] A clinician can end Crisis from the chart: the panel shows the last suicidal-ideation check-in and the unresolved critical alerts, requires a written reason, is refused while a critical alert is unacknowledged, and is recorded in the audit log. `GET /patients/:id/crisis-basis`, `POST /patients/:id/end-crisis`.
  - [x] Owner's decision, 2026-12-28: only a clinician clears Crisis. COPE lists patients in Crisis with no ideation reported in 30 days and no unacknowledged critical alert for review (`GET /patients/crisis-review`, notice on the Patients page).
  - [x] Stuck demo patients corrected 2026-12-28 with the owner's confirmation: 145 returned to Active under the same 30-day rule, one audit-log entry each. REF-0004 (ideation reported 21 Dec) and MRN-0001 (2 unacknowledged critical alerts) remain in Crisis.

**M0 exit:** all Wave 0.1 and Wave 0.5 items merged and deployed; CI runs unit and E2E; no UI claim that the product does not implement.

---

### Phase 1 — Design system and platform (Milestone M1)

Goal: the Aetheris foundation is in the repo and the new shell is live, with existing pages running inside it.

**Wave 1.1 — Tokens and tooling** (Lane A)

- [x] `P1-W1-01` Add Tailwind 3.4, PostCSS, `tailwindcss-animate`, CVA, `clsx`, `tailwind-merge`, Radix packages, cmdk, sonner, Zustand. Confirm lucide 1.x icon names.
- [x] `P1-W1-02` Port `tokens-base/dark/light.css` and define the missing tokens (`--neo-border`, `--neo-border-strong`, `--chart-label`, `text-soft`).
- [x] `P1-W1-03` Port the palette engine; add `cope-blue` in dark and light, derived from the iOS `DesignTokens.swift` blue; accent surfaces follow the palette, while the five signal colours never change with it.
- [x] `P1-W1-04` Port `tailwind.config.ts` bridge; make `primary` a channel token so opacity modifiers work.
- [x] `P1-W1-05` Theme store on Zustand (`auto/dark/light` × palette), applied before first paint; migrate legacy palette ids.
- [ ] `P1-W1-06` Fonts: Fraunces (headings) and Figtree (body), self-hosted, per D4 as amended; remove the legacy font sets. (New fonts landed 2026-12-28; legacy font declarations in unmigrated CSS still to remove.)
- [x] `P1-W1-07` Legacy CSS and Tailwind coexist: legacy variables aliased to new tokens so unmigrated pages recolour instead of breaking.
- [ ] `P1-W1-08` Rewrite `check-readability.sh` and the ESLint rule for the 12px floor.
- [x] `P1-W1-09` Contrast check script: every text/surface token pair meets WCAG AA in both themes.

**Wave 1.2 — Primitives and shared components** (Lane B)

- [ ] `P1-W2-01` Port the 21 `ui/*` primitives with their smoke tests; add the jsdom stubs.
- [ ] `P1-W2-02` Port `aetheris.css` classes (`neo-surface`, `neo-well`, `sig-chip`, `beacon`, `queue-row`, staging dock) with the stale colour values corrected.
- [ ] `P1-W2-03` Shared composites: `PageHeader`, `DataBoundary`, `QueryError`, `SeverityBadge`, `Pagination`, `ConfirmModal`, `LiveRegion`, `PatientAvatar`, `EmptyState`.
- [ ] `P1-W2-04` Clinical primitives new to COPE: `ScoreTrend` (bands, baseline, milestones), `Sparkline`, `SignalChip`, `RiskTierBadge`, `InstrumentScore`, `MoodGlyph` restyled.
- [ ] `P1-W2-05` Component gallery route (dev and flag only) showing every primitive in both themes.

**Wave 1.3 — Data layer** (Lane C for schemas, Lane A for client)

- [ ] `P1-W3-01` Response schemas in `@cope/shared` for every endpoint the web app calls.
- [ ] `P1-W3-02` API client v2: auth header, single-flight refresh on 401, Zod parsing, typed errors.
- [ ] `P1-W3-03` Query-key factory and first feature hooks (patients, alerts, messages).
- [ ] `P1-W3-04` Single socket provider handling all three event types with query invalidation.
- [ ] `P1-W3-05` Auth store wrapped for Zustand consumers with behaviour and storage keys unchanged; existing auth tests still pass untouched.

**Wave 1.4 — Shell and auth screens** (Lane A)

- [ ] `P1-W4-01` Extract token refresh, socket and shortcuts from `AppShell.tsx` into hooks; `mustChangePassword` gate preserved and covered by a test.
- [ ] `P1-W4-02` New shell: 44px top bar, banded rail with live counts, 1920px canvas, tier switcher.
- [ ] `P1-W4-03` Command palette (patients, navigation, actions); `⌘K` bound once.
- [ ] `P1-W4-04` Keyboard model with input-focus guard and a shortcut help sheet.
- [ ] `P1-W4-05` Alert slide-over fed by the socket provider.
- [ ] `P1-W4-06` Restyle Login, Register, MFA, OIDC callback and ChangePasswordModal on tokens. Preserve: Create Account link, non-dismissable modal, `data-testid`s, `form#login-form`, field names and autocomplete, full-page redirect after login.
- [ ] `P1-W4-07` Route-level code splitting; legacy route redirects.
- [ ] `P1-W4-08` Responsive shell down to tablet width (rail collapses, drawer navigation).

**M1 exit:** new shell and auth screens in production in light and dark; every legacy page renders
inside it without visual breakage; auth E2E suite green; contrast script green.

---

### Phase 2 — Page migration to parity (Milestone M2)

Goal: every existing capability rebuilt on the new system. No new features except where the API
already supports something the old UI hid.

**Wave 2.1 — Panel tier** (Lane B; Lane C for pagination API)

- [ ] `P2-W1-01` `/panel` home: KPI pills that drill through to filtered lists; caseload signals; top alerts; today's check-ins.
- [ ] `P2-W1-02` Roster: server-side pagination, sort and search (API change), filters in the URL, dense table, skeleton rows.
- [ ] `P2-W1-03` Alerts: filter chips with true totals, acknowledge / resolve / escalate, row expansion.
- [ ] `P2-W1-04` Invite patient flow; pending invites list.

**Wave 2.2 — Patient cockpit** (Lane A structure, Lane B sections)

- [ ] `P2-W2-01` Cockpit frame: identity header that collapses to 44px, previous/next patient, URL-routed sections.
- [ ] `P2-W2-02` Summary (overview, pre-visit agenda card, visit takeaway).
- [ ] `P2-W2-03` Measures (mood trends, assessment chart, request assessment).
- [ ] `P2-W2-04` Journal (shared entries).
- [ ] `P2-W2-05` Notes (list, create; quick note).
- [ ] `P2-W2-06` Medications: view, **add, edit**, discontinue, adherence.
- [ ] `P2-W2-07` Care team: view, **add, remove**.
- [ ] `P2-W2-08` Patient alerts and risk history.
- [ ] `P2-W2-09` AI insights and chat, unchanged behaviour, behind the existing gate.
- [ ] `P2-W2-10` Delete `PatientDetailPage.tsx`.

**Wave 2.3 — Communication and analytics** (Lane B)

- [ ] `P2-W3-01` Messages: inbox and thread, templates, acknowledgement, **start thread**, **close thread**, link from the patient cockpit; standing "not a crisis channel" notice.
- [ ] `P2-W3-02` Trends.
- [ ] `P2-W3-03` Reports: honours patient context; polling replaced by query refetch.
- [ ] `P2-W3-04` Cohorts: builder, saved cohorts, snapshot, export.

**Wave 2.4 — Admin and settings** (Lane B; Lane C for missing endpoints)

- [ ] `P2-W4-01` Split `AdminPage.tsx` into routed sections.
- [ ] `P2-W4-02` Users: list, **create, edit** (API exists).
- [ ] `P2-W4-03` Audit log with export.
- [ ] `P2-W4-04` Settings: profile, appearance (theme and palette, available to every user), **MFA enrolment**, notification preferences.
- [ ] `P2-W4-05` Delete legacy CSS (`styles/components/*`, `theme-legacy-backup.css`, compat aliases, `login.css`) and `apps/web/design/` mockups superseded by this plan.

**M2 exit:** parity checklist signed against the Phase 0 screenshots; no legacy CSS or inline-style
blocks remain; no file over 800 lines; unit and E2E suites cover every migrated page.

---

### Phase 3 — Core clinical workflows (Milestone M3)

Goal: the capabilities ranked 1–5, 7, 8 and 11 in section 2.3.

**Wave 3.1 — Worklist and tasks**

- [ ] `P3-W1-01` *(C)* `tasks` table and routes: type, patient, owner, due, status, source (alert, measure, message, manual), audit.
- [ ] `P3-W1-02` *(C)* Worklist endpoint: one ranked feed per clinician merging open alerts, unread messages, unreviewed agendas, due tasks, overdue measures and not-on-track patients, with the reason for each row.
- [ ] `P3-W1-03` *(B)* Worklist UI on `/panel`: ranked queue, reason chips, inline actions, snooze with a required reason and expiry.
- [ ] `P3-W1-04` *(C)* Appointments routes on the existing table; *(B)* "Today's schedule" cadence toggle.
- [ ] `P3-W1-05` *(A)* Ranking rules documented and unit-tested; shown to the clinician on hover and focus ("why is this here").

**Wave 3.2 — Alert lifecycle**

- [ ] `P3-W2-01` *(A)* Alert tiers defined: *act now* (C-SSRS intent, plan or behaviour), *review within SLA*, *informational*. Clinical sign-off recorded.
- [ ] `P3-W2-02` *(C)* Alert ownership, documented action on resolve, SLA timers, automatic escalation on breach.
- [ ] `P3-W2-03` *(C)* Alert-routing rule management and on-call roster routes; *(B)* admin screens.
- [ ] `P3-W2-04` *(B)* Triage UI: tiered lanes, age and SLA countdown, bulk acknowledge for informational only.
- [ ] `P3-W2-05` *(A)* Alert-fatigue controls: per-role routing, per-patient threshold override with reason and review date.
- [ ] `P3-W2-06` *(C)* Alert metrics: time to acknowledge, time to documented action, override rate.

**Wave 3.3 — Suicide and crisis pathway**

- [ ] `P3-W3-01` *(A)* C-SSRS result to pathway mapping; overall risk level and mitigation plan are required fields.
- [ ] `P3-W3-02` *(B)* Safety plan editor on the Stanley-Brown structure, using the existing safety API; version history; patient signature status.
- [ ] `P3-W3-03` *(C, B)* Suicide care pathway registry at `/panel/safety`: who is on the pathway, last contact, next follow-up, means-safety documented.
- [ ] `P3-W3-04` *(C, B)* Follow-up and caring-contact scheduler that creates tasks.
- [ ] `P3-W3-05` *(A)* Crisis resources and "not monitored in real time" wording reviewed; legal and clinical policy input recorded. **Open item: no authoritative source found.**

**Wave 3.4 — Measurement-based care**

- [ ] `P3-W4-01` *(C)* Treatment episodes with index score and date per instrument.
- [ ] `P3-W4-02` *(A)* Response and remission rules (PHQ-9: 50% drop, score below 5; GAD-7: 5-point improvement) as tested shared fixtures.
- [ ] `P3-W4-03` *(B)* `ScoreTrend` in the cockpit: severity bands, baseline, response/remission markers, medication and therapy milestones on the timeline.
- [ ] `P3-W4-04` *(C)* Not-on-track detection; *(B)* treat-to-target prompt offering concrete next steps that become tasks.
- [ ] `P3-W4-05` *(C)* Measurement cadence engine (configurable per programme) feeding overdue-measure worklist rows.
- [ ] `P3-W4-06` *(A)* "Reviewed" stamp on scores, giving evidence that results were seen and acted on.
- [ ] `P3-W4-07` *(C)* Clinician read access to full daily entries and passive health data; *(B)* shown collapsed and summarised by default.

**Wave 3.5 — Visit prep and notes**

- [ ] `P3-W5-01` *(B)* One-screen pre-visit summary: interval score change, medication changes, adherence, patient-flagged concerns, open alerts and tasks.
- [ ] `P3-W5-02` *(C)* Note edit, sign, addendum and delete-draft routes with audit; *(B)* structured note editor.
- [ ] `P3-W5-03` *(B)* Staging drawer: queued actions, note draft, safety check and patient takeaway.
- [ ] `P3-W5-04` *(A)* "Visible to patient" versus private labelling on notes and takeaways.

**Wave 3.6 — Medication levers**

- [ ] `P3-W6-01` *(B)* Medication timeline with dose changes overlaid on score trends.
- [ ] `P3-W6-02` *(C, B)* Structured side-effect check-ins.
- [ ] `P3-W6-03` *(C, B)* Lab-due reminders (lithium, clozapine ANC, antipsychotic metabolic screening). **Intervals taken from APA guideline and labels and signed off clinically before build.**

**M3 exit:** owner's clinical sign-off on alert tiers, thresholds and response/remission rules;
internal heuristic review of every Phase 3 workflow, walked through with the ten demo cases
(`docs/clinical/demo-cases/`), one pass per role; no critical or serious findings open.

---

### Phase 4 — Collaborative care and role-awareness (Milestone M4)

- [ ] `P4-W1-01` *(A)* Role capability matrix (what each role sees and may do), enforced server-side and mirrored in the rail.
- [ ] `P4-W1-02` *(B)* Role-aware home compositions per section 3.2.
- [ ] `P4-W2-01` *(C)* Programme enrolment: treatment status (active, relapse prevention, deactivated), enrolment and consent dates.
- [ ] `P4-W2-02` *(B)* Registry at `/panel/registry` with the AIMS columns: status, safety flag, review flag, baseline and latest scores with dates, last contact, last psychiatric consultation, weeks in treatment.
- [ ] `P4-W2-03` *(C)* Contact reminders (2-weekly while PHQ-9 is 10 or above, 4-weekly in relapse prevention, referral follow-up at 4 weeks) as tasks.
- [ ] `P4-W3-01` *(B)* Systematic caseload review mode: whole-caseload pass prioritising patients not improving; manual "discuss" flag.
- [ ] `P4-W3-02` *(C, B)* Psychiatric consultation records and recommendations, with "reached the PCP" tracking.
- [ ] `P4-W3-03` *(C)* Key metric: patients not improving and not reviewed in the past two months.
- [ ] `P4-W4-01` *(C)* Disengagement detection (missed check-ins, overdue instruments, no contact).
- [ ] `P4-W4-02` *(B)* Outreach worklist and outreach logging.
- [ ] `P4-W4-03` *(B)* Handoffs between roles: assign, accept, covering clinician.

**M4 exit:** a care manager can run a weekly caseload review end to end, and a consulting
psychiatrist can record recommendations that reach the PCP view.

---

### Phase 5 — Quality and outcomes reporting (Milestone M5)

- [ ] `P5-W1-01` *(C)* Programme metrics: reach, engagement, measure completion, response and remission rates, consultation rate for non-improvers.
- [ ] `P5-W1-02` *(C)* HEDIS-aligned depression measures (DRR-E, DMS-E, DSF-E) computed from episodes; PHQ-9 coded to LOINC 44261-6.
- [ ] `P5-W1-03` *(B)* `/analytics/quality`: measure cards with numerator, denominator, trend and drill-through to the patient list.
- [ ] `P5-W2-01` *(C, B)* Stratification by clinician, clinic, payer and by race, ethnicity, language and sex where recorded.
- [ ] `P5-W2-02` *(A)* Small-cell suppression and researcher-role de-identification rules.
- [ ] `P5-W2-03` *(B)* Scheduled and on-demand exports.

**M5 exit:** measure logic reconciled against a hand-calculated sample.

---

### Phase 6 — AI documentation and explainable risk (Milestone M6)

Everything here stays behind `AI_INSIGHTS_ENABLED` and `ANTHROPIC_BAA_SIGNED`.

- [ ] `P6-W1-01` *(A)* Risk explanation panel: inputs with values and dates, direction of each contribution, known limits, intended use, model and rule version.
- [ ] `P6-W1-02` *(B)* Evidence highlighting: focusing a risk factor highlights the contributing data across the cockpit.
- [ ] `P6-W1-03` *(A)* Guard rail: deterministic rules own safety flags; an LLM can never clear or downgrade one. Tested.
- [ ] `P6-W2-01` *(C, B)* AI-drafted visit note in the staging drawer, with every statement linked to its source data; never auto-signed.
- [ ] `P6-W2-02` *(B)* Edit, accept and reject tracking on drafts.
- [ ] `P6-W3-01` *(C)* Monitoring: usage, acceptance rate, clinician feedback, drift report.
- [ ] `P6-W3-02` *(A)* Regulatory note on clinical decision support positioning, reviewed with counsel.

**M6 exit:** validation report on the risk score against retrospective data; clinical safety review.

---

### Phase 7 — SMART on FHIR and compliance surfaces (Milestone M7)

- [ ] `P7-W1-01` *(C)* SMART App Launch (EHR launch and standalone) against the Epic sandbox, reusing the Medgnosis registration approach.
- [ ] `P7-W1-02` *(A)* Launch lands in the patient cockpit with the EHR's patient context; embedded layout without the Panel tier.
- [ ] `P7-W1-03` *(C)* Account linking between EHR user and COPE clinician.
- [ ] `P7-W2-01` *(C)* Write-back of instrument results as `QuestionnaireResponse` and `Observation`; per-vendor capability check.
- [ ] `P7-W2-02` *(C, B)* Real FHIR endpoint management in Admin, replacing the removed mock.
- [ ] `P7-W3-01` *(C, B)* 42 CFR Part 2 consent status in the cockpit, SUD data segmentation, redisclosure notice on exports.
- [ ] `P7-W3-02` *(C, B)* Break-glass access with reason capture and audit; access log visible on the patient.
- [ ] `P7-W3-03` *(A)* Information-blocking review of what is and is not released to patients.

**M7 exit:** launch demonstrated from the Epic sandbox; write-back verified.

---

### Phase 8 — Billing ledger (Milestone M8)

- [ ] `P8-W1-01` *(A)* **Verify every code, threshold and rule against CMS and AMA primary sources** for the service year; record the source for each.
- [ ] `P8-W1-02` *(C)* Billing rules as versioned data with effective dates; admin screen to view the active rule set.
- [ ] `P8-W1-03` *(C)* Time entries: who, patient, activity type, minutes, date, billable flag; psychotherapy time excluded.
- [ ] `P8-W1-04` *(B)* Time capture: timer in the cockpit and manual entry with an audit trail.
- [ ] `P8-W1-05` *(C, B)* Consent and initiating-visit capture per programme.
- [ ] `P8-W2-01` *(C)* CoCM and BHI monthly ledger per patient (99492, 99493, 99494, G2214, 99484) with threshold progress.
- [ ] `P8-W3-01` *(C)* RTM ledger: data-transmission day counter, management minutes, monthly interactive contact.
- [ ] `P8-W4-01` *(B)* `/billing` eligibility cockpit: who qualifies this month, who is close, what is missing.
- [ ] `P8-W4-02` *(C)* Overlap prevention between codes in the same month.
- [ ] `P8-W4-03` *(C)* Audit packet export per patient per month.

**M8 exit:** billing and compliance review of the rule set and one month of sample ledgers.

---

### Phase 9 — Hardening and release (Milestone M9)

- [ ] `P9-01` WCAG 2.2 AA audit (keyboard, screen reader, contrast, reduced motion) and fixes.
- [ ] `P9-02` Performance at a 500-patient caseload: roster and worklist under 1s server time, route chunks budgeted.
- [ ] `P9-03` 15-minute idle logout with warning.
- [ ] `P9-04` E2E coverage of every critical flow: login and forced password change, worklist to action, alert lifecycle, safety plan, measure review, note sign, billing month close.
- [ ] `P9-05` Security review of the whole clinician surface; dependency audit.
- [ ] `P9-06` Final clinical sign-off on thresholds, alert tiers and wording.
- [ ] `P9-07` User manual and admin guide rewritten; in-app shortcut and help sheet.
- [ ] `P9-08` Release notes and version tag.

---

## 6. Definition of Done (every item)

- Type-checks (`tsc --noEmit`) **and** builds (`vite build`); lint and readability checks pass.
- No `any`; named exports only; entity types from `@cope/shared`.
- Data regions use `DataBoundary`; a failed fetch is visibly an error.
- Works in light and dark, at tablet and desktop widths, by keyboard alone.
- Unit tests for logic, a component test for each new composite, an E2E test for each new flow.
- New API routes: Zod-validated input, org and care-team (or role) authorization with a negative test, audit log entry for every write.
- Migrations additive and reversible; applied only with owner confirmation.
- No protected auth behaviour changed beyond D5.
- Reviewed by the lead; clinical logic additionally signed off by the owner.

## 7. Working agreement for agents

1. Call `start_work` with the item IDs and exact files before editing; resolve overlaps first.
2. One worktree per slice under `work_folder/`; never run `npm ci` or link `node_modules` there.
3. Rebase on `origin/main` before handing back; report commits, files touched and any deletions.
4. Merges to `main` are done by the lead, batched per wave, because each commit triggers a
   production rebuild and API restart.
5. Lane B does not edit `apps/api` or `packages/*`; Lane C does not edit `apps/web`. Contract
   changes go through `@cope/shared` first, owned by Lane C and reviewed by Lane A.
6. Deploys, migrations on the production database, credential changes and data deletion always need
   the owner's direct confirmation.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Mixed old and new UI visible in the demo environment during Phases 1–2 | Legacy variables aliased to new tokens (P1-W1-07); migrate the most-demoed pages first (panel home, patient cockpit). |
| Restyling protected auth files breaks login | Behavioural tests frozen before the restyle; visual-only diff reviewed line by line; auth E2E is a merge gate. |
| Three agents editing one codebase | Lane boundaries by directory, Concord claims, lead-only merges. |
| Billing rules wrong or stale | Rules as dated data (L7); primary-source verification is the first item of Phase 8. |
| Clinical thresholds still provisional | Sign-off items at P0-W3-05, P3-W2-01, P3-W4-02 and P9-06 block their milestones. |
| Scope: nine phases is a large programme | Phases 5–8 are independent and individually droppable or reorderable without rework. |
| Alert redesign reduces sensitivity | Alert metrics (P3-W2-06) recorded before and after; tier changes need clinical sign-off. |

## 9. Open questions for the owner

None open. The five questions raised with the draft were answered on 2026-12-28 and are recorded as
D9–D13 in section 1.
