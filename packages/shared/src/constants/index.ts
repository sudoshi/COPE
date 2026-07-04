// =============================================================================
// COPE — Shared Constants
// =============================================================================

// ---------------------------------------------------------------------------
// Mood scale
// ---------------------------------------------------------------------------

/** Maps mood score (1–10) to hex color. Gradient: red → yellow → green → indigo. */
export const MOOD_COLORS: Readonly<Record<number, string>> = {
  1: '#d62828',
  2: '#e85d04',
  3: '#f48c06',
  4: '#faa307',
  5: '#ffba08',
  6: '#a7c957',
  7: '#6a994e',
  8: '#52b788',
  9: '#3b82f6',
  10: '#6366f1',
} as const;

/** Short label for each mood score. */
export const MOOD_LABELS: Readonly<Record<number, string>> = {
  1: 'Terrible',
  2: 'Very Bad',
  3: 'Bad',
  4: 'Poor',
  5: 'Okay',
  6: 'Decent',
  7: 'Good',
  8: 'Great',
  9: 'Excellent',
  10: 'Amazing',
} as const;

/** Emoji anchors shown at pip extremes in the mood ring. */
export const MOOD_EMOJIS: Readonly<Record<number, string>> = {
  1: '😭',
  2: '😢',
  3: '😞',
  4: '😕',
  5: '😐',
  6: '🙂',
  7: '😊',
  8: '😄',
  9: '😁',
  10: '🤩',
} as const;

// ---------------------------------------------------------------------------
// Alert rule keys (must match rules engine implementation)
// ---------------------------------------------------------------------------

export const ALERT_RULE_KEYS = {
  MOOD_DECLINE: 'RULE-001',
  MISSED_CHECK_IN: 'RULE-002',
  TRIGGER_ESCALATION: 'RULE-003',
  SAFETY_SYMPTOM: 'RULE-004',
  MEDICATION_ADHERENCE: 'RULE-005',
  SLEEP_DISRUPTION: 'RULE-006',
  EXERCISE_DECLINE: 'RULE-007',
  JOURNAL_SENTIMENT: 'RULE-008',
} as const;

export type AlertRuleKey = (typeof ALERT_RULE_KEYS)[keyof typeof ALERT_RULE_KEYS];

// ---------------------------------------------------------------------------
// Alert thresholds (provisional — must be reviewed by clinical advisor before pilot)
// See DECISIONS.md OQ-004
// ---------------------------------------------------------------------------

export const ALERT_THRESHOLDS = {
  /** Mood decline: 7d average ≥ N points below 28d baseline → WARNING */
  MOOD_DECLINE_WARNING_DELTA: 2.5,
  /** Mood decline: 7d average ≥ N points below 28d baseline → CRITICAL */
  MOOD_DECLINE_CRITICAL_DELTA: 3.5,
  /** Consecutive missed check-ins → WARNING */
  MISSED_CHECK_IN_WARNING_DAYS: 3,
  /** Consecutive missed check-ins → CRITICAL */
  MISSED_CHECK_IN_CRITICAL_DAYS: 5,
  /** Trigger severity score (1–10) for N consecutive days → escalation */
  TRIGGER_ESCALATION_SEVERITY: 7,
  TRIGGER_ESCALATION_DAYS: 3,
  /** Active medication logged as not taken for N days → WARNING (RULE-005) */
  MED_NONADHERENCE_MISSED_DAYS: 3,
  /** Sleep below MIN_HOURS for N consecutive days → WARNING (RULE-006) */
  SLEEP_DISRUPTION_MIN_HOURS: 5,
  SLEEP_DISRUPTION_DAYS: 5,
  /** No exercise across N submitted entries → INFO (RULE-007) */
  EXERCISE_INACTIVITY_DAYS: 7,
} as const;

// ---------------------------------------------------------------------------
// Crisis line contacts (United States — SAF-002)
// Verified: February 2026. Next review: May 2026.
// ---------------------------------------------------------------------------

