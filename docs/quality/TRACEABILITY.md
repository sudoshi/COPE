# COPE — Requirements ↔ Tests ↔ Risks Traceability Matrix

**Date established:** 2026-07-03
**Prepared under:** Phase 0.3 of `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`
**Standing:** seed of a future QMS quality record (FDA SaMD posture, plan
Phase 8: "requirements ↔ test ↔ risk traceability current at every release").

This matrix links each clinical-safety and compliance requirement to the risk
it mitigates (risk register: plan §8, R1–R9) and the verification artifact
that demonstrates it. **Status is measured, not aspirational**: at the start
of the 2026-07-03 change set the API had exactly 4 test files
(`audit.test.ts`, `error-handler.test.ts`, `medical-codes.test.ts`,
`pushPayloadPolicy.test.ts`). Artifacts marked *landing* are being added in
the current change set and must be re-verified as merged before this document
claims them as existing.

Status vocabulary: **Verified** (artifact exists and runs in CI) ·
**Landing** (in the current change set; flip to Verified on merge + green CI) ·
**Planned** (no artifact yet) · **External** (verified by document/sign-off,
not code).

---

## 1. Matrix

| Req ID | Requirement statement | Risk(s) | Verification artifact | Status |
|---|---|---|---|---|
| REQ-SAFE-001 | Alert rules RULE-001…RULE-008 fire at exactly the documented thresholds (baseline math, consecutive-day counting, trigger escalation, dedup suppression) | R1, R2 | `apps/api/src/workers/rules-engine.test.ts` (unit tests per rule branch) | Landing |
| REQ-SAFE-002 | A submitted daily entry containing a safety symptom produces a CRITICAL alert, a WebSocket `alert.created` broadcast, and a patient status change | R1, R2, R6 | Daily-entry → alert E2E test (Phase 0.2 item) | Landing |
| REQ-SAFE-003 | Assessment scoring and severity banding (PHQ-9, GAD-7, ISI, ASRM; WHODAS/QIDS-SR once implemented) are identical on every platform — divergence is a patient-safety defect | Patient safety (unregistered; propose R10) | `packages/shared/fixtures/scoring/` JSON conformance corpus, run by vitest (TS), XCTest (Swift), JUnit (Kotlin); red fixture = stop-ship (Track T1) | Landing (TS runner first; Swift/Kotlin runners follow platform work) |
| REQ-SAFE-004 | Every clinical threshold value is signed off by a licensed clinical advisor before pilot | R2 | `docs/clinical/THRESHOLD-DOSSIER.md` §6 disposition tables (DG-2) | External — dossier prepared 2026-07-03; sign-off not started |
| REQ-SEC-001 | Auth behaves per the protected contract: bcrypt login (clinician + patient), TOTP MFA enroll/activate/verify, refresh rotation with RFC 6819 reuse detection, forced password change | Security (auth); supports SOC 2 | Auth integration tests (additive — tests only, no auth-code changes per `.claude/rules/auth-system.md`) | Landing |
| REQ-SEC-002 | No PHI in push payloads, banners, or logs | Guardrail 7 (plan §3) | `apps/api/src/services/pushPayloadPolicy.test.ts` | Verified (pre-existing) |
| REQ-PRIV-001 | De-identified research/OMOP exports strip all 18 HIPAA Safe Harbor identifiers | R4 (HIPAA) | OMOP de-identification compliance tests | Landing — 2026-07-04: per-person deterministic date-shifting (±182d, Safe Harbor category 3) added to the OMOP export; the prior "Limited Data Set (day-precision dates)" caveat no longer applies |
| REQ-AUD-001 | The audit log is append-only and tamper-evident (UPDATE/DELETE rejected at the DB; hash chain verifiable) | R9 | Migration 023 (append-only + hash chain) + its tests | Landing |
| REQ-AUD-002 | PHI-relevant access and mutation events are written to the audit log | R9; SOC 2 logging | `apps/api/src/middleware/audit.test.ts` | Verified (pre-existing) |
| REQ-AI-001 | LLM surfaces resist prompt injection from patient free-text; crisis language routes to human escalation + 988/741741, never an AI dead-end | R5 | Prompt-security red-team corpus wired into CI | Landing |
| REQ-AI-002 | AI insight generation is disabled unless `AI_INSIGHTS_ENABLED=true` **and** BAA-gated (or local inference); falls back to rule-based heuristics | R5; HIPAA (OQ-007) | Gating asserted within rules-engine tests (RULE-008 path) | Landing |
| REQ-COMM-001 | Secure messaging is care-team-scoped with RLS; bodies encrypted; messaging is *not* a crisis channel — response-time expectation returned by the API on every thread; crisis language routes to safety resources | R3, R6 | Migration 022 (threads/messages/RLS/encryption) + messages route tests | Landing |
| REQ-SYNC-001 | The `/sync` protocol honors changeset shape, `last_pulled_at` semantics, server-wins conflict resolution, and `schema_version` negotiation — offline clients cannot silently lose clinical data | R8 (data integrity) | Sync protocol tests | Landing |
| REQ-DATA-001 | Medical code lookups (SNOMED/RxNorm/LOINC/ICD-10) resolve correctly | Interop correctness | `apps/api/src/services/medical-codes.test.ts` | Verified (pre-existing) |
| REQ-DATA-002 | Externally published terminology codes recorded in constants are verified against the authority (LOINC) with dated evidence | Interop/regulatory honesty | `docs/compliance/VERIFICATION-LOG.md` (2026-07-03 entry; found ISI code 89794-0 invalid) | External — verified 2026-07-03; code fix pending |
| REQ-OPS-001 | API errors never leak internals or PHI in responses | R9 | `apps/api/src/plugins/error-handler.test.ts` | Verified (pre-existing) |
| REQ-QUAL-001 | CI enforces a measured coverage floor that ratchets upward per merge window; docs state only measured coverage | R1 | Coverage gate in `.github/workflows/ci.yml` (Phase 0.2) | Landing |

