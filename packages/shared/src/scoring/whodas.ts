// =============================================================================
// COPE — WHODAS 2.0 scoring (WHO Disability Assessment Schedule, 12-item,
// simple/sum scoring)
// Citation: Üstün TB, Kostanjsek N, Chatterji S, Rehm J (eds). "Measuring
// Health and Disability: Manual for WHO Disability Assessment Schedule
// (WHODAS 2.0)." World Health Organization, 2010.
//
// 12 items, each 0–4; raw sum 0–48 (simple scoring).
// metadata.percent = raw sum as a percentage of 48, rounded to 1 decimal.
//
// Bands — PROVISIONAL pending clinical sign-off (OQ-004); the WHO manual does
// not publish canonical 12-item simple-score severity cutoffs, so these local
// bands must be reviewed by the clinical advisor before pilot:
//   0–4 none, 5–14 mild, 15–24 moderate, 25–36 severe, 37–48 extreme.
// =============================================================================

import { requireItems, sumItems, type ItemResponses, type ScoreResult } from './types.js';

export const WHODAS_ITEM_COUNT = 12;
export const WHODAS_MAX_TOTAL = 48;

export function scoreWhodas(responses: ItemResponses): ScoreResult {
  const items = requireItems('WHODAS', responses, WHODAS_ITEM_COUNT, 0, 4);
  const total = sumItems(items);
  const percent = Math.round((total / WHODAS_MAX_TOTAL) * 1000) / 10;

  let band: string;
  if (total <= 4) band = 'none';
  else if (total <= 14) band = 'mild';
  else if (total <= 24) band = 'moderate';
  else if (total <= 36) band = 'severe';
  else band = 'extreme';

  return { total, band, flags: {}, metadata: { percent } };
}