export const CRISIS_CONTACTS = {
  LIFELINE: {
    name: '988 Suicide & Crisis Lifeline',
    phone: '988',
    text: '988',
    url: 'https://988lifeline.org',
  },
  CRISIS_TEXT_LINE: {
    name: 'Crisis Text Line',
    text_to: '741741',
    keyword: 'HOME',
    url: 'https://www.crisistextline.org',
  },
  VETERANS_CRISIS_LINE: {
    name: 'Veterans Crisis Line',
    phone: '988',
    phone_prompt: 'Press 1',
    url: 'https://www.veteranscrisisline.net',
  },
} as const;

// ---------------------------------------------------------------------------
// Compliance flags (runtime gate checks — never hardcode true in source)
// These are read from environment variables in apps; the constants here are
// the canonical key names.
// ---------------------------------------------------------------------------

export const COMPLIANCE_ENV_KEYS = {
  AI_INSIGHTS_ENABLED: 'AI_INSIGHTS_ENABLED',
  ANTHROPIC_BAA_SIGNED: 'ANTHROPIC_BAA_SIGNED',
  HIPAA_ASSESSMENT_COMPLETE: 'HIPAA_ASSESSMENT_COMPLETE',
} as const;

// ---------------------------------------------------------------------------
// App-wide limits
// ---------------------------------------------------------------------------

export const LIMITS = {
  /** Maximum journal body length (characters) */
  JOURNAL_BODY_MAX_CHARS: 10_000,
  /** Maximum clinician note length (characters) */
  CLINICIAN_NOTE_MAX_CHARS: 5_000,
  /** Minimum patient age (years). See DECISIONS.md OQ-005. */
  MIN_PATIENT_AGE_YEARS: 18,
  /** JWT access token expiry (matches JWT_ACCESS_EXPIRY env) */
  JWT_ACCESS_EXPIRY_MINUTES: 15,
  /** JWT refresh token expiry (matches JWT_REFRESH_EXPIRY env) */
  JWT_REFRESH_EXPIRY_DAYS: 7,
  /** Maximum file size for PDF report uploads (bytes) */
  REPORT_MAX_BYTES: 10 * 1024 * 1024, // 10 MB
  /** Mood score range */
  MOOD_MIN: 1,
  MOOD_MAX: 10,
  /** Sleep hours range */
  SLEEP_MIN_HOURS: 0,
  SLEEP_MAX_HOURS: 24,
  /** Sleep quality range */
  SLEEP_QUALITY_MIN: 1,
  SLEEP_QUALITY_MAX: 5,
  /** Exercise minutes range */
  EXERCISE_MIN_MINUTES: 0,
  EXERCISE_MAX_MINUTES: 600,
} as const;

// ---------------------------------------------------------------------------
// API versioning
// ---------------------------------------------------------------------------

export const API_VERSION = 'v1' as const;
export const API_PREFIX = `/api/${API_VERSION}` as const;

// ---------------------------------------------------------------------------
// WebSocket events
// ---------------------------------------------------------------------------

export const WS_EVENTS = {
  ALERT_CREATED: 'alert.created',
  ALERT_UPDATED: 'alert.updated',
  PATIENT_STATUS_CHANGED: 'patient.status_changed',
  MESSAGE_CREATED: 'message.created',
  PING: 'ping',
  PONG: 'pong',
} as const;

export type WsEvent = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

// ---------------------------------------------------------------------------
// Design tokens (shared between web + mobile for consistency)
// ---------------------------------------------------------------------------

