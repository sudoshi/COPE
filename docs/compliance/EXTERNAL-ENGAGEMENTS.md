# COPE — External Engagements: Clinical Advisor, SOC 2, HIPAA SRA

**Date prepared:** 2026-07-03
**Prepared under:** Phase 0.1 of `docs/strategy/07-COMPREHENSIVE-DEVELOPMENT-PLAN.md`
**Why this document exists:** the two external engagements below (clinical
advisor — DG-2; SOC 2 auditor — DG-3) are the longest-lead items in the entire
plan and gate the pilot (Phase 8) and enterprise sales (Phase 7). They require
zero code and should start immediately. This document is the actionable
checklist for each.

Status legend: `[ ]` not started · `[~]` in progress · `[x]` done

---

## 1. Clinical Advisor Engagement (DG-2, OQ-004, risk R2)

**Objective:** a US-licensed mental-health clinician (or small panel) under a
signed SOW who reviews and signs off every provisional clinical value in
`docs/clinical/THRESHOLD-DOSSIER.md`, defines the escalation SLA protocol, and
reviews relapse rules before they ship. **Sign-off is a hard pilot gate.**

### 1.1 Role specification

- **Primary advisor:** board-certified psychiatrist (MD/DO, ABPN) *or*
  licensed clinical psychologist (PhD/PsyD), with:
  - Active, unrestricted US license (any state; multi-state/PSYPACT a plus —
    COPE is US-market-wide).
  - Clinical experience with **mood disorders including bipolar disorder**
    (COPE tracks the mania pole — ASRM, sleep-reduction signals) and
    **suicide risk assessment** (C-SSRS familiarity strongly preferred;
    Stanley-Brown safety-planning experience preferred).
  - Digital-health / measurement-based-care familiarity (PHQ-9/GAD-7
    treat-to-target workflows) preferred.
- **Optional second reviewer** for the suicide-risk-specific items (C-SSRS
  mapping, risk-score R01/R10, escalation protocol): a suicidology
  specialist. Two-reviewer coverage of §6.1 rows 7, 12 and §6.2 rows 14, 20,
  21 of the dossier is the recommended posture for an FDA-facing record.

### 1.2 Licensure and documentation requirements (collect before SOW signature)

- [ ] Copy of active license(s) + verification against the state board / NPI registry
- [ ] CV documenting relevant clinical experience
- [ ] Board certification evidence (if MD/DO)
- [ ] Conflict-of-interest disclosure (no competing digital-health equity, no
      referral arrangements)
- [ ] Professional liability confirmation appropriate to advisory (non-treating) work
- [ ] Signed confidentiality agreement; **BAA only if the advisor will view
      PHI** (threshold review requires none — dossier is PHI-free by design;
      keep it that way)

### 1.3 Statement of Work — skeleton

| Section | Content |
|---|---|
| Parties & role | Advisor engaged as independent consultant (not treating clinician; no doctor–patient relationship with COPE users) |
| **Deliverable 1** | **Threshold sign-off:** completed disposition tables (§6) of `docs/clinical/THRESHOLD-DOSSIER.md` — every RULE-001…008 value, all seven instruments' cutoffs, risk-score weights/bands — each accept/modify/defer with rationale |
| **Deliverable 2** | **Escalation SLA protocol:** written protocol for CRITICAL alerts — required acknowledgment window by severity, after-hours coverage expectations, documentation requirements, patient-visible state semantics ("your care team has been notified"), and the boundary with 911/988 (feeds Phase 5.2 build) |
| **Deliverable 3** | **Relapse-rule review:** review of RULE-009+ passive-sensing relapse rules before any goes live (Phase 6; may be a later SOW amendment with separate fee) |
| Deliverable 4 (recommended) | Review of patient-facing crisis/result copy (mobile assessment result strings, crisis resource placement) |
| Cadence | Initial review + one revision cycle; then standing quarterly re-review (thresholds are living values; crisis-contact verification is already quarterly per SAF-002) |
| Record-keeping | All dispositions recorded in the dossier itself (version-controlled); advisor name/license number on the record — this *is* the FDA-grade quality record |
| Term & fees | [negotiate] — hourly advisory rate or fixed-fee per deliverable; Deliverable 1 estimated 8–16 hours of review |
| IP & publicity | Work product owned by COPE; advisor name usable in regulatory submissions, usage in marketing only by separate consent |

