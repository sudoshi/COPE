// =============================================================================
// COPE — ISI scoring (Insomnia Severity Index, 7-item)
// Citation: Bastien CH, Vallières A, Morin CM. "Validation of the Insomnia
// Severity Index as an outcome measure for insomnia research." Sleep Med.
// 2001;2(4):297–307.
// 7 items, each 0–4; total 0–28.
// Bands: 0–7 no_clinically_significant_insomnia, 8–14 subthreshold,
// 15–21 moderate, 22–28 severe.
// =============================================================================

import { requireItems, sumItems, type ItemResponses, type ScoreResult } from './types.js';

export const ISI_ITEM_COUNT = 7;

export function scoreIsi(responses: ItemResponses): ScoreResult {
  const items = requireItems('ISI', responses, ISI_ITEM_COUNT, 0, 4);
  const total = sumItems(items);

  let band: string;
  if (total <= 7) band = 'no_clinically_significant_insomnia';
  else if (total <= 14) band = 'subthreshold';
  else if (total <= 21) band = 'moderate';
  else band = 'severe';

  return { total, band, flags: {} };
}
