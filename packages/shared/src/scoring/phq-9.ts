// =============================================================================
// COPE — PHQ-9 scoring (Patient Health Questionnaire, 9-item)
// Citation: Kroenke K, Spitzer RL, Williams JB. "The PHQ-9: validity of a
// brief depression severity measure." J Gen Intern Med. 2001;16(9):606–613.
// 9 items, each 0–3; total 0–27.
// Bands: 0–4 minimal, 5–9 mild, 10–14 moderate, 15–19 moderately_severe,
// 20–27 severe.
// Item 9 (thoughts of death / self-harm) > 0 sets the suicidal-ideation flag.
// =============================================================================

import { requireItems, sumItems, type ItemResponses, type ScoreResult } from './types.js';

export const PHQ9_ITEM_COUNT = 9;

export function scorePhq9(responses: ItemResponses): ScoreResult {
  const items = requireItems('PHQ-9', responses, PHQ9_ITEM_COUNT, 0, 3);
  const total = sumItems(items);

  let band: string;
  if (total <= 4) band = 'minimal';
  else if (total <= 9) band = 'mild';
  else if (total <= 14) band = 'moderate';
  else if (total <= 19) band = 'moderately_severe';
  else band = 'severe';

  return {
    total,
    band,
    flags: { suicidal_ideation_item_positive: items[8]! > 0 },
  };
}
