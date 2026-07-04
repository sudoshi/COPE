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

/** PHQ-9 severity band keys, per Kroenke et al. 2001. */
export type Phq9Band = 'minimal' | 'mild' | 'moderate' | 'moderately_severe' | 'severe';

/**
 * PHQ-9 severity cutoffs as inclusive lower bounds, most severe first.
 * Single source of truth for the threshold ladder — scorePhq9() and any
 * downstream consumer (e.g. the API risk-scoring contributor labels) must
 * derive banding from this table, never re-hardcode 20/15/10/5.
 */
export const PHQ9_BANDS: ReadonlyArray<{ readonly min: number; readonly band: Phq9Band }> = [
  { min: 20, band: 'severe' },
  { min: 15, band: 'moderately_severe' },
  { min: 10, band: 'moderate' },
  { min: 5, band: 'mild' },
  { min: 0, band: 'minimal' },
];

/** Maps a PHQ-9 total (0–27) to its severity band via PHQ9_BANDS. */
export function phq9Band(total: number): Phq9Band {
  for (const { min, band } of PHQ9_BANDS) {
    if (total >= min) return band;
  }
  return 'minimal';
}

/** Human-readable copy for each PHQ-9 band key. */
export const PHQ9_BAND_LABELS: Record<Phq9Band, string> = {
  minimal: 'minimal',
  mild: 'mild',
  moderate: 'moderate',
  moderately_severe: 'moderately severe',
  severe: 'severe',
};

export function scorePhq9(responses: ItemResponses): ScoreResult {
  const items = requireItems('PHQ-9', responses, PHQ9_ITEM_COUNT, 0, 3);
  const total = sumItems(items);

  return {
    total,
    band: phq9Band(total),
    flags: { suicidal_ideation_item_positive: items[8]! > 0 },
  };
}
