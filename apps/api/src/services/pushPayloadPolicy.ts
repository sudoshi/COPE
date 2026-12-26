// =============================================================================
// COPE API — PHI-safe push notification payloads (allowlist-only policy)
// Background OS lock-screen rendering occurs BEFORE app-side code runs, so
// server push payloads MUST carry neutral copy and strictly allowlisted
// routing metadata only — never PHI, diagnoses, medications, or clinical terms.
// =============================================================================

export interface PhiSafePushPayload {
  title: string;
  body: string;
  data: Record<string, string>;
}

const ALLOWED_DATA_KEYS = new Set(['type', 'screen', 'destination']);

const ALLOWED_PUSH_TYPES = new Set([
  'assessment_request',
  'clinical_alert',
  'check_in_reminder',
  'medication_reminder',
  'secure_message',
]);

// Reject obvious clinical / PHI-revealing terms in lock-screen title or body.
const FORBIDDEN_COPY_PATTERN =
  /\b(clinical|alert|depression|depressed|bipolar|mania|manic|anxiety|anxious|suicide|suicidal|crisis|medication|dose|lithium|therapy|therapist|psychiatr|phq|gad|asrm|cssrs|c-ssrs|patient|diagnosis)\b/i;

export function buildAssessmentRequestPushPayload(): PhiSafePushPayload {
  return {
    title: 'COPE',
    body: 'Open COPE when you have a quiet moment.',
    data: {
      type: 'assessment_request',
      screen: '/(tabs)',
    },
  };
}

export function buildClinicalAlertPushPayload(): PhiSafePushPayload {
  return {
    title: 'COPE',
    body: 'Open COPE to review a new update.',
    data: {
      type: 'clinical_alert',
    },
  };
}

export function buildCheckInReminderPushPayload(): PhiSafePushPayload {
  return {
    title: 'COPE',
    body: 'A quiet moment for you, whenever you’re ready.',
    data: {
      type: 'check_in_reminder',
      destination: 'today',
    },
  };
}

export function buildMedicationReminderPushPayload(): PhiSafePushPayload {
  return {
    title: 'COPE',
    body: 'Open COPE for your scheduled reminder.',
    data: {
      type: 'medication_reminder',
      destination: 'medications',
    },
  };
}

export function buildSecureMessagePushPayload(): PhiSafePushPayload {
  return {
    title: 'COPE',
    body: 'You have a new note waiting in COPE.',
    data: {
      type: 'secure_message',
      destination: 'care',
    },
  };
}

export function assertPhiSafePushPayload(payload: PhiSafePushPayload): void {
  if (FORBIDDEN_COPY_PATTERN.test(payload.title) || FORBIDDEN_COPY_PATTERN.test(payload.body)) {
    throw new Error('Push payload title/body must use neutral, PHI-free copy');
  }

  for (const [key, value] of Object.entries(payload.data)) {
    if (!ALLOWED_DATA_KEYS.has(key)) {
      throw new Error(`Push payload data key "${key}" is not allowed`);
    }
    if (key === 'type' && !ALLOWED_PUSH_TYPES.has(value)) {
      throw new Error(`Push payload data type "${value}" is not allowed`);
    }
    if (value.length > 64) {
      throw new Error(`Push payload data value for "${key}" exceeds length limit`);
    }
  }
}