---

## 2. Risk Register Cross-Reference (plan §8)

| Risk | Mitigating requirements above |
|---|---|
| R1 test-coverage discrepancy | REQ-SAFE-001, REQ-SAFE-002, REQ-QUAL-001 |
| R2 unvalidated thresholds/risk score | REQ-SAFE-001, REQ-SAFE-002, REQ-SAFE-004 |
| R3 no clinician↔patient messaging | REQ-COMM-001 |
| R4 PHI at rest | REQ-PRIV-001 (export path); field-level encryption reqs to be added when Phase 1.1 lands |
| R5 prompt-injection surface | REQ-AI-001, REQ-AI-002 |
| R6 no automated SI escalation beyond alert | REQ-SAFE-002 (partial), REQ-COMM-001 (partial); full discharge in Phase 5.2 |
| R8 Expo app not release-ready | REQ-SYNC-001 (protocol integrity while native replacement proceeds) |
| R9 operational hardening gaps | REQ-AUD-001, REQ-AUD-002, REQ-OPS-001 |

R7 (web desktop-only) has no safety-critical requirement and is tracked in
Phase 9 only.

---

## 3. Maintenance Policy

1. **Updated every release** (plan Phase 8, continuous item): any release that
   adds or changes a clinical-safety behavior must add/update a row *in the
   same change set*. A requirement without a verification artifact ships as
   **Planned**, never silently.
2. **Status flips are evidence-based:** *Landing* → *Verified* only after the
   artifact is merged and green in CI; record the date in the row when
   flipping.
3. **Stop-ship rule (Track T1):** a red scoring-conformance fixture
   (REQ-SAFE-003) or a failing REQ-SAFE-001/002 test blocks release.
4. **New rules get new rows first:** RULE-009+ relapse rules (Phase 6) enter
   this matrix as *Planned* with their risk linkage before implementation
   starts.
5. **Quarterly review** alongside the crisis-contact verification cadence
   (SAF-002) and the advisor re-review (`docs/compliance/EXTERNAL-ENGAGEMENTS.md` §1.4).
6. This file is the seed of the future QMS design-control record; when a
   formal QMS tool is adopted, migrate rows with history preserved (git
   history is part of the record until then).
