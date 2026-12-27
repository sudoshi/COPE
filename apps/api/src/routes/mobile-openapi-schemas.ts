// =============================================================================
// COPE API - Mobile-critical OpenAPI route schemas
// Keep these explicit and conservative until all route contracts are formalized.
// =============================================================================

import { ASSESSMENT_SCALE_VALUES } from '@cope/shared';

const uuid = { type: 'string', format: 'uuid' } as const;
const isoDate = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;
const isoDateTime = { type: 'string', format: 'date-time' } as const;

const errorResponse = {
  type: 'object',
  required: ['success', 'error'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    error: {
      type: 'object',
      required: ['code', 'message'],
      additionalProperties: true,
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
      },
    },
  },
} as const;

const successResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      additionalProperties: true,
    },
  },
} as const;

// Property map shared by every auth session response variant below.
const authSessionDataProperties = {
  access_token: { type: 'string' },
  refresh_token: { type: 'string' },
  patient_id: uuid,
  clinician_id: uuid,
  org_id: uuid,
  role: { type: 'string', enum: ['patient', 'clinician', 'admin', 'researcher'] },
  mfa_required: { type: 'boolean' },
  partial_token: { type: 'string' },
  must_change_password: { type: 'boolean' },
  user: {
    type: 'object',
    required: ['id', 'email', 'role', 'org_id'],
    additionalProperties: true,
    properties: {
      id: uuid,
      email: { type: 'string', format: 'email' },
      role: { type: 'string' },
      org_id: uuid,
    },
  },
} as const;

// LOGIN 200 only. Deliberately permissive: login legitimately serves two
// shapes — the full session {access_token, role, org_id, user} and the MFA
// challenge {mfa_required, partial_token}. Requiring session fields made the
// serializer throw (500) on the MFA challenge path, so `data` has no
// `required` list here. Register / MFA-verify / refresh use the stricter
// schemas below.
const authSessionResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      additionalProperties: true,
      properties: authSessionDataProperties,
    },
  },
} as const;

// REGISTER 201 and MFA VERIFY 200: both handlers always return the full
// session, so the contract requires it.
const authFullSessionResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['access_token', 'role', 'org_id', 'user'],
      additionalProperties: true,
      properties: authSessionDataProperties,
    },
  },
} as const;

// REFRESH 200: the rotation handler returns exactly the new token pair.
const authTokenPairResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      required: ['access_token', 'refresh_token'],
      additionalProperties: true,
      properties: authSessionDataProperties,
    },
  },
} as const;

const authHeader = [
  {
    bearerAuth: [],
  },
] as const;

export const loginRouteSchema = {
  tags: ['auth'],
  summary: 'Log in as a patient or clinician',
  body: {
    type: 'object',
    required: ['email', 'password'],
    additionalProperties: false,
    properties: {
      email: { type: 'string', description: 'Email address, or admin in local development.' },
      password: { type: 'string', minLength: 1, maxLength: 128 },
    },
  },
  response: {
    200: authSessionResponse,
    401: errorResponse,
  },
} as const;

export const registerRouteSchema = {
  tags: ['auth'],
  summary: 'Register an invited patient account',
  body: {
    type: 'object',
    required: ['invite_token', 'email', 'password', 'first_name', 'last_name', 'date_of_birth'],
    additionalProperties: false,
    properties: {
      invite_token: { type: 'string', minLength: 1 },
      email: { type: 'string', format: 'email' },
      password: { type: 'string', minLength: 12, maxLength: 128 },
      first_name: { type: 'string', minLength: 1, maxLength: 100 },
      last_name: { type: 'string', minLength: 1, maxLength: 100 },
      date_of_birth: isoDate,
      timezone: { type: 'string', maxLength: 100, default: 'America/New_York' },
    },
  },
  response: {
    201: authFullSessionResponse,
    400: errorResponse,
    409: errorResponse,
    500: errorResponse,
  },
} as const;

export const mfaVerifyRouteSchema = {
  tags: ['auth'],
  summary: 'Verify a TOTP MFA code using a partial MFA token',
  security: authHeader,
  body: {
    type: 'object',
    required: ['code'],
    additionalProperties: false,
    properties: {
      code: { type: 'string', pattern: '^\\d{6}$' },
    },
  },
  response: {
    200: authFullSessionResponse,
    400: errorResponse,
    401: errorResponse,
  },
} as const;

export const refreshRouteSchema = {
  tags: ['auth'],
  summary: 'Rotate a refresh token and issue a new access token',
  body: {
    type: 'object',
    required: ['refresh_token'],
    additionalProperties: false,
    properties: {
      refresh_token: { type: 'string', minLength: 1 },
    },
  },
  response: {
    200: authTokenPairResponse,
    401: errorResponse,
  },
} as const;

