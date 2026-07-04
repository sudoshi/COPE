// =============================================================================
// COPE — C-SSRS screener scoring (Columbia Suicide Severity Rating Scale,
// screen version)
// Citation: Posner K, Brown GK, Stanley B, et al. "The Columbia-Suicide
// Severity Rating Scale: initial validity and internal consistency findings
// from three multisite studies with adolescents and adults." Am J Psychiatry.
// 2011;168(12):1266–1277.
//
// TWO administered variants, both binary items (0 = no, 1 = yes):
//   4-item screener (mobile client, apps/mobile/app/assessments/[scale].tsx):
//     q1 wish to be dead            q3 active SI with method
//     q2 nonspecific active SI      q4 active SI with some intent
//   6-item screen (full) — adds:
//     q5 active SI with plan and intent
//     q6 suicidal behavior
// Any other item count is rejected (INVALID_ITEM_COUNT).
//
// total = count of positive items (informational only — the C-SSRS screener
// is NOT a summed scale; risk is derived from WHICH items are positive).
//
// Band (risk level) — PROVISIONAL banding pending clinical sign-off (OQ-004);
// do not treat as a validated triage rule until reviewed by the clinical
// advisor:
//   none     — all items negative
//   low      — only q1 and/or q2 positive
//   moderate — q3 positive, q4 (and q5/q6 when present) negative
//   high     — q4, q5, or q6 positive
// positive_screen is set when ANY item is positive.
// =============================================================================

import {
  requireItems,
  sumItems,
  ScoringError,
  type ItemResponses,
  type ScoreResult,
} from './types.js';

/** Full 6-item screen. The 4-item mobile screener (q1–q4) is also accepted. */
export const CSSRS_ITEM_COUNT = 6;

const ACCEPTED_ITEM_COUNTS: readonly number[] = [4, CSSRS_ITEM_COUNT];

export function scoreCssrs(responses: ItemResponses): ScoreResult {
  const keyCount = Object.keys(responses).length;
  if (!ACCEPTED_ITEM_COUNTS.includes(keyCount)) {
    throw new ScoringError(
      'C-SSRS',
      'INVALID_ITEM_COUNT',
      `expected 4 or 6 item responses, received ${keyCount}`,
    );
  }

  const items = requireItems('C-SSRS', responses, keyCount, 0, 1);
  const total = sumItems(items);

  // items[4] / items[5] (q5 plan+intent, q6 behavior) exist only in the
  // 6-item variant; treat them as negative in the 4-item screener.
  let band: string;
  if (items[3]! > 0 || (items[4] ?? 0) > 0 || (items[5] ?? 0) > 0) band = 'high';
  else if (items[2]! > 0) band = 'moderate';
  else if (items[0]! > 0 || items[1]! > 0) band = 'low';
  else band = 'none';

  return { total, band, flags: { positive_screen: total > 0 } };
}