export const DESIGN_TOKENS = {
  COLOR_PRIMARY: '#2a9d8f',
  COLOR_PRIMARY_DARK: '#1d7a6f',
  COLOR_DANGER: '#d62828',
  COLOR_WARNING: '#faa307',
  COLOR_SUCCESS: '#6a994e',
  COLOR_SURFACE: '#161a27',
  COLOR_SURFACE_ELEVATED: '#1e2535',
  FONT_SERIF: 'Fraunces',
  FONT_SANS: 'Figtree',
  GRADIENT_PRIMARY: ['#2a9d8f', '#3b82f6'] as [string, string],
  GRADIENT_MOOD_HIGH: ['#22C55E', '#16A34A'] as [string, string],
  GRADIENT_MOOD_LOW: ['#EF4444', '#DC2626'] as [string, string],
  RADIUS_CARD: 16,
  RADIUS_PILL: 24,
  SHADOW_SM: { shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
} as const;

// ---------------------------------------------------------------------------
// LOINC codes for validated assessment instruments.
// Keep questionnaire/panel codes distinct from total-score Observation codes:
// a QuestionnaireResponse should point at the instrument/panel, while an
// OMOP/FHIR measurement of the numeric score should use a total-score code.
// ---------------------------------------------------------------------------

export const ASSESSMENT_LOINC_CODES = {
  'PHQ-9': {
    panel: '44249-1',
    totalScore: '44261-6',
    display: 'Patient Health Questionnaire 9 item',
  },
  'GAD-7': {
    panel: '69737-5',
    totalScore: '70274-6',
    display: 'Generalized Anxiety Disorder 7 item',
  },
  ISI: {
    // No LOINC code exists for the ISI (verified at loinc.org 2026-07-03;
    // '89794-0' previously recorded here is not a valid code — see
    // docs/compliance/VERIFICATION-LOG.md).
    panel: null,
    totalScore: null,
    display: 'Insomnia Severity Index',
  },
  'C-SSRS': {
    panel: '93245-9',
    screener: '93373-9',
    totalScore: null,
    display: 'Columbia Suicide Severity Rating Scale',
  },
  ASRM: {
    panel: null,
    totalScore: null,
    display: 'Altman Self-Rating Mania Scale',
  },
  WHODAS: {
    panel: null,
    totalScore: null,
    display: 'WHODAS 2.0',
  },
  'QIDS-SR': {
    panel: null,
    totalScore: null,
    display: 'Quick Inventory of Depressive Symptomatology Self-Report',
  },
} as const;

export const ASSESSMENT_SCALE_VALUES = [
  'PHQ-9',
  'GAD-7',
  'ASRM',
  'ISI',
  'C-SSRS',
  'WHODAS',
  'QIDS-SR',
] as const;
export type AssessmentScale = (typeof ASSESSMENT_SCALE_VALUES)[number];

export interface AssessmentDisplayCopy {
  patientTitle: string;
  patientDescription: string;
  clinicianLabel: AssessmentScale;
  clinicianDescription: string;
  sensitiveIntro: string | null;
}

export const ASSESSMENT_DISPLAY_COPY: Readonly<Record<AssessmentScale, AssessmentDisplayCopy>> = {
  'PHQ-9': {
    patientTitle: 'Mood check-in',
    patientDescription:
      'A few questions about mood, energy, sleep, appetite, and thoughts over the past two weeks.',
    clinicianLabel: 'PHQ-9',
    clinicianDescription: 'Patient Health Questionnaire-9',
    sensitiveIntro:
      'Some questions may ask about hard thoughts. Answer as honestly as you can so your care team can support you.',
  },
  'GAD-7': {
    patientTitle: 'Anxiety check-in',
    patientDescription: 'Questions about worry, nervousness, and feeling on edge.',
    clinicianLabel: 'GAD-7',
    clinicianDescription: 'Generalized Anxiety Disorder-7',
    sensitiveIntro: null,
  },
  ASRM: {
    patientTitle: 'Energy and pace check-in',
    patientDescription:
      'Questions about times when your energy, thoughts, sleep, or activity feel unusually sped up.',
    clinicianLabel: 'ASRM',
    clinicianDescription: 'Altman Self-Rating Mania Scale',
    sensitiveIntro: null,
  },
  ISI: {
    patientTitle: 'Sleep check-in',
    patientDescription: 'Questions about sleep, rest, and how sleep is affecting your day.',
    clinicianLabel: 'ISI',
    clinicianDescription: 'Insomnia Severity Index',
    sensitiveIntro: null,
  },
  'C-SSRS': {
    patientTitle: 'Safety and support check-in',
    patientDescription:
      'A few direct questions about whether you feel safe or have thoughts of self-harm.',
    clinicianLabel: 'C-SSRS',
    clinicianDescription: 'Columbia Suicide Severity Rating Scale',
    sensitiveIntro:
      'Some questions are direct because your safety matters. You can pause at any time.',
  },
  WHODAS: {
    patientTitle: 'Daily life check-in',
    patientDescription:
      'Questions about how your health is affecting everyday tasks, relationships, and routines.',
    clinicianLabel: 'WHODAS',
    clinicianDescription: 'WHO Disability Assessment Schedule 2.0',
    sensitiveIntro: null,
  },
  'QIDS-SR': {
    patientTitle: 'Mood symptoms check-in',
    patientDescription: 'A more detailed check-in about mood, sleep, appetite, focus, and energy.',
    clinicianLabel: 'QIDS-SR',
    clinicianDescription: 'Quick Inventory of Depressive Symptomatology Self-Report',
    sensitiveIntro:
      'Some questions may ask about hard thoughts. Answer as honestly as you can so your care team can support you.',
  },
} as const;

export const SCALE_LOINC_MAP: Record<string, string | null> = {
  'PHQ-9': ASSESSMENT_LOINC_CODES['PHQ-9'].panel,
  'GAD-7': ASSESSMENT_LOINC_CODES['GAD-7'].panel,
  ISI: ASSESSMENT_LOINC_CODES.ISI.panel,
  'C-SSRS': ASSESSMENT_LOINC_CODES['C-SSRS'].panel,
  ASRM: ASSESSMENT_LOINC_CODES.ASRM.panel,
  WHODAS: ASSESSMENT_LOINC_CODES.WHODAS.panel,
  'QIDS-SR': ASSESSMENT_LOINC_CODES['QIDS-SR'].panel,
};

// ---------------------------------------------------------------------------
// Secure messaging (W1 / Phase 2)
// Care-team-scoped threads, matching the OQ-009 journal-sharing model.
// Messaging is NOT a crisis channel: the response-time expectation is part of
// the API contract and must be displayed on every thread surface.
// ---------------------------------------------------------------------------

export const MESSAGE_THREAD_STATUSES = ['active', 'closed', 'archived'] as const;
export type MessageThreadStatus = (typeof MESSAGE_THREAD_STATUSES)[number];

export const MESSAGE_SENDER_TYPES = ['patient', 'clinician', 'system'] as const;
export type MessageSenderType = (typeof MESSAGE_SENDER_TYPES)[number];

export const MESSAGE_TYPES = [
  'text',
  'checkin_prompt', // structured between-visit check-in sent by a clinician
  'checkin_response', // patient response to a checkin_prompt (may carry structured data)
  'system', // state-machine notices, e.g. "your care team has been notified"
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGING = {
  /** Expected clinician response window, returned by the API on every thread. */
  RESPONSE_TIME_EXPECTATION_HOURS: 72,
  /** Patient-facing copy shown with every thread (guardrail: not a crisis channel). */
  RESPONSE_TIME_EXPECTATION_COPY:
    'Your care team typically replies within 3 business days. ' +
    'If you are in crisis, call or text 988 — this inbox is not monitored for emergencies.',
  MESSAGE_BODY_MAX_CHARS: 5_000,
  THREAD_SUBJECT_MAX_CHARS: 200,
  /** Hard page-size cap for thread and message listings. */
  MAX_PAGE_SIZE: 100,
} as const;

export const SCALE_TOTAL_SCORE_LOINC_MAP: Record<string, string | null> = {
  'PHQ-9': ASSESSMENT_LOINC_CODES['PHQ-9'].totalScore,
  'GAD-7': ASSESSMENT_LOINC_CODES['GAD-7'].totalScore,
  ISI: ASSESSMENT_LOINC_CODES.ISI.totalScore,
  'C-SSRS': ASSESSMENT_LOINC_CODES['C-SSRS'].totalScore,
  ASRM: ASSESSMENT_LOINC_CODES.ASRM.totalScore,
  WHODAS: ASSESSMENT_LOINC_CODES.WHODAS.totalScore,
  'QIDS-SR': ASSESSMENT_LOINC_CODES['QIDS-SR'].totalScore,
};