const dailyEntryAssociations = {
  triggers: {
    type: 'array',
    maxItems: 20,
    items: {
      type: 'object',
      required: ['trigger_id', 'severity'],
      additionalProperties: false,
      properties: {
        trigger_id: uuid,
        severity: { type: 'integer', minimum: 1, maximum: 10 },
      },
    },
  },
  symptoms: {
    type: 'array',
    maxItems: 20,
    items: {
      type: 'object',
      required: ['symptom_id', 'severity'],
      additionalProperties: false,
      properties: {
        symptom_id: uuid,
        severity: { type: 'integer', minimum: 1, maximum: 10 },
      },
    },
  },
  strategies: {
    type: 'array',
    maxItems: 20,
    items: {
      type: 'object',
      required: ['strategy_id'],
      additionalProperties: false,
      properties: {
        strategy_id: uuid,
        helped: { type: ['boolean', 'null'] },
      },
    },
  },
} as const;

export const createDailyEntryRouteSchema = {
  tags: ['daily-entries'],
  summary: 'Create or upsert a patient daily check-in (heavy_day, quick, or full)',
  security: authHeader,
  body: {
    type: 'object',
    required: ['entry_date'],
    additionalProperties: false,
    properties: {
      entry_date: isoDate,
      check_in_mode: { type: 'string', enum: ['heavy_day', 'quick', 'full'] },
      client_mutation_id: uuid,
      base_revision: { type: ['integer', 'null'], minimum: 0 },
      mood_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      sleep_hours: { type: ['number', 'null'], minimum: 0, maximum: 24, multipleOf: 0.25 },
      sleep_quality: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      sleep_latency_minutes: { type: ['integer', 'null'], minimum: 0, maximum: 720 },
      energy_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      exercise_minutes: { type: ['integer', 'null'], minimum: 0, maximum: 1440 },
      notes: { type: ['string', 'null'], maxLength: 1000 },
      feeling_codes: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[a-z0-9_]+$' },
      },
      body_region_codes: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', minLength: 1, maxLength: 40, pattern: '^[a-z0-9_]+$' },
      },
      body_all_over: { type: ['boolean', 'null'] },
      ...dailyEntryAssociations,
      mania_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      racing_thoughts: { type: ['boolean', 'null'] },
      decreased_sleep_need: { type: ['boolean', 'null'] },
      anxiety_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      somatic_anxiety: { type: ['boolean', 'null'] },
      anhedonia_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      suicidal_ideation: { type: ['integer', 'null'], minimum: 0, maximum: 3 },
      substance_use: {
        type: ['string', 'null'],
        enum: ['none', 'alcohol', 'cannabis', 'other', null],
      },
      substance_quantity: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
      social_score: { type: ['integer', 'null'], minimum: 1, maximum: 5 },
      social_avoidance: { type: ['boolean', 'null'] },
      cognitive_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      brain_fog: { type: ['boolean', 'null'] },
      appetite_score: { type: ['integer', 'null'], minimum: 1, maximum: 5 },
      stress_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      life_event_note: { type: ['string', 'null'], maxLength: 500 },
    },
  },
  response: {
    200: successResponse,
    201: successResponse,
    400: errorResponse,
    401: errorResponse,
    409: errorResponse,
  },
} as const;

export const getTodayDailyEntryRouteSchema = {
  tags: ['daily-entries'],
  summary: "Get today's daily check-in in the patient's local timezone",
  security: authHeader,
  response: {
    200: successResponse,
    401: errorResponse,
    404: errorResponse,
  },
} as const;

export const getDailyEntryByDateRouteSchema = {
  tags: ['daily-entries'],
  summary: 'Get canonical daily check-in by patient-local ISO date',
  security: authHeader,
  params: {
    type: 'object',
    required: ['date'],
    additionalProperties: false,
    properties: { date: isoDate },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    401: errorResponse,
    404: errorResponse,
  },
} as const;

export const submitDailyEntryRouteSchema = {
  tags: ['daily-entries'],
  summary: 'Mark a daily check-in as submitted (idempotent)',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  body: {
    type: ['object', 'null'],
    additionalProperties: false,
    properties: {
      client_mutation_id: uuid,
      base_revision: { type: ['integer', 'null'], minimum: 1 },
    },
  },
  response: {
    200: successResponse,
    401: errorResponse,
    404: errorResponse,
    409: errorResponse,
  },
} as const;

const consentTypeEnum = [
  'share_with_clinician',
  'share_journal_with_clinician',
  'research_participation',
  'data_export',
  'push_notifications',
  'terms_of_service',
  'privacy_policy',
  'journal_sharing',
  'data_research',
  'ai_insights',
  'emergency_contact',
] as const;

export const listConsentRouteSchema = {
  tags: ['consent'],
  summary: 'List latest patient consent records by type',
  security: authHeader,
  response: {
    200: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'consent_type', 'granted', 'granted_at'],
            additionalProperties: true,
            properties: {
              id: uuid,
              consent_type: { type: 'string', enum: consentTypeEnum },
              granted: { type: 'boolean' },
              granted_at: isoDateTime,
              expires_at: { type: ['string', 'null'], format: 'date-time' },
              revoked_at: { type: ['string', 'null'], format: 'date-time' },
            },
          },
        },
      },
    },
    401: errorResponse,
    403: errorResponse,
  },
} as const;

