# COPE

**Explore the iPhone redesign** in the [research and implementation review](docs/strategy/COPE-RETURN.md). Open the [offline walkthrough](docs/strategy/assets/cope-return/index.html) locally to compare screens, browse the illustrations and listen to eight sleep sounds. On a Mac with Xcode, follow the [simulator instructions](docs/strategy/COPE-RETURN.md#try-the-native-app-with-fictional-records) to try the app with fictional records. [Clinical and release checks remain open](docs/strategy/COPE-RETURN.md#clinical-and-release-boundaries).

A mental wellness tracking platform for patients with depression, anxiety, and bipolar disorder. Patients track daily mood, sleep, exercise, medication adherence, triggers, and symptoms via a mobile app. Clinicians monitor patient cohorts, receive real-time alerts, and generate clinical reports through a web dashboard.

**Version:** 1.1a (July 2026) — versioning follows `docs/DEVLOG.md`; workspace `package.json` versions are not synchronized with it (e.g. `apps/api` reports 0.96.1)
**Target market:** United States (FDA/HIPAA posture — see [Compliance & Verification Status](#compliance--verification-status))

---

## Platform Surfaces

| Surface | Stack | Repository status |
|---|---|---|
| Backend API (`apps/api`) | Node.js 22, Fastify 5, TypeScript, BullMQ | 29 database migrations. The new care workflows need migration 029 and the updated API in staging. |
| Clinician web dashboard (`apps/web`) | React 19, Vite, TanStack Query v5, Recharts | Patient and cohort workflows, including the local updates for message acknowledgement, check-in requests and visit follow-up. |
| Patient mobile app (`apps/mobile`) | Expo SDK 52, React Native, WatermelonDB sync | Being superseded by the native apps below (strategy risk R8). |
| **Native iOS** (`apps/ios`) | Swift/SwiftUI, SPM packages (`DesignSystem`, `CopeCore`, `FeatureToday`) | **Fictional-data beta.** Includes public support and sleep, daily check-ins with offline retry, Insights, Care, journal, medications and assessments. See the [verification record](docs/strategy/COPE-RETURN.md#verification). |
| **Native Android** (`apps/android`) | Kotlin, Compose (planned) | **Skeleton only** — ~5 Kotlin files (activity, app class, API client, theme); full build is plan Phase 4 |

TypeScript monorepo using npm workspaces and Turbo. Strategy and sequencing: `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`.

## Clinical Scope

- **Daily check-ins across 21 clinical domains** — mood (1–10), sleep, exercise, medication adherence, triggers with severity, symptoms including the bipolar mania pole, substance use, coping strategies, and free-text notes
- **Seven validated instruments**: PHQ-9, GAD-7, ISI, C-SSRS, ASRM, WHODAS 2.0, QIDS-SR — all seven scored server-side in `packages/shared/src/scoring/` against a cross-platform conformance fixture corpus (`packages/shared/fixtures/scoring/`); C-SSRS escalation additionally runs via a DB trigger. C-SSRS and WHODAS severity bands are provisional pending clinical sign-off (see `docs/clinical/THRESHOLD-DOSSIER.md`)
- **Safety architecture**: DB-level safety-symptom trigger → CRITICAL alert in real time; Stanley-Brown safety plan (versioned, signable); crisis resources (988, Crisis Text Line 741741) surfaced in-app
- **Rules engine** (RULE-001…008): mood decline vs. baseline, missed check-ins, trigger escalation, safety symptoms, medication adherence, sleep disruption, exercise decline, AI-assisted journal sentiment — every threshold is **provisional pending clinical sign-off** (see below)
- **Interoperability**: FHIR R4 read endpoints, OMOP CDM export, C-CDA generation, SNOMED CT / RxNorm / LOINC / ICD-10 code catalogues (LOINC codes for assessment instruments are individually verified — see `docs/compliance/VERIFICATION-LOG.md`)
- **AI insights**: Anthropic Claude or local inference (Ollama/MedGemma), hard-gated behind `AI_INSIGHTS_ENABLED` + `ANTHROPIC_BAA_SIGNED`; rule-based heuristics otherwise
- **Evidence-based composite risk score** (0–100, four bands) — weights provisional pending clinical sign-off

## Architecture

```
┌─────────────────────────────┐   ┌──────────────────┐   ┌───────────────────┐
│  Patient apps               │   │ Clinician Web    │   │ Background Worker │
│  Expo · native iOS (WIP)    │   │ (React 19)       │   │ (BullMQ + Redis)  │
│  native Android (skeleton)  │   │                  │   │                   │
└──────────────┬──────────────┘   └────────┬─────────┘   └─────────┬─────────┘
               │                           │                       │
               └───────────────────────────┼───────────────────────┘
                                           │ HTTP / WebSocket
                              ┌────────────▼────────────┐
                              │     Fastify API         │
                              │     (Node 22 LTS)       │
                              └─────┬──────────┬────────┘
                                    │          │
                         ┌──────────▼──┐  ┌────▼─────┐
                         │ PostgreSQL  │  │  Redis   │
                         │ (RLS)       │  │          │
                         └─────────────┘  └──────────┘
```

### Monorepo structure

```
COPE/
├── apps/
│   ├── api/           # Fastify REST API + WebSocket + workers
│   ├── web/           # React + Vite clinician dashboard
│   ├── mobile/        # Expo patient app (being superseded)
│   ├── ios/           # Native Swift iPhone beta for fictional accounts
│   └── android/       # Native Kotlin app (skeleton)
├── packages/
│   ├── db/            # PostgreSQL migrations and postgres.js client
│   ├── mobile-contracts/ # Shared OpenAPI definitions and generated Swift and Kotlin clients
│   └── shared/        # Types, Zod schemas, constants, scoring modules
├── COPEApp-Prototype/ # Original design wireframes
└── docs/              # DEVLOG, strategy series, clinical/compliance/quality records
```

### Key patterns

- **Row-Level Security**: every request sets `app.current_user_id` / `app.current_user_role` before queries (`setRlsContext`)
- **Shared contracts**: `@cope/shared` is the single source of truth for types, Zod schemas, and constants across all surfaces
- **Auth**: first-party — bcrypt (12 rounds) against `password_hash`, TOTP MFA (otplib), opaque rotating refresh tokens with reuse detection; optional Authentik OIDC. The auth system is protected — additions only (`.claude/rules/auth-system.md`)
- **Real-time**: WebSocket at `/api/v1/ws` + Redis pub/sub for alert fan-out

## Quick Start

### Prerequisites

- Node.js 20+ (tested with 22 LTS)
- Docker Desktop
- Expo Go app (for mobile testing)

### Setup and run

```bash
git clone <repo> && cd COPE
npm install

npm run demo:infra       # Start Docker (PostgreSQL, Redis, MailHog)
npm run demo:setup       # Run migrations + seed demo data
npm run demo:api         # Start API at http://localhost:3000
npm run demo:web         # Start web at http://localhost:5173
cd apps/mobile && npx expo start   # Mobile dev server
```

### Development commands

```bash
# Root (via Turbo)
npm run dev              # Watch mode for all workspaces
npm run build            # Compile all workspaces
npm run test             # Run all test suites
npm run lint             # ESLint all source
npm run typecheck        # tsc strict mode check
npm run format           # Prettier all code

# Database
npm run db:migrate       # Apply pending migrations
npm run db:seed          # Seed production data
npm run db:seed-demo     # Seed demo data (7 clinicians, 146 patients, 60d history)

# API (apps/api)
npm run dev              # tsx --watch (auto-reload)
npm run dev:worker       # BullMQ job processor

# Web (apps/web)
npm run test:e2e         # Playwright E2E tests

# Native iPhone beta (from the workspace root, macOS with Xcode and XcodeGen)
bash scripts/preview-ios.sh    # Try the app in a temporary iPhone 17 with fictional history
npm run native:ios:generate  # Open apps/ios/COPE.xcodeproj and choose COPE Development
bash scripts/ios-beta-test.sh  # Simulator and local fictional data

# Earlier Expo client (apps/mobile)
npm run android          # Build + run on Android emulator
npm run ios              # Build + run on iOS simulator
```

### Demo credentials

| Role | Email | Password |
|---|---|---|
| Clinician | `dr.kim@copedemo.com` | `Demo@Clinic1!` |
| Patient (recovering) | `alice@copedemo.com` | `Demo@Patient1!` |
| Patient (volatile) | `bob@copedemo.com` | `Demo@Patient1!` |
| Patient (crisis) | `david@copedemo.com` | `Demo@Patient1!` |

Full demo guide: [docs/artifacts/DEMO.md](docs/artifacts/DEMO.md).

## Compliance & Verification Status

This section states what is **measured or documented** as of 2026-07-03 — not
what is aspired to.

**COPE is not a cleared or approved medical device.** It likely constitutes
Software as a Medical Device (SaMD), probably FDA Class II, because it
captures suicidal ideation and generates alerts influencing clinical
decisions. A formal SaMD classification memo (plan Phase 8) has **not** been
completed. No clinical pilot may launch before it, and before the items below.

- **Clinical thresholds are provisional.** Every alert-rule threshold,
  assessment cutoff, and risk-score weight is an engineering starting point
  that has **not** been reviewed by a licensed clinician. Sign-off is a hard
  pilot gate (DECISIONS.md OQ-004, risk R2, decision gate DG-2). The review
  instrument is `docs/clinical/THRESHOLD-DOSSIER.md`.
- **Test coverage is measured, not assumed.** Earlier documentation claimed
  "80%+ coverage"; measured reality at 2026-07-03 was 4 API test files, 1 web,
  1 mobile. That discrepancy is corrected in `docs/DEVLOG.md` (2026-07-03
  entry). Suites for the rules engine, auth, sync, de-identification, scoring
  conformance, messaging, and prompt security land in the July 2026 change
  set, alongside a measured-coverage CI gate that starts at an honest floor
  and ratchets upward.
- **Compliance scaffolding in place**: append-only audit log (tamper-evident
  hash chain lands as migration 023), row-level security on PHI tables,
  immutable consent records, AI hard-gated behind BAA/env flags, PHI-free push
  payloads (tested).
- **Not yet done**: HIPAA Security Risk Assessment (scoped in
  `docs/compliance/EXTERNAL-ENGAGEMENTS.md`; the Dec 2024 Security Rule NPRM
  it anticipates was still not finalized as of 2026-07-03), SOC 2 Type II
  (auditor engagement is a Phase 0 action), field-level encryption of journal
  bodies (plan Phase 1.1), clinical advisor sign-off.
- **Traceability**: requirements ↔ tests ↔ risks matrix at
  `docs/quality/TRACEABILITY.md`, updated every release.
- **Patient age**: 18+ only (v1.0). **HIPAA**: BAAs required with every
  PHI-touching vendor before production PHI flows through them.

### Crisis resources (US)

| Service | Contact |
|---------|---------|
| 988 Suicide & Crisis Lifeline | Call or text **988** |
| Crisis Text Line | Text **HOME** to **741741** |
| Veterans Crisis Line | Call **988**, Press 1 |

## Documentation

- [docs/DEVLOG.md](docs/DEVLOG.md) — comprehensive development log (v0.1a → v1.1a + reconciliations)
- [docs/strategy/](docs/strategy/) — strategy series (00–07), incl. the comprehensive development plan
- [docs/artifacts/DECISIONS.md](docs/artifacts/DECISIONS.md) — architectural decisions (OQ-001 through OQ-011)
- [docs/clinical/THRESHOLD-DOSSIER.md](docs/clinical/THRESHOLD-DOSSIER.md) — clinical threshold sign-off dossier (all values provisional)
- [docs/compliance/](docs/compliance/) — external engagements checklist, verification log
- [docs/quality/TRACEABILITY.md](docs/quality/TRACEABILITY.md) — requirements ↔ tests ↔ risks matrix
- [docs/artifacts/DEMO.md](docs/artifacts/DEMO.md) — demo environment guide
- [docs/USER_MANUAL_AND_ADMIN_GUIDE.md](docs/USER_MANUAL_AND_ADMIN_GUIDE.md) — end-user documentation

## License

Proprietary. All rights reserved.
