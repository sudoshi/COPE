// =============================================================================
// COPE — Reference clinical cases: definition types
//
// A case is authored as a compact clinical script (phases, scored instruments,
// notes) and expanded deterministically into database rows by generate.ts.
// `day` is always an offset from the anchor date: 0 = today, -30 = thirty days
// ago, +7 = a week from now.
// =============================================================================

export type ClinicianKey = 'kim' | 'zhang' | 'johnson' | 'torres' | 'walsh' | 'okafor' | 'patel';

export type Scale = 'PHQ-9' | 'GAD-7' | 'ASRM' | 'ISI' | 'C-SSRS' | 'WHODAS';

export type RiskBand = 'low' | 'moderate' | 'high' | 'critical';

/** A constant level, or [start, end] interpolated linearly across the phase. */
export type Level = number | readonly [number, number];

export interface Phase {
  readonly fromDay: number;
  /** Inclusive. The last phase of a case must end at day 0. */
  readonly toDay: number;
  readonly label: string;
  /** Probability that the patient checks in on a given day. */
  readonly checkInRate: Level;
  /** 1–10, higher is better. */
  readonly mood: Level;
  readonly coping: Level;
  readonly energy: Level;
  readonly cognitive: Level;
  /** 1–10, higher is worse. */
  readonly anxiety: Level;
  readonly stress: Level;
  readonly anhedonia: Level;
  /** 1–10, higher is worse. Omit for patients without a bipolar-spectrum picture. */
  readonly mania?: Level;
  /** 1–5, higher is more connected. */
  readonly social: Level;
  /** 1–5, 3 is usual appetite. */
  readonly appetite: Level;
  readonly sleepHours: Level;
  /** 1–10. */
  readonly sleepQuality: Level;
  readonly sleepWakeups?: Level;
  readonly sleepOnsetMins?: Level;
  readonly exerciseRate?: Level;
  readonly substance?: {
    readonly kind: 'alcohol' | 'cannabis' | 'other';
    readonly rate: Level;
    readonly quantity: readonly [number, number];
  };
  /** Symptom catalogue names with the chance of being logged on a check-in day. */
  readonly symptoms?: readonly { readonly name: string; readonly rate: number; readonly intensity: readonly [number, number] }[];
  readonly triggers?: readonly { readonly name: string; readonly rate: number; readonly severity: readonly [number, number] }[];
}

export interface CaseMedication {
  readonly key: string;
  readonly name: string;
  readonly rxnorm?: string;
  readonly dose: number;
  readonly unit: string;
  readonly frequency:
    | 'once_daily_morning' | 'once_daily_evening' | 'once_daily_bedtime'
    | 'twice_daily' | 'three_times_daily' | 'as_needed' | 'weekly' | 'other';
  readonly instructions?: string;
  readonly startDay: number;
  readonly stopDay?: number;
  readonly stopReason?: string;
  readonly prescriber: ClinicianKey;
  /** Chance a dose is logged as taken; later steps override earlier ones. */
  readonly adherence: readonly { readonly fromDay: number; readonly p: number }[];
  /** False for medicines managed elsewhere that the patient does not log. */
  readonly logged?: boolean;
}

export interface CaseAssessment {
  readonly day: number;
  readonly scale: Scale;
  readonly score: number;
  /** Zero-based item index to value, for items that must hold a specific answer. */
  readonly fixedItems?: Readonly<Record<number, number>>;
  readonly note?: string;
}

export interface CaseNote {
  readonly day: number;
  readonly author: ClinicianKey;
  readonly type: 'observation' | 'intervention' | 'appointment_summary' | 'risk_assessment' | 'handover' | 'custom';
  readonly body: string;
  readonly isPrivate?: boolean;
}