export const updateConsentRouteSchema = {
  tags: ['consent'],
  summary: 'Grant or update a patient consent record',
  security: authHeader,
  body: {
    type: 'object',
    required: ['consent_type', 'granted'],
    additionalProperties: false,
    properties: {
      consent_type: { type: 'string', enum: consentTypeEnum },
      granted: { type: 'boolean' },
    },
  },
  response: {
    201: successResponse,
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
  },
} as const;

export const revokeConsentRouteSchema = {
  tags: ['consent'],
  summary: 'Revoke an app-revocable patient consent type',
  security: authHeader,
  params: {
    type: 'object',
    required: ['type'],
    additionalProperties: false,
    properties: {
      type: {
        type: 'string',
        enum: ['journal_sharing', 'data_research', 'ai_insights', 'emergency_contact'],
      },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
  },
} as const;

const paginationQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    page: { type: 'integer', minimum: 1, default: 1 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
} as const;

const medicationFrequencyEnum = [
  'once_daily_morning',
  'once_daily_evening',
  'once_daily_bedtime',
  'twice_daily',
  'three_times_daily',
  'as_needed',
  'weekly',
  'other',
] as const;

const assessmentScaleEnum = ASSESSMENT_SCALE_VALUES;

const pendingAssessmentItem = {
  type: 'object',
  required: [
    'scale',
    'days_overdue',
    'interval_days',
    'patient_title',
    'patient_description',
    'clinician_label',
    'clinician_description',
    'sensitive_intro',
  ],
  additionalProperties: true,
  properties: {
    scale: { type: 'string', enum: assessmentScaleEnum },
    days_overdue: { type: 'integer', minimum: 0 },
    interval_days: { type: 'integer', minimum: 1 },
    patient_title: { type: 'string' },
    patient_description: { type: 'string' },
    clinician_label: { type: 'string' },
    clinician_description: { type: 'string' },
    sensitive_intro: {
      anyOf: [{ type: 'string' }, { type: 'null' }],
    },
    request_id: { anyOf: [uuid, { type: 'null' }] },
    requested_at: { anyOf: [isoDateTime, { type: 'null' }] },
    requested_by_display: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    clinician_note: { anyOf: [{ type: 'string' }, { type: 'null' }] },
  },
} as const;

const pendingAssessmentsResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'array',
      items: pendingAssessmentItem,
    },
  },
} as const;

export const getPatientMeRouteSchema = {
  tags: ['patients'],
  summary: 'Get the authenticated patient profile',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const updatePatientMeRouteSchema = {
  tags: ['patients'],
  summary: 'Update authenticated patient profile and tracking preferences',
  security: authHeader,
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      preferred_name: { type: 'string', maxLength: 100 },
      timezone: { type: 'string', maxLength: 60 },
      tracking_profile: {
        type: 'object',
        additionalProperties: false,
        properties: {
          bipolar_pole_opt_in: { type: 'boolean' },
          check_in_mode_default: { type: 'string', enum: ['quick', 'full'] },
          am_pm_split_enabled: { type: 'boolean' },
          reminders_paused_until: {
            anyOf: [isoDateTime, { type: 'null' }],
          },
          base_revision: { type: 'integer', minimum: 1 },
        },
      },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
  },
} as const;

export const getPatientAccessLogRouteSchema = {
  tags: ['patients'],
  summary: 'List redacted audit access history for the authenticated patient',
  security: authHeader,
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      page: { type: 'integer', minimum: 1, default: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    },
  },
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const createPatientExportRouteSchema = {
  tags: ['patients'],
  summary: 'Generate a redacted portable patient data export',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const listPatientExportsRouteSchema = {
  tags: ['patients'],
  summary: 'List patient data export requests and statuses',
  security: authHeader,
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      page: { type: 'integer', minimum: 1, default: 1 },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
    },
  },
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const createPatientDeleteRequestRouteSchema = {
  tags: ['patients'],
  summary: 'Initiate in-app account deletion and token purge (App Store 5.1.1)',
  security: authHeader,
  body: {
    type: ['object', 'null'],
    additionalProperties: false,
    properties: {
      reason: { type: ['string', 'null'], maxLength: 500 },
    },
  },
  response: {
    200: successResponse,
    202: successResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const getPatientDeleteRequestRouteSchema = {
  tags: ['patients'],
  summary: 'Get current account deletion request status for the authenticated patient',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const updatePatientIntakeRouteSchema = {
  tags: ['patients'],
  summary: 'Update authenticated patient onboarding intake fields',
  security: authHeader,
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      primary_concern: { type: 'string', maxLength: 500 },
      emergency_contact_name: { type: 'string', maxLength: 200 },
      emergency_contact_phone: { type: 'string', maxLength: 30 },
      emergency_contact_relationship: { type: 'string', maxLength: 100 },
      mark_complete: { type: 'boolean' },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

const addTrackedItemBody = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: uuid,
  },
} as const;

const trackedItemDeleteParams = (name: string) =>
  ({
    type: 'object',
    required: [name],
    additionalProperties: false,
    properties: {
      [name]: uuid,
    },
  }) as const;

const trackedItemMutationResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      additionalProperties: true,
      properties: {
        id: uuid,
        symptom_id: uuid,
        trigger_id: uuid,
        strategy_id: uuid,
        added_at: isoDateTime,
      },
    },
  },
} as const;

