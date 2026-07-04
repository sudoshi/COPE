// =============================================================================
// COPE — Clinical scoring: shared types + validation primitives
// Single source of truth for assessment scoring across TS / Swift / Kotlin.
// Every scorer validates its inputs strictly (item count, key names, integer
// values, per-item range) and throws a typed ScoringError on any violation —
// a silently mis-scored instrument is a patient-safety defect (plan DG-1).
// =============================================================================

/** Machine-readable reason a scorer rejected its input. */
export type ScoringErrorCode =
  | 'INVALID_ITEM_COUNT'
  | 'INVALID_ITEM_KEY'
  | 'INVALID_ITEM_VALUE'
  | 'ITEM_OUT_OF_RANGE'
  | 'UNKNOWN_SCALE';

/** Typed error thrown by all scorers on malformed input. */
export class ScoringError extends Error {
  readonly code: ScoringErrorCode;
  readonly scale: string;

  constructor(scale: string, code: ScoringErrorCode, message: string) {
    super(`[${scale}] ${message}`);
    this.name = 'ScoringError';
    this.code = code;
    this.scale = scale;
  }
}

/** Clinically significant boolean signals derived during scoring. */
export interface ScoreFlags {
  /** True when the instrument's suicidal-ideation item is endorsed (> 0). */
  suicidal_ideation_item_positive?: boolean;
  /** True when the instrument's screening cutoff is met. */
  positive_screen?: boolean;
}

/** Result of scoring one completed instrument. */
export interface ScoreResult {
  /** Instrument total per its published scoring rules. */
  total: number;
  /** Severity band label (snake_case, instrument-specific vocabulary). */
  band: string;
  /** Derived clinical flags; always present, may be empty. */
  flags: ScoreFlags;
  /** Instrument-specific derived values (e.g. WHODAS percent 0–100). */
  metadata?: Record<string, number>;
}

/** Item responses keyed 'q1'…'qN' with integer values. */
export type ItemResponses = Record<string, number>;

/**
 * Validates that `responses` contains exactly the keys q1…qN with integer
 * values in [min, max]. Returns the values ordered by item (index 0 = q1).
 * Throws ScoringError on any violation.
 */
export function requireItems(
  scale: string,
  responses: ItemResponses,
  count: number,
  min: number,
  max: number,
): number[] {
  const keyCount = Object.keys(responses).length;
  if (keyCount !== count) {
    throw new ScoringError(
      scale,
      'INVALID_ITEM_COUNT',
      `expected ${count} item responses, received ${keyCount}`,
    );
  }

  const values: number[] = [];
  for (let i = 1; i <= count; i++) {
    const key = `q${i}`;
    const value = responses[key];
    if (value === undefined) {
      throw new ScoringError(scale, 'INVALID_ITEM_KEY', `missing item response "${key}"`);
    }
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new ScoringError(
        scale,
        'INVALID_ITEM_VALUE',
        `${key} must be an integer, received ${String(value)}`,
      );
    }
    if (value < min || value > max) {
      throw new ScoringError(
        scale,
        'ITEM_OUT_OF_RANGE',
        `${key} must be between ${min} and ${max}, received ${value}`,
      );
    }
    values.push(value);
  }
  return values;
}

/** Sums a validated item vector. Internal helper shared by the scorers. */
export function sumItems(values: readonly number[]): number {
  return values.reduce((acc, v) => acc + v, 0);
}
