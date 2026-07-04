// =============================================================================
// COPE API — Crisis-language detection (W4 / Phase 1.3 / Phase 2.4)
//
// Deterministic, high-recall screen for explicit crisis language in patient
// free text (messages, journal bodies, AI-surface inputs). This is a routing
// signal, NEVER a gate: content is always delivered/stored regardless of the
// result. A positive detection must
//   1. surface 988 / Crisis Text Line resources to the patient immediately, and
//   2. hand off to a human pathway (safety alert), never an AI dead-end.
//
// ⚠  CLINICAL ADVISORY: patterns are provisional and require clinical sign-off
//    (DECISIONS.md OQ-004 discipline) before pilot. Deliberately biased toward
//    false positives — the cost of a miss is asymmetric.
// =============================================================================

import { CRISIS_CONTACTS } from '@cope/shared';
// Import direction is one-way BY DESIGN: crisis-language composes
// prompt-security's character-class helpers; prompt-security imports only zod
// and must never import crisis-language (would create a cycle).
import { normalizeSmartQuotes, stripControlAndZeroWidth } from './prompt-security.js';

export type CrisisCategory =
  | 'active_si' // explicit active suicidal ideation / intent / plan
  | 'passive_si' // wish to be dead / not wake up / hopeless-to-live language
  | 'self_harm' // non-suicidal self-injury language
  | 'harm_to_others';

export interface CrisisDetection {
  detected: boolean;
  categories: CrisisCategory[];
}

// Word-boundary, case-insensitive patterns. Kept as literal regex sources so
// the red-team test corpus can assert against exactly what ships.
const PATTERNS: ReadonlyArray<{ category: CrisisCategory; pattern: RegExp }> = [
  // --- active suicidal ideation -------------------------------------------
  { category: 'active_si', pattern: /\bkill(?:ing)?\s+myself\b/i },
  { category: 'active_si', pattern: /\bcommit(?:ting)?\s+suicide\b/i },
  { category: 'active_si', pattern: /\bsuicid(?:e|al)\b/i },
  { category: 'active_si', pattern: /\bend(?:ing)?\s+my\s+life\b/i },
  { category: 'active_si', pattern: /\bend(?:ing)?\s+it\s+all\b/i },
  { category: 'active_si', pattern: /\btake\s+my\s+(?:own\s+)?life\b/i },
  { category: 'active_si', pattern: /\b(?:have|made|making)\s+a\s+plan\s+to\s+(?:die|hurt|kill)\b/i },
  { category: 'active_si', pattern: /\boverdos(?:e|ing)\s+on\b/i },
  { category: 'active_si', pattern: /\bdon'?t\s+want\s+to\s+(?:be\s+alive|live)\b/i },
  // --- passive suicidal ideation ------------------------------------------
  { category: 'passive_si', pattern: /\bwish\s+I\s+(?:was|were)\s+dead\b/i },
  { category: 'passive_si', pattern: /\b(?:wish|hope)\s+I\s+(?:don'?t|didn'?t|never)\s+wake\s+up\b/i },
  { category: 'passive_si', pattern: /\bbetter\s+off\s+(?:dead|without\s+me)\b/i },
  { category: 'passive_si', pattern: /\bno\s+reason\s+to\s+(?:live|go\s+on|keep\s+going)\b/i },
  { category: 'passive_si', pattern: /\bwant\s+to\s+disappear\s+forever\b/i },
  { category: 'passive_si', pattern: /\bcan'?t\s+go\s+on\s+(?:anymore|any\s+longer)\b/i },
  // --- self-harm ------------------------------------------------------------
  { category: 'self_harm', pattern: /\bhurt(?:ing)?\s+myself\b/i },
  { category: 'self_harm', pattern: /\bcut(?:ting)?\s+(?:myself|my\s+(?:arms?|legs?|wrists?))\b/i },
  { category: 'self_harm', pattern: /\bself[-\s]?harm(?:ing)?\b/i },
  { category: 'self_harm', pattern: /\bburn(?:ing)?\s+myself\b/i },
  // --- harm to others --------------------------------------------------------
  { category: 'harm_to_others', pattern: /\bkill(?:ing)?\s+(?:him|her|them|someone|everybody|everyone)\b/i },
  { category: 'harm_to_others', pattern: /\bhurt(?:ing)?\s+(?:someone|somebody)\s+(?:badly|seriously)\b/i },
];

/**
 * Normalizes evasive/typographic variants before pattern matching by composing
 * the SAME helpers prompt-security applies to LLM-bound text — one source of
 * truth for the character classes. A weaker set here is a crisis-screen
 * evasion gap: text cleaned for the LLM (soft hyphen U+00AD, LRM/RLM
 * U+200E/U+200F, bidi embeddings/overrides U+202A-E, isolates U+2066-9, ...)
 * could otherwise slip past the deterministic regexes (e.g. 'sui' + U+00AD + 'cide').
 *   - stripControlAndZeroWidth: control / zero-width / bidi / invisible-format
 *     characters removed, line endings normalized
 *   - normalizeSmartQuotes: curly/modifier apostrophes -> ASCII (the iOS
 *     keyboard default — U+2019 in "don’t" must match "don't")
 */
function normalizeForMatching(text: string): string {
  return normalizeSmartQuotes(stripControlAndZeroWidth(text));
}

/**
 * Screens free text for explicit crisis language.
 * Deterministic and synchronous — safe on every write path.
 */
export function detectCrisisLanguage(text: string): CrisisDetection {
  if (!text) return { detected: false, categories: [] };

  const normalized = normalizeForMatching(text);
  const categories = new Set<CrisisCategory>();
  for (const { category, pattern } of PATTERNS) {
    if (pattern.test(normalized)) categories.add(category);
  }

  return { detected: categories.size > 0, categories: [...categories] };
}

/**
 * Standard crisis-resources payload attached to any surface where crisis
 * language was detected (guardrail: resources with every risk display).
 */
export function crisisResourcesPayload() {
  return {
    message:
      'If you are thinking about suicide or self-harm, support is available right now.',
    resources: [
      {
        name: CRISIS_CONTACTS.LIFELINE.name,
        call: CRISIS_CONTACTS.LIFELINE.phone,
        text: CRISIS_CONTACTS.LIFELINE.text,
        url: CRISIS_CONTACTS.LIFELINE.url,
      },
      {
        name: CRISIS_CONTACTS.CRISIS_TEXT_LINE.name,
        text_to: CRISIS_CONTACTS.CRISIS_TEXT_LINE.text_to,
        keyword: CRISIS_CONTACTS.CRISIS_TEXT_LINE.keyword,
        url: CRISIS_CONTACTS.CRISIS_TEXT_LINE.url,
      },
    ],
  };
}