### 1.4 Timeline (long-lead; start day 1)

| Week | Milestone |
|---|---|
| 0–2 | Source candidates (psychiatry advisory networks, digital-health consultancies, academic MBC groups); screening calls |
| 2–4 | Credential verification (§1.2); SOW negotiation and signature — **Phase 0 exit criterion** |
| 4–8 | Deliverable 1 review cycle on the threshold dossier; engineering applies "modify" dispositions |
| 8–10 | Deliverable 2 (escalation SLA protocol) drafted and accepted |
| ongoing | Quarterly re-review; Deliverable 3 triggered by Phase 6 |

### 1.5 Checklist

- [ ] Candidate list assembled (≥ 3 candidates)
- [ ] Screening interviews complete
- [ ] Credentials verified (§1.2)
- [ ] SOW signed ← **Phase 0 exit criterion (DG-2)**
- [ ] Threshold dossier delivered to advisor
- [ ] Deliverable 1 (sign-off tables) returned and applied
- [ ] Deliverable 2 (escalation SLA protocol) accepted
- [ ] Quarterly re-review scheduled

---

## 2. SOC 2 Type II → HITRUST Ladder (DG-3)

**Objective:** SOC 2 Type II report first (fastest credible attestation for
enterprise buyers), then the HITRUST ladder (e1 → i1 → r2) as healthcare
enterprise sales demand it. The Type II **observation window is the long
pole** — typically 6–12 months of evidence — so the auditor engagement and
window opening cannot wait for Phase 7.

### 2.1 Auditor-selection checklist

- [ ] Licensed CPA firm, AICPA peer-reviewed, with **healthcare/HIPAA-heavy
      SaaS portfolio** (ask for redacted example reports for comparable
      companies)
- [ ] Experience mapping SOC 2 + HIPAA Security Rule in one audit cycle
      (common criteria crosswalk; saves a second evidence pass)
- [ ] Supports (or plays well with) a compliance-automation platform for
      continuous evidence collection (Vanta/Drata/Secureframe-class) — decide
      platform before window opens so evidence is captured from day 1
- [ ] Will scope a **readiness assessment / gap analysis first**, Type I
      optional, Type II window after remediation
- [ ] Clear fee structure: readiness + Type I (optional) + Type II annual
- [ ] Timeline commitment: report delivery ≤ 6 weeks after window close
- [ ] Ask: familiarity with HITRUST e1/i1 requirements so evidence collected
      for SOC 2 is reusable up the ladder

### 2.2 Scope for the evidence-collection window

**Trust Services Criteria:** Security (mandatory) + **Availability** +
**Confidentiality** at minimum; add **Privacy** given PHI (or document why
HIPAA SRA covers it this cycle).

**System boundary (describe in the system description):** production COPE
deployment (API, web, workers, PostgreSQL 17, Redis), the release pipeline
(GitHub Actions: `ci.yml`, `deploy.yml`, `security.yml`), and the production
host (`cope.acumenus.net`); subservice organizations (hosting, Resend, Twilio,
Anthropic, Expo push) via the carve-out method with BAA/DPA inventory.

**Control families to evidence (map to existing capabilities honestly):**

| Family | COPE evidence base today | Gap to close during window |
|---|---|---|
| Access control | RLS per-request context; role model; MFA (TOTP) for clinicians | SSO/SCIM later (Phase 7.3); access-review cadence needs formalizing |
| Change management | PR-based flow, CI (typecheck, CodeQL, dep-scan); coverage gate landing in the current change set | Documented approval/rollback policy |
| Logging & monitoring | Append-only audit log (hash chain landing as migration 023); Sentry | Anomalous-access alerting (Phase 1.2); log-review cadence |
| Encryption | TLS in transit; at-rest via storage layer | Field-level encryption (Phase 1.1); key-management documentation |
| Incident response | — | IR plan + tabletop exercise (needed before window) |
| Business continuity | — | Backup/restore runbook + tested restore (aligns with NPRM 72-hour item, §3) |
| Vendor management | BAA inventory concept (DECISIONS.md) | Executed BAA/DPA register with flow-down verification |
| HR/onboarding | — | Security-awareness policy set (auditor template pack acceptable) |

### 2.3 Timeline

