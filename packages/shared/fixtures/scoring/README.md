# Clinical Scoring Conformance Fixtures

This directory is the **cross-platform conformance contract** for assessment
scoring (development plan Phase 0.2 / DG-1). Every scoring implementation —
TypeScript (`@cope/shared` `src/scoring/`), Swift (iOS), and Kotlin (Android) —
must pass every case in every file here.

> **Policy: a red conformance fixture is a patient-safety stop-ship** (plan §T1).
> If any runner fails any case on any platform, the release does not ship until
> the divergence is resolved. Never "fix" a failure by editing a fixture to
> match an implementation — fixtures encode the published instrument standards
> (plus explicitly-marked provisional COPE banding) and may only change through
> clinical review.

## Files

One JSON file per instrument, kebab-case, named after the canonical
`ASSESSMENT_SCALE_VALUES` scale name:

| File           | Scale     | Items | Item range | Total range |
| -------------- | --------- | ----- | ---------- | ----------- |
| `phq-9.json`   | `PHQ-9`   | 9     | 0–3        | 0–27        |
| `gad-7.json`   | `GAD-7`   | 7     | 0–3        | 0–21        |
| `isi.json`     | `ISI`     | 7     | 0–4        | 0–28        |
| `asrm.json`    | `ASRM`    | 5     | 0–4        | 0–20        |
| `c-ssrs.json`  | `C-SSRS`  | 4 or 6 | 0–1       | 0–6 (count) |
| `whodas.json`  | `WHODAS`  | 12    | 0–4        | 0–48        |
| `qids-sr.json` | `QIDS-SR` | 16    | 0–3        | 0–27 (domain) |

**C-SSRS variants**: two administered forms are accepted — the **4-item mobile
screener** (q1 wish-dead, q2 nonspecific active SI, q3 method, q4 intent; the
form the Expo client ships) and the **6-item screen** (adds q5 plan+intent,
q6 behavior). Any other item count (e.g. 3 or 5) must be rejected with a typed
scoring error. The 4-item cases are prefixed `screener_4item_`; every band is
covered in both variants.

## File format (`spec_version: 1`)

```json
{
  "scale": "PHQ-9",
  "spec_version": 1,
  "cases": [
    {
      "name": "moderate_lower_bound_total_10",
      "item_responses": { "q1": 3, "q2": 3, "q3": 3, "q4": 1, "q5": 0, "...": 0 },
      "expected": {
        "total": 10,
        "band": "moderate",
        "flags": { "suicidal_ideation_item_positive": false },
        "metadata": { "percent": 20.8 }
      }
    }
  ],
  "invalid_cases": [
    { "name": "too_few_items_8", "item_responses": { "q1": 1, "...": 1 }, "error": true }
  ]
}
```

- `scale` — canonical scale name; the dispatcher key (`scoreAssessment(scale, …)`).
- `item_responses` — object keyed `"q1"`…`"qN"`, integer values.
- `expected.total` — exact integer total per the instrument's published rules.
- `expected.band` — exact snake_case severity-band label.
- `expected.flags` — exact flag object. Compare with **deep equality against
  the whole object** (an implementation emitting extra or missing flags fails).
  `{}` means the instrument emits no flags.
- `expected.metadata` — optional; when present, compare deep-equal (currently
  only WHODAS `percent`, rounded to 1 decimal place, round-half-up).
- `invalid_cases[]` — inputs the scorer MUST reject with a typed scoring error
  (`ScoringError` in TS; the equivalent typed error in Swift/Kotlin). Covers
  wrong item counts, wrong key names, out-of-range and non-integer values.

## Runner requirements (all platforms)

1. Discover every `*.json` file in this directory dynamically — never
   hardcode the file list or any expected value in the runner.
2. For each `cases[]` entry: run the platform's `scoreAssessment(scale,
   item_responses)` equivalent and assert `total`, `band`, `flags` (and
   `metadata` when present) exactly.
3. For each `invalid_cases[]` entry: assert the scorer throws/returns the
   platform's typed scoring error.
4. Additionally assert the corpus covers every scale in
   `ASSESSMENT_SCALE_VALUES` so a new instrument cannot ship without fixtures.

Reference runners:

- **TypeScript (vitest)**: `apps/api/src/services/scoring-conformance.test.ts`
- **Swift (XCTest)**: planned — bundle this directory as a test resource and
  decode with `Codable`; one `XCTContext.runActivity` per case.
- **Kotlin (JUnit)**: planned — load from test resources; one dynamic test
  per case (`@TestFactory`).

## Provisional banding (requires clinical sign-off — OQ-004)

- **C-SSRS screener** risk banding (`none`/`low`/`moderate`/`high`) is a COPE
  triage convention, not a published scoring rule.
- **WHODAS 2.0 12-item** simple-score bands (`none`/`mild`/`moderate`/
  `severe`/`extreme`) are local cutoffs; the WHO manual publishes no canonical
  12-item simple-score severity bands.

Both must be reviewed by the clinical advisor before pilot. All other bands
follow the published instrument standards cited in the corresponding
`packages/shared/src/scoring/*.ts` module headers.