const patientSymptomItem = {
  type: 'object',
  required: ['id', 'symptom_id', 'name', 'is_safety_symptom', 'display_order', 'added_at'],
  additionalProperties: true,
  properties: {
    id: uuid,
    symptom_id: uuid,
    name: { type: 'string' },
    is_safety_symptom: { type: 'boolean' },
    display_order: { type: ['integer', 'null'] },
    added_at: isoDateTime,
  },
} as const;

const patientTriggerItem = {
  type: 'object',
  required: ['id', 'trigger_id', 'name', 'display_order', 'added_at'],
  additionalProperties: true,
  properties: {
    id: uuid,
    trigger_id: uuid,
    name: { type: 'string' },
    category: { type: ['string', 'null'] },
    display_order: { type: ['integer', 'null'] },
    added_at: isoDateTime,
  },
} as const;

const patientStrategyItem = {
  type: 'object',
  required: ['id', 'strategy_id', 'name', 'display_order', 'added_at'],
  additionalProperties: true,
  properties: {
    id: uuid,
    strategy_id: uuid,
    name: { type: 'string' },
    category: { type: ['string', 'null'] },
    display_order: { type: ['integer', 'null'] },
    added_at: isoDateTime,
  },
} as const;

const triggerCatalogueItem = {
  type: 'object',
  required: ['trigger_id', 'name'],
  additionalProperties: true,
  properties: {
    trigger_id: uuid,
    name: { type: 'string' },
    category: { type: ['string', 'null'] },
    icon_key: { type: ['string', 'null'] },
  },
} as const;

const symptomCatalogueItem = {
  type: 'object',
  required: ['symptom_id', 'name', 'is_safety_symptom'],
  additionalProperties: true,
  properties: {
    symptom_id: uuid,
    name: { type: 'string' },
    category: { type: ['string', 'null'] },
    icon_key: { type: ['string', 'null'] },
    is_safety_symptom: { type: 'boolean' },
  },
} as const;

const strategyCatalogueItem = {
  type: 'object',
  required: ['strategy_id', 'name', 'has_quality_rating'],
  additionalProperties: true,
  properties: {
    strategy_id: uuid,
    name: { type: 'string' },
    category: { type: ['string', 'null'] },
    icon_key: { type: ['string', 'null'] },
    has_quality_rating: { type: 'boolean' },
  },
} as const;

const arrayDataResponse = (items: object) =>
  ({
    type: 'object',
    required: ['success', 'data'],
    additionalProperties: true,
    properties: {
      success: { type: 'boolean' },
      data: {
        type: 'array',
        items,
      },
    },
  }) as const;

export const listPatientSymptomsRouteSchema = {
  tags: ['patients'],
  summary: 'List authenticated patient tracked symptoms',
  security: authHeader,
  response: {
    200: arrayDataResponse(patientSymptomItem),
    403: errorResponse,
  },
} as const;