export interface CaseAppointment {
  readonly day: number;
  /** Local hour of day, 8–17. */
  readonly hour: number;
  readonly clinician: ClinicianKey;
  readonly type: 'initial_assessment' | 'review' | 'crisis' | 'medication_review' | 'therapy' | 'group' | 'telehealth' | 'other';
  readonly status: 'scheduled' | 'confirmed' | 'attended' | 'dna' | 'cancelled' | 'rescheduled';
  readonly minutes: number;
  readonly notes?: string;
}

export interface CaseAlert {
  readonly day: number;
  readonly type: 'missed_checkin' | 'mood_decline' | 'med_nonadherence' | 'symptom_emergence' | 'risk_level_change' | 'custom';
  readonly severity: 'info' | 'warning' | 'critical';
  readonly title: string;
  readonly body: string;
}

export interface CaseSafetyPlan {
  readonly day: number;
  readonly completedBy: ClinicianKey;
  readonly warningSigns: readonly string[];
  readonly internalCoping: readonly string[];
  readonly socialDistractions: readonly { readonly name: string; readonly detail: string }[];
  readonly supportContacts: readonly { readonly name: string; readonly relationship: string; readonly phone: string }[];
  readonly professionalName: string;
  readonly professionalPhone: string;
  readonly professionalAgency: string;
  readonly erAddress: string;
  readonly meansRestriction: string;
  readonly emergencySteps: string;
  readonly reasonsForLiving: readonly string[];
}

export interface DemoCase {
  readonly key: string;
  readonly mrn: string;
  readonly setting: 'Specialty outpatient psychiatry' | 'Collaborative care in primary care' | 'Coordinated specialty care';
  readonly headline: string;
  /** Plan capabilities this case exercises, for reviewers and E2E authors. */
  readonly demonstrates: readonly string[];
  /** Case narrative in Markdown paragraphs. */
  readonly narrative: string;
  /** What a clinician reviewing this chart today should notice and do. */
  readonly todaysQuestion: string;
  readonly patient: {
    readonly firstName: string;
    readonly lastName: string;
    readonly preferredName?: string;
    readonly dateOfBirth: string;
    readonly gender: 'male' | 'female' | 'non_binary';
    readonly phone: string;
    readonly status: 'active' | 'crisis';
    readonly riskLevel: RiskBand;
    readonly riskScore: number;
    readonly primaryIcd10: string;
    readonly primaryConcern: string;
    readonly emergencyContact: { readonly name: string; readonly phone: string; readonly relationship: string };
    readonly bipolarPoleCarePlan?: boolean;
    readonly platform: 'ios' | 'android';
  };
  readonly careTeam: readonly { readonly clinician: ClinicianKey; readonly role: 'primary' | 'secondary' | 'covering' | 'supervisor' }[];
  readonly diagnoses: readonly {
    readonly icd10: string;
    readonly description: string;
    readonly primary: boolean;
    readonly day: number;
    readonly by: ClinicianKey;
    readonly notes?: string;
  }[];
  readonly medications: readonly CaseMedication[];
  readonly phases: readonly Phase[];
  readonly assessments: readonly CaseAssessment[];
  readonly notes: readonly CaseNote[];
  readonly journal: readonly { readonly day: number; readonly body: string; readonly shared: boolean }[];
  readonly appointments: readonly CaseAppointment[];
  /** Short patient-entered life events attached to that day's check-in. */
  readonly lifeEvents: readonly { readonly day: number; readonly note: string }[];
  /** Daily-entry suicidal-ideation answers (0–3) on specific days. */
  readonly suicidalIdeation?: readonly { readonly day: number; readonly level: 1 | 2 | 3 }[];
  readonly alerts: readonly CaseAlert[];
  /** Alerts older than this many days are acknowledged by the primary clinician. */
  readonly acknowledgeAlertsOlderThanDays: number;
  readonly riskHistory: readonly { readonly day: number; readonly score: number; readonly band: RiskBand; readonly drivers: readonly string[] }[];
  readonly safetyPlan?: CaseSafetyPlan;
  readonly agenda?: readonly string[];
}