| Month | Milestone |
|---|---|
| 0–1 | Auditor shortlist, proposals, selection; compliance-automation platform live |
| 1–2 | Readiness assessment; remediation backlog merged into Phase 1 work |
| 2–3 | (Optional) Type I report as sales stopgap |
| 3 | **Type II observation window opens** ← Phase 0 exit criterion is auditor engaged + window scoped |
| 9–15 | Window closes (6–12 mo); fieldwork; **Type II report issued** (Phase 7.3 exit criterion) |

### 2.4 HITRUST ladder (after SOC 2 evidence machine is running)

1. **e1** (~44 controls, 1-year cert): entry proof for smaller health-system
   buyers; largely covered by SOC 2 evidence.
2. **i1** (~180 controls, 1-year): mid-tier procurement standard.
3. **r2** (tailored, 2-year + interim): the enterprise gold standard —
   schedule against actual enterprise pipeline demand, not speculatively.
4. Consider the HITRUST **AI Security** add-on given the LLM surface
   (plan Phase 7.3 note).

- [ ] e1 scoped after Type II report issued
- [ ] i1 target date set against first enterprise procurement requiring it
- [ ] r2 decision deferred to Phase 7 pipeline evidence

---

## 3. HIPAA Security Risk Assessment (SRA)

**Objective:** a formal, documented SRA (45 CFR 164.308(a)(1)(ii)(A)) before
pilot — required today regardless of rulemaking. Scope it forward-compatibly
to the **Dec 27 2024 Security Rule NPRM** items named in the plan.

> **Rulemaking status (verified 2026-07-03):** the NPRM has **not** been
> finalized — comment period closed 2025-03-07 (4,700+ comments); the spring
> 2026 final-rule target passed unmet; timing uncertain. Treat NPRM items as
> *proposed* requirements and the SRA's forward-looking scope, not current
> law. Source record: `docs/compliance/VERIFICATION-LOG.md`. Re-check
> quarterly.

### 3.1 Scope checklist (NPRM-named items from the plan)

- [ ] **MFA everywhere ePHI is accessible** — status: TOTP MFA exists for
      clinician web; verify admin/server/DB access paths (SSH to prod host,
      Postgres, Redis) are MFA-protected or compensated
- [ ] **Encryption at rest and in transit** — inventory every ePHI store
      (PostgreSQL, Redis job payloads, backups, file storage, logs) and every
      transit path; field-level encryption plan (Phase 1.1) referenced as
      remediation
- [ ] **Asset inventory + network map** — complete technology asset inventory
      and ePHI data-flow diagram (client apps → API → workers → DB/Redis →
      third parties); include the Expo push, Resend, Twilio, Anthropic egress
      paths
- [ ] **Vulnerability scanning every 6 months** — stand up recurring authenticated
      scans; CI already runs CodeQL + dependency scanning per commit (document
      as compensating/complementary)
- [ ] **Annual penetration test** — engage a testing firm; scope: external API,
      web app, auth flows (additive testing only — protected auth system),
      mobile API abuse cases
- [ ] **72-hour restoration capability** — documented, *tested* backup and
      restore procedure for ePHI systems with a measured restore time;
      criticality analysis of systems
- [ ] Risk analysis document: threats × vulnerabilities × likelihood × impact,
      with risk-acceptance sign-off for residuals
- [ ] BAA inventory review (every PHI-touching vendor incl. subcontractor
      flow-down — plan Phase 8 item)
- [ ] Set `HIPAA_ASSESSMENT_COMPLETE` env flag only when this SRA is complete
      (the flag already exists in `COMPLIANCE_ENV_KEYS` — it must reflect
      reality)

### 3.2 Execution

- [ ] Decide internal-led (using the ONC/OCR SRA Tool) vs commissioned — plan
      recommends commissioning (`M` effort, external)
- [ ] Commission/assign owner; target completion before pilot gate (Phase 8
      exit criterion)
- [ ] Findings triaged into Phase 1 (encryption, audit, ops hardening)
      backlog with owners and dates

---

*Owned under Phase 0.1. Update checkboxes in place; record engagement outcomes
(advisor SOW signed, auditor engaged, SRA commissioned) in `docs/DEVLOG.md`
and mark DG-2/DG-3 resolutions in `docs/artifacts/DECISIONS.md` as OQ entries
per Track T2.*
