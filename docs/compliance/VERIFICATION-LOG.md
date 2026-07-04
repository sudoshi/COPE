# COPE — External-Fact Verification Log

**Purpose:** Phase 0.4 of the comprehensive development plan
(`docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`) requires externally
verifiable claims (terminology codes, regulatory status) to be checked against
authoritative sources before they are relied on in code or in quality records.
This log records each check, its method, its outcome — including honest
"not found / unverified" outcomes — and the code action it implies.

Every entry states the verification date and source. A claim absent from this
log is unverified.

---

## Log

### 2026-07-03 — LOINC codes for validated assessment instruments

**Claim under test:** the codes recorded in
`packages/shared/src/constants/index.ts` (`ASSESSMENT_LOINC_CODES`).

**Method:**
1. Direct lookup of individual codes at `loinc.org/<code>` (public per-code
   pages; a nonexistent code returns an explicit "does not exist" page).
2. Full-LOINC text expansion via the public HL7 terminology server
   (`tx.fhir.org`, LOINC v2.82, expansion generated 2026-07-03).
   **Caveat:** the tx.fhir.org LOINC load excludes third-party-copyright
   content — it returned zero concepts for "Columbia Suicide" even though the
   C-SSRS codes verifiably exist on loinc.org. Absence from tx.fhir.org is
   therefore *not* proof of nonexistence; only loinc.org per-code pages were
   treated as authoritative for existence/nonexistence.
3. General web search (LOINC search UI itself is login-walled; the NLM
   Clinical Table Search Service was unreachable from this environment on the
   verification date — DNS resolution failure — and could not be used).

**Findings:**

| Instrument | Code in constants | Outcome | Evidence |
|---|---|---|---|
| PHQ-9 panel | `44249-1` | **Confirmed** — Active, "PHQ-9 quick depression assessment panel [Reported.PHQ]" | loinc.org/44249-1, 2026-07-03 |
| PHQ-9 total score | `44261-6` | **Confirmed** — "Patient Health Questionnaire 9 item (PHQ-9) total score [Reported]" | tx.fhir.org LOINC v2.82 expansion, 2026-07-03 |
| GAD-7 panel | `69737-5` | **Confirmed** — "Generalized anxiety disorder 7 item (GAD-7)" | tx.fhir.org LOINC v2.82 expansion, 2026-07-03 |
| GAD-7 total score | `70274-6` | **Confirmed** — "Generalized anxiety disorder 7 item (GAD-7) total score [Reported.PHQ]" | tx.fhir.org LOINC v2.82 expansion, 2026-07-03 |
| C-SSRS panel | `93245-9` | **Confirmed** — Active, "Columbia - suicide severity rating scale - lifetime recent [C-SSRS]" | loinc.org/93245-9, 2026-07-03 |
| C-SSRS screener | `93373-9` | **Confirmed** — Active, "Columbia - suicide severity rating scale screener - recent [C-SSRS]" | loinc.org/93373-9, 2026-07-03 |
| **ISI panel** | `89794-0` | **REFUTED — code does not exist.** loinc.org states verbatim: "The specified code 89794-0 does not exist." No alternative ISI LOINC code was found by any search method. The ISI is a copyrighted instrument (Morin); no evidence it has ever been issued LOINC codes. | loinc.org/89794-0, 2026-07-03 |
| ASRM | `null` (none recorded) | **Not found** — no ASRM LOINC code located via any method. `null` in constants is correct as of this check. | tx.fhir.org + web search, 2026-07-03 |
| WHODAS 2.0 (any version, incl. 12-item) | `null` (none recorded) | **Not found** — full-LOINC v2.82 text expansion for "WHODAS" and "Disability Assessment Schedule" returned zero concepts; no code located via web search. Given the third-party-content caveat above, treat as "no code found," not proven nonexistence. `null` in constants is correct as of this check. | tx.fhir.org LOINC v2.82 + web search, 2026-07-03 |
| QIDS-SR | `null` (none recorded) | **Not found** — no QIDS/QIDS-SR LOINC code located via any method. `null` in constants is correct as of this check. | tx.fhir.org + web search, 2026-07-03 |