export const addPatientSymptomRouteSchema = {
  tags: ['patients'],
  summary: 'Add a symptom to authenticated patient tracking',
  security: authHeader,
  body: addTrackedItemBody,
  response: {
    201: trackedItemMutationResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const deletePatientSymptomRouteSchema = {
  tags: ['patients'],
  summary: 'Remove a symptom from authenticated patient tracking',
  security: authHeader,
  params: trackedItemDeleteParams('symptomId'),
  response: {
    204: { type: 'null' },
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const listPatientTriggersRouteSchema = {
  tags: ['patients'],
  summary: 'List authenticated patient tracked triggers',
  security: authHeader,
  response: {
    200: arrayDataResponse(patientTriggerItem),
    403: errorResponse,
  },
} as const;

export const addPatientTriggerRouteSchema = {
  tags: ['patients'],
  summary: 'Add a trigger to authenticated patient tracking',
  security: authHeader,
  body: addTrackedItemBody,
  response: {
    201: trackedItemMutationResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const deletePatientTriggerRouteSchema = {
  tags: ['patients'],
  summary: 'Remove a trigger from authenticated patient tracking',
  security: authHeader,
  params: trackedItemDeleteParams('triggerId'),
  response: {
    204: { type: 'null' },
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const listPatientStrategiesRouteSchema = {
  tags: ['patients'],
  summary: 'List authenticated patient tracked wellness strategies',
  security: authHeader,
  response: {
    200: arrayDataResponse(patientStrategyItem),
    403: errorResponse,
  },
} as const;

export const addPatientStrategyRouteSchema = {
  tags: ['patients'],
  summary: 'Add a wellness strategy to authenticated patient tracking',
  security: authHeader,
  body: addTrackedItemBody,
  response: {
    201: trackedItemMutationResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const deletePatientStrategyRouteSchema = {
  tags: ['patients'],
  summary: 'Remove a wellness strategy from authenticated patient tracking',
  security: authHeader,
  params: trackedItemDeleteParams('strategyId'),
  response: {
    204: { type: 'null' },
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const listTriggerCatalogueRouteSchema = {
  tags: ['catalogues'],
  summary: 'List trigger catalogue options for the authenticated patient',
  security: authHeader,
  response: {
    200: arrayDataResponse(triggerCatalogueItem),
    403: errorResponse,
  },
} as const;

export const listSymptomCatalogueRouteSchema = {
  tags: ['catalogues'],
  summary: 'List symptom catalogue options for the authenticated patient',
  security: authHeader,
  response: {
    200: arrayDataResponse(symptomCatalogueItem),
    403: errorResponse,
  },
} as const;

export const listStrategyCatalogueRouteSchema = {
  tags: ['catalogues'],
  summary: 'List wellness strategy catalogue options for the authenticated patient',
  security: authHeader,
  response: {
    200: arrayDataResponse(strategyCatalogueItem),
    403: errorResponse,
  },
} as const;

export const createJournalEntryRouteSchema = {
  tags: ['journal'],
  summary: 'Create or upsert today journal entry',
  security: authHeader,
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: {
      title: { type: ['string', 'null'], maxLength: 200 },
      body: { type: 'string', minLength: 1, maxLength: 20000 },
      mood_at_writing: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
      is_shared_with_care_team: { type: 'boolean', default: false },
      tags: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', minLength: 1, maxLength: 50 },
      },
      create_only: { type: 'boolean' },
    },
  },
  response: {
    201: successResponse,
    400: errorResponse,
    401: errorResponse,
    409: errorResponse,
  },
} as const;

export const listJournalEntriesRouteSchema = {
  tags: ['journal'],
  summary: 'List authenticated patient journal entries',
  security: authHeader,
  querystring: paginationQuery,
  response: {
    200: successResponse,
    401: errorResponse,
  },
} as const;

export const getTodayMedicationsRouteSchema = {
  tags: ['medications'],
  summary: "Get today's active medications and adherence status",
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const createMedicationRouteSchema = {
  tags: ['medications'],
  summary: 'Add a patient medication',
  security: authHeader,
  body: {
    type: 'object',
    required: ['medication_name', 'frequency'],
    additionalProperties: false,
    properties: {
      medication_name: { type: 'string', minLength: 1, maxLength: 200 },
      dose: { type: ['number', 'null'], exclusiveMinimum: 0 },
      dose_unit: { type: 'string', maxLength: 20, default: 'mg' },
      frequency: { type: 'string', enum: medicationFrequencyEnum },
      frequency_other: { type: ['string', 'null'], maxLength: 200 },
      instructions: { type: ['string', 'null'], maxLength: 500 },
      prescribed_at: { ...isoDate, nullable: true },
      show_in_app: { type: 'boolean', default: true },
    },
  },
  response: {
    201: successResponse,
    400: errorResponse,
    401: errorResponse,
  },
} as const;

export const logMedicationAdherenceRouteSchema = {
  tags: ['medications'],
  summary: 'Log or upsert patient medication adherence',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  body: {
    type: 'object',
    required: ['taken'],
    additionalProperties: false,
    properties: {
      entry_date: isoDate,
      taken: { type: 'boolean' },
      taken_at: { type: ['string', 'null'], format: 'date-time' },
      notes: { type: ['string', 'null'], maxLength: 500 },
    },
  },
  response: {
    201: successResponse,
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const listMedicationLogsRouteSchema = {
  tags: ['medications'],
  summary: 'List adherence history for a medication',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  querystring: paginationQuery,
  response: {
    200: successResponse,
    400: errorResponse,
    404: errorResponse,
  },
} as const;

// Assessment submissions echo the stored record plus server-side scoring
// verification fields (Phase 0.2 / DG-1). Fastify serializes responses per
// this schema, so the new fields MUST be declared here or they get stripped.
const submitAssessmentSuccessResponse = {
  type: 'object',
  required: ['success', 'data'],
  additionalProperties: true,
  properties: {
    success: { type: 'boolean' },
    data: {
      type: 'object',
      additionalProperties: true,
      properties: {
        id: uuid,
        scale: { type: 'string', enum: assessmentScaleEnum },
        score: { type: 'integer', minimum: 0, maximum: 100 },
        completed_at: isoDateTime,
        loinc_code: { type: ['string', 'null'] },
        /** True when the server recomputed the score from item_responses. */
        score_verified: { type: 'boolean' },
        /** True only when this submission fulfilled the exact pending request shown. */
        request_fulfilled: { type: 'boolean' },
        /** Server-computed severity band; null when unverified. */
        severity_band: { type: ['string', 'null'] },
        /** Server-computed clinical flags; null when unverified. */
        flags: {
          type: ['object', 'null'],
          additionalProperties: true,
          properties: {
            suicidal_ideation_item_positive: { type: 'boolean' },
            positive_screen: { type: 'boolean' },
          },
        },
      },
    },
  },
} as const;

export const submitAssessmentRouteSchema = {
  tags: ['assessments'],
  summary: 'Submit a completed validated assessment scale',
  security: authHeader,
  body: {
    type: 'object',
    required: ['scale', 'score', 'item_responses'],
    additionalProperties: false,
    properties: {
      scale: { type: 'string', enum: assessmentScaleEnum },
      score: { type: 'integer', minimum: 0, maximum: 100 },
      item_responses: {
        type: 'object',
        additionalProperties: { type: 'integer', minimum: 0, maximum: 9 },
      },
      notes: { type: 'string', maxLength: 2000 },
      request_id: uuid,
    },
  },
  response: {
    201: submitAssessmentSuccessResponse,
    400: errorResponse,
    403: errorResponse,
    422: errorResponse,
  },
} as const;

export const submitAssessmentByScaleRouteSchema = {
  tags: ['assessments'],
  summary: 'Submit a completed validated assessment scale using the scale path parameter',
  security: authHeader,
  params: {
    type: 'object',
    required: ['scale'],
    additionalProperties: false,
    properties: {
      scale: { type: 'string', enum: assessmentScaleEnum },
    },
  },
  body: {
    type: 'object',
    required: ['score', 'item_responses'],
    additionalProperties: false,
    properties: {
      score: { type: 'integer', minimum: 0, maximum: 100 },
      item_responses: {
        type: 'object',
        additionalProperties: { type: 'integer', minimum: 0, maximum: 9 },
      },
      notes: { type: 'string', maxLength: 2000 },
      request_id: uuid,
    },
  },
  response: {
    201: submitAssessmentSuccessResponse,
    400: errorResponse,
    403: errorResponse,
    422: errorResponse,
  },
} as const;

export const getPendingAssessmentsRouteSchema = {
  tags: ['assessments'],
  summary: 'List assessment scales due for the authenticated patient',
  security: authHeader,
  response: {
    200: pendingAssessmentsResponse,
    403: errorResponse,
  },
} as const;

const syncCollectionChanges = {
  type: 'object',
  additionalProperties: false,
  properties: {
    created: { type: 'array', items: { type: 'object', additionalProperties: true }, default: [] },
    updated: { type: 'array', items: { type: 'object', additionalProperties: true }, default: [] },
    deleted: { type: 'array', items: { type: 'string' }, default: [] },
  },
} as const;

const nullableDateTimeOrEpoch = {
  anyOf: [{ type: 'string', format: 'date-time' }, { type: 'number' }, { type: 'null' }],
} as const;

const syncDailyEntryRecord = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: uuid,
    server_id: { ...uuid, nullable: true },
    patient_id: uuid,
    entry_date: isoDate,
    mood_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    sleep_hours: { type: ['number', 'null'], minimum: 0, maximum: 24 },
    exercise_minutes: { type: ['integer', 'null'], minimum: 0, maximum: 1440 },
    notes: { type: ['string', 'null'], maxLength: 1000 },
    is_complete: { type: 'boolean' },
    completion_pct: { type: 'integer', minimum: 0, maximum: 100 },
    core_complete: { type: 'boolean' },
    wellness_complete: { type: 'boolean' },
    triggers_complete: { type: 'boolean' },
    symptoms_complete: { type: 'boolean' },
    journal_complete: { type: 'boolean' },
    mania_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    racing_thoughts: { type: ['boolean', 'null'] },
    decreased_sleep_need: { type: ['boolean', 'null'] },
    anxiety_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    somatic_anxiety: { type: ['boolean', 'null'] },
    anhedonia_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    suicidal_ideation: { type: ['integer', 'null'], minimum: 0, maximum: 3 },
    substance_use: {
      type: ['string', 'null'],
      enum: ['none', 'alcohol', 'cannabis', 'other', null],
    },
    substance_quantity: { type: ['integer', 'null'], minimum: 0, maximum: 99 },
    social_score: { type: ['integer', 'null'], minimum: 1, maximum: 5 },
    social_avoidance: { type: ['boolean', 'null'] },
    cognitive_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    brain_fog: { type: ['boolean', 'null'] },
    appetite_score: { type: ['integer', 'null'], minimum: 1, maximum: 5 },
    stress_score: { type: ['integer', 'null'], minimum: 1, maximum: 10 },
    life_event_note: { type: ['string', 'null'], maxLength: 500 },
    submitted_at: { type: ['string', 'null'], format: 'date-time' },
    synced_at: { type: ['number', 'null'] },
    is_dirty: { type: 'boolean' },
    created_at: nullableDateTimeOrEpoch,
    updated_at: nullableDateTimeOrEpoch,
  },
} as const;

const syncDailyEntryCollectionChanges = {
  type: 'object',
  additionalProperties: false,
  properties: {
    created: { type: 'array', items: syncDailyEntryRecord, default: [] },
    updated: { type: 'array', items: syncDailyEntryRecord, default: [] },
    deleted: { type: 'array', items: { type: 'string' }, default: [] },
  },
} as const;

const syncChanges = {
  type: 'object',
  additionalProperties: false,
  properties: {
    daily_entries: syncDailyEntryCollectionChanges,
    daily_entry_triggers: syncCollectionChanges,
    daily_entry_symptoms: syncCollectionChanges,
    daily_entry_strategies: syncCollectionChanges,
    journal_entries: syncCollectionChanges,
    // Catalogue keys must match the WatermelonDB table names the mobile client
    // declares (apps/mobile/db/sync.ts): triggers / symptoms /
    // wellness_strategies. The previous trigger_catalogue / symptom_catalogue
    // keys made the serializer silently strip both catalogues from every pull.
    triggers: syncCollectionChanges,
    symptoms: syncCollectionChanges,
    wellness_strategies: syncCollectionChanges,
    // Secure messaging (schema_version >= 2 clients only)
    message_threads: syncCollectionChanges,
    messages: syncCollectionChanges,
  },
} as const;

export const syncPullRouteSchema = {
  tags: ['sync'],
  summary: 'Pull WatermelonDB-compatible offline changes',
  security: authHeader,
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      last_pulled_at: { type: 'string', pattern: '^\\d+$' },
      // WatermelonDB synchronize() always sends these; omitting them here made
      // AJV (removeAdditional) strip schema_version before the handler could
      // negotiate on it.
      schema_version: { type: 'string', pattern: '^\\d+$' },
      migration: { type: 'string' },
    },
  },
  response: {
    200: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          required: ['changes', 'timestamp'],
          additionalProperties: false,
          properties: {
            changes: syncChanges,
            timestamp: { type: 'number' },
          },
        },
      },
    },
    403: errorResponse,
  },
} as const;

export const syncPushRouteSchema = {
  tags: ['sync'],
  summary: 'Push WatermelonDB-compatible offline changes',
  security: authHeader,
  body: {
    type: 'object',
    required: ['changes'],
    additionalProperties: false,
    properties: {
      changes: {
        type: 'object',
        additionalProperties: false,
        properties: {
          daily_entries: syncDailyEntryCollectionChanges,
          daily_entry_triggers: syncCollectionChanges,
          daily_entry_symptoms: syncCollectionChanges,
          daily_entry_strategies: syncCollectionChanges,
          journal_entries: syncCollectionChanges,
          // Secure messaging (schema_version >= 2 clients only)
          message_threads: syncCollectionChanges,
          messages: syncCollectionChanges,
        },
      },
      last_pulled_at: { type: 'number' },
    },
  },
  response: {
    // The push handler replies { success: true } with no data payload;
    // successResponse's required `data` made the serializer 500 on every push.
    200: {
      type: 'object',
      required: ['success'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
      },
    },
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const getSafetyResourcesRouteSchema = {
  tags: ['safety'],
  summary: 'Get public crisis and safety resources',
  response: {
    200: successResponse,
  },
} as const;

export const getMySafetyPlanRouteSchema = {
  tags: ['safety'],
  summary: 'Get authenticated patient safety plan',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
    404: errorResponse,
  },
} as const;

export const signMySafetyPlanRouteSchema = {
  tags: ['safety'],
  summary: 'Acknowledge authenticated patient safety plan (revision-checked)',
  security: authHeader,
  body: {
    type: ['object', 'null'],
    additionalProperties: false,
    properties: {
      plan_id: uuid,
      updated_at: isoDateTime,
    },
  },
  response: {
    200: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          required: ['signed_at'],
          additionalProperties: true,
          properties: {
            plan_id: uuid,
            updated_at: isoDateTime,
            signed_at: isoDateTime,
          },
        },
      },
    },
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
  },
} as const;

export const getNotificationPrefsRouteSchema = {
  tags: ['notifications'],
  summary: 'Get authenticated patient notification preferences',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const updateNotificationPrefsRouteSchema = {
  tags: ['notifications'],
  summary: 'Update authenticated patient notification preferences and push token',
  security: authHeader,
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      daily_reminder_enabled: { type: 'boolean' },
      daily_reminder_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
      medication_reminder_enabled: { type: 'boolean' },
      streak_notifications: { type: 'boolean' },
      appointment_reminders: { type: 'boolean' },
      push_token: { type: ['string', 'null'], maxLength: 512 },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const registerPushTokenRouteSchema = {
  tags: ['notifications'],
  summary: 'Register or replace the authenticated patient push token',
  security: authHeader,
  body: {
    type: 'object',
    required: ['push_token'],
    additionalProperties: false,
    properties: {
      push_token: { type: 'string', minLength: 1, maxLength: 512 },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const getJournalEntryRouteSchema = {
  tags: ['journal'],
  summary: 'Get a single journal entry',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  response: {
    200: successResponse,
    401: errorResponse,
    404: errorResponse,
  },
} as const;

export const updateJournalEntryRouteSchema = {
  tags: ['journal'],
  summary: 'Update a patient journal entry body or sharing state',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      body: { type: 'string', minLength: 1, maxLength: 10000 },
      is_shared_with_care_team: { type: 'boolean' },
      expected_updated_at: isoDateTime,
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    401: errorResponse,
    404: errorResponse,
    409: errorResponse,
  },
} as const;

export const shareJournalEntryRouteSchema = {
  tags: ['journal'],
  summary: 'Toggle care-team sharing for a journal entry',
  security: authHeader,
  params: {
    type: 'object',
    required: ['id'],
    additionalProperties: false,
    properties: { id: uuid },
  },
  body: {
    type: 'object',
    required: ['shared'],
    additionalProperties: false,
    properties: {
      shared: { type: 'boolean' },
      expected_updated_at: isoDateTime,
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    401: errorResponse,
    404: errorResponse,
    409: errorResponse,
  },
} as const;

export const getPreVisitCurrentRouteSchema = {
  tags: ['pre-visit'],
  summary: 'Get patient 14-day Pre-Visit Story digest and editable agenda',
  security: authHeader,
  response: {
    200: successResponse,
    403: errorResponse,
  },
} as const;

export const updatePreVisitAgendaRouteSchema = {
  tags: ['pre-visit'],
  summary: 'Update and optionally share the patient Pre-Visit Story agenda',
  security: authHeader,
  body: {
    type: 'object',
    required: ['items'],
    additionalProperties: false,
    properties: {
      items: {
        type: 'array',
        maxItems: 20,
        items: {
          type: 'object',
          required: ['id', 'text', 'included'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 64 },
            text: { type: 'string', minLength: 1, maxLength: 240 },
            included: { type: 'boolean' },
            source: { type: 'string', enum: ['auto', 'patient'] },
          },
        },
      },
      shared_with_care_team: { type: 'boolean' },
      base_revision: { type: 'integer', minimum: 0 },
    },
  },
  response: {
    200: successResponse,
    400: errorResponse,
    403: errorResponse,
    409: errorResponse,
  },
} as const;

export const recordStickinessEventRouteSchema = {
  tags: ['metrics'],
  summary: 'Record a zero-PHI patient product stickiness event',
  security: authHeader,
  body: {
    type: 'object',
    required: ['event_type'],
    // Keep additionalProperties: true in Fastify's AJV layer so unknown/PHI
    // keys are not silently stripped before Zod's .strict() rejects them (422).
    additionalProperties: true,
    properties: {
      event_type: {
        type: 'string',
        enum: [
          'check_in_completed',
          'heavy_day_completed',
          'bad_day_returned',
          'pre_visit_shared',
          'micro_sanctuary_used',
          'reminder_muted',
          'reminder_auto_tapered',
        ],
      },
      check_in_mode: { type: 'string', enum: ['heavy_day', 'quick', 'full'] },
      duration_ms: { type: 'integer', minimum: 0, maximum: 600000 },
    },
  },
  response: {
    202: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          required: ['recorded'],
          additionalProperties: false,
          properties: {
            recorded: { type: 'boolean' },
          },
        },
      },
    },
    400: errorResponse,
    403: errorResponse,
    422: errorResponse,
  },
} as const;

const passiveHealthSnapshotSchema = {
  type: 'object',
  required: ['snapshot_date', 'source'],
  additionalProperties: false,
  properties: {
    snapshot_date: isoDate,
    source: { type: 'string', enum: ['healthkit', 'health_connect', 'manual'] },
    step_count: { type: ['integer', 'null'], minimum: 0 },
    active_calories: { type: ['integer', 'null'], minimum: 0 },
    resting_hr: { type: ['integer', 'null'], minimum: 20, maximum: 300 },
    hrv_ms: { type: ['number', 'null'], minimum: 0 },
    sleep_hours: { type: ['number', 'null'], minimum: 0, maximum: 24 },
    sleep_deep_pct: { type: ['number', 'null'], minimum: 0, maximum: 100 },
    sleep_rem_pct: { type: ['number', 'null'], minimum: 0, maximum: 100 },
    o2_saturation: { type: ['number', 'null'], minimum: 50, maximum: 100 },
  },
} as const;

export const syncHealthDataRouteSchema = {
  tags: ['health-data'],
  summary: 'Batch upsert opt-in passive health snapshots (HealthKit / Health Connect)',
  security: authHeader,
  body: {
    type: 'object',
    required: ['snapshots'],
    additionalProperties: false,
    properties: {
      snapshots: {
        type: 'array',
        minItems: 1,
        maxItems: 60,
        items: passiveHealthSnapshotSchema,
      },
    },
  },
  response: {
    200: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          required: ['synced'],
          additionalProperties: false,
          properties: {
            synced: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    400: errorResponse,
    403: errorResponse,
  },
} as const;

export const getHealthDataMeRouteSchema = {
  tags: ['health-data'],
  summary: 'Get last 30 patient-local days of passive health snapshots',
  security: authHeader,
  response: {
    200: {
      type: 'object',
      required: ['success', 'data'],
      additionalProperties: true,
      properties: {
        success: { type: 'boolean' },
        data: {
          type: 'object',
          required: ['snapshots'],
          additionalProperties: false,
          properties: {
            snapshots: {
              type: 'array',
              items: passiveHealthSnapshotSchema,
            },
          },
        },
      },
    },
    403: errorResponse,
  },
} as const;
