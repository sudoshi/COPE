// =============================================================================
// COPE — ASRM scoring (Altman Self-Rating Mania Scale, 5-item)
// Citation: Altman EG, Hedeker D, Peterson JL, Davis JM. "The Altman
// Self-Rating Mania Scale." Biol Psychiatry. 1997;42(10):948–955.
// 5 items, each 0–4; total 0–20.
// Bands: 0–5 low_probability, 6–20 high_probability.
// A total >= 6 indicates a high probability of a manic or hypomanic condition
// and sets positive_screen.
// =============================================================================

import { requireItems, sumItems, type ItemResponses, type ScoreResult } from './types.js';

export const ASRM_ITEM_COUNT = 5;
export const ASRM_POSITIVE_SCREEN_CUTOFF = 6;

export function scoreAsrm(responses: ItemResponses): ScoreResult {
  const items = requireItems('ASRM', responses, ASRM_ITEM_COUNT, 0, 4);
  const total = sumItems(items);
  const positive = total >= ASRM_POSITIVE_SCREEN_CUTOFF;

  return {
    total,
    band: positive ? 'high_probability' : 'low_probability',
    flags: { positive_screen: positive },
  };
}
