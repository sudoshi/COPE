// =============================================================================
// COPE — QIDS-SR16 scoring (Quick Inventory of Depressive Symptomatology,
// Self-Report, 16-item)
// Citation: Rush AJ, Trivedi MH, Ibrahim HM, et al. "The 16-Item Quick
// Inventory of Depressive Symptomatology (QIDS), clinician rating (QIDS-C),
// and self-report (QIDS-SR): a psychometric evaluation in patients with
// chronic major depression." Biol Psychiatry. 2003;54(5):573–583.
//
// 16 items, each 0–3, collapsed into 9 symptom domains; total 0–27:
//   sleep        = max(q1..q4)   (onset / mid-nocturnal / early-morning /
//                                 hypersomnia — highest single item counts)
//   sad mood     = q5
//   appetite     = max(q6..q9)   (appetite decrease/increase, weight
//                                 decrease/increase — highest item counts)
//   concentration = q10
//   self-view     = q11
//   suicidal ideation = q12      (> 0 sets suicidal_ideation_item_positive)
//   interest      = q13
//   energy        = q14
//   psychomotor   = max(q15, q16) (slowing / agitation — highest item counts)
//
// Bands: 0–5 none, 6–10 mild, 11–15 moderate, 16–20 severe, 21–27 very_severe.
// =============================================================================

import { requireItems, type ItemResponses, type ScoreResult } from './types.js';

export const QIDS_SR_ITEM_COUNT = 16;

export function scoreQidsSr(responses: ItemResponses): ScoreResult {
  const items = requireItems('QIDS-SR', responses, QIDS_SR_ITEM_COUNT, 0, 3);

  const sleep = Math.max(items[0]!, items[1]!, items[2]!, items[3]!);
  const appetite = Math.max(items[5]!, items[6]!, items[7]!, items[8]!);
  const psychomotor = Math.max(items[14]!, items[15]!);
  const total =
    sleep +
    items[4]! + // q5 sad mood
    appetite +
    items[9]! + // q10 concentration
    items[10]! + // q11 self-view
    items[11]! + // q12 suicidal ideation
    items[12]! + // q13 interest
    items[13]! + // q14 energy
    psychomotor;

  let band: string;
  if (total <= 5) band = 'none';
  else if (total <= 10) band = 'mild';
  else if (total <= 15) band = 'moderate';
  else if (total <= 20) band = 'severe';
  else band = 'very_severe';

  return {
    total,
    band,
    flags: { suicidal_ideation_item_positive: items[11]! > 0 },
  };
}