**Required code action (for the integrator — not applied by this docs change):**

- `packages/shared/src/constants/index.ts` — set `ASSESSMENT_LOINC_CODES.ISI.panel`
  from `'89794-0'` to `null` (with a comment citing this log). `SCALE_LOINC_MAP.ISI`
  derives from it and will follow.
- Grep hits for the invalid code that also need attention:
  `packages/db/src/enrich-demo-data.ts`, `apps/web/src/pages/AdminPage.tsx`,
  `docs/USER_MANUAL_AND_ADMIN_GUIDE.md`.
- Downstream consequence: ISI results cannot carry a LOINC code in FHIR/OMOP
  exports until a genuine code exists — exporters must tolerate a null code for
  ISI (they already must for ASRM/WHODAS/QIDS-SR).
- Plan §Phase 7.1 already conditions shipping ISI/ASRM/WHODAS FHIR encoding on
  this verification: as of 2026-07-03 **none of the three has a usable LOINC
  code**, so that todo's precondition has failed and local/text-only coding
  must be used.

**Re-verification trigger:** each LOINC release (2 per year). Next check due
with the first LOINC release after 2026-07-03.

---

### 2026-07-03 — HIPAA Security Rule NPRM (Dec 27 2024) finalization status

**Question:** has the HIPAA Security Rule NPRM ("HIPAA Security Rule To
Strengthen the Cybersecurity of Electronic Protected Health Information,"
90 FR 898, docket 2024-30983) been finalized as of July 2026?

**Finding: NOT finalized.** As of 2026-07-03 the rule remains a proposed rule:

- NPRM issued by OCR 2024-12-27; published in the Federal Register 2025-01-06.
- Public comment period closed 2025-03-07; OCR received 4,700+ comments.
- OCR's regulatory agenda had targeted a final rule for spring 2026; that
  window passed with nothing published. No confirmed timeline for a final
  rule exists; the January 2025 regulatory-freeze executive order added
  further uncertainty. The proposals could still change, be delayed, or be
  withdrawn.

**Sources (checked 2026-07-03):**
- HHS OCR NPRM page: https://www.hhs.gov/hipaa/for-professionals/security/hipaa-security-rule-nprm/index.html
- Federal Register document: https://www.federalregister.gov/documents/2025/01/06/2024-30983/hipaa-security-rule-to-strengthen-the-cybersecurity-of-electronic-protected-health-information
- HIPAA Journal status trackers: https://www.hipaajournal.com/new-hipaa-regulations/ and https://www.hipaajournal.com/final-rule-implementing-hipaa-security-rule-updates-edges-closer/

**Implication for COPE:** the plan's Phase 0.1 HIPAA Security Risk Assessment
should be **scoped to the NPRM's named controls anyway** (MFA, encryption at
rest and in transit, asset inventory/network map, 6-month vulnerability scans,
annual penetration test, 72-hour restoration) — they are the clear direction
of travel and several are already existing Security Rule best practice — but
quality records must describe them as *proposed*, not current, requirements.
See `docs/compliance/EXTERNAL-ENGAGEMENTS.md` §3.

**Re-verification trigger:** quarterly, or on any OCR announcement. Next check
due 2026-10-01.

---

### Not yet verified (open Phase 0.4 items owned elsewhere)

Recorded here so absence is explicit rather than implied-complete:

- FDA CDS guidance status recheck (Jan 6 2026 guidance) — not re-verified in
  this pass.
- SQLiteData package version; PowerSync Cloud HIPAA/SOC 2 status — `[ios]`,
  not verified here.
- Compose BOM / library versions; Play organization-account migration —
  `[android]`, not verified here.
- FCM (Google Cloud) BAA coverage for push metadata — `[infra]`, not verified
  here.
- US Core must-support lists for target cert version; current QHIN roster —
  `[api]`, not verified here.

---

*Maintained under Phase 0.4 / Track T2 of the comprehensive development plan.
Every entry must carry a date, a method, a source, and an explicit outcome —
including negative outcomes.*
