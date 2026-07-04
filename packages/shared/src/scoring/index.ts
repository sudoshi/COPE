// =============================================================================
// COPE — Clinical scoring barrel + dispatcher
// Single source of truth for assessment scoring (plan Phase 0.2 / DG-1).
// The fixture corpus in packages/shared/fixtures/scoring/ is the conformance
// contract for this module and for the Swift/Kotlin ports — a red conformance
// fixture is a patient-safety stop-ship.
// =============================================================================

import { ASSESSMENT_SCALE_VALUES, type AssessmentScale } from '../constants/index.js';
import { ScoringError, type ItemResponses, type ScoreResult } from './types.js';
import { scorePhq9 } from './phq-9.js';
import { scoreGad7 } from './gad-7.js';
import { scoreIsi } from './isi.js';
import { scoreAsrm } from './asrm.js';
import { scoreCssrs } from './c-ssrs.js';
import { scoreWhodas } from './whodas.js';
import { scoreQidsSr } from './qids-sr.js';

export * from './types.js';
export {
  scorePhq9,
  phq9Band,
  PHQ9_ITEM_COUNT,
  PHQ9_BANDS,
  PHQ9_BAND_LABELS,
  type Phq9Band,
} from './phq-9.js';
export { scoreGad7, GAD7_ITEM_COUNT } from './gad-7.js';
export { scoreIsi, ISI_ITEM_COUNT } from './isi.js';
export { scoreAsrm, ASRM_ITEM_COUNT, ASRM_POSITIVE_SCREEN_CUTOFF } from './asrm.js';
export { scoreCssrs, CSSRS_ITEM_COUNT } from './c-ssrs.js';
export { scoreWhodas, WHODAS_ITEM_COUNT, WHODAS_MAX_TOTAL } from './whodas.js';
export { scoreQidsSr, QIDS_SR_ITEM_COUNT } from './qids-sr.js';

const SCORERS: Record<AssessmentScale, (responses: ItemResponses) => ScoreResult> = {
  'PHQ-9': scorePhq9,
  'GAD-7': scoreGad7,
  ASRM: scoreAsrm,
  ISI: scoreIsi,
  'C-SSRS': scoreCssrs,
  WHODAS: scoreWhodas,
  'QIDS-SR': scoreQidsSr,
};

/** True when `scale` is one of the ASSESSMENT_SCALE_VALUES names. */
export function isScorableScale(scale: string): scale is AssessmentScale {
  return (ASSESSMENT_SCALE_VALUES as readonly string[]).includes(scale);
}

/**
 * Scores a completed instrument by scale name ('PHQ-9', 'GAD-7', 'ASRM',
 * 'ISI', 'C-SSRS', 'WHODAS', 'QIDS-SR') with item_responses keyed 'q1'…'qN'.
 * Throws ScoringError (typed) for unknown scales or malformed responses.
 */
export function scoreAssessment(scale: string, item_responses: ItemResponses): ScoreResult {
  if (!isScorableScale(scale)) {
    throw new ScoringError(scale, 'UNKNOWN_SCALE', `no scorer registered for scale "${scale}"`);
  }
  return SCORERS[scale](item_responses);
}
