// =============================================================================
// COPE — GAD-7 scoring (Generalized Anxiety Disorder, 7-item)
// Citation: Spitzer RL, Kroenke K, Williams JB, Löwe B. "A brief measure for
// assessing generalized anxiety disorder: the GAD-7." Arch Intern Med.
// 2006;166(10):1092–1097.
// 7 items, each 0–3; total 0–21.
// Bands: 0–4 minimal, 5–9 mild, 10–14 moderate, 15–21 severe.
// =============================================================================

import { requireItems, sumItems, type ItemResponses, type ScoreResult } from './types.js';

export const GAD7_ITEM_COUNT = 7;

export function scoreGad7(responses: ItemResponses): ScoreResult {
  const items = requireItems('GAD-7', responses, GAD7_ITEM_COUNT, 0, 3);
  const total = sumItems(items);

  let band: string;
  if (total <= 4) band = 'minimal';
  else if (total <= 9) band = 'mild';
  else if (total <= 14) band = 'moderate';
  else band = 'severe';

  return { total, band, flags: {} };
}
