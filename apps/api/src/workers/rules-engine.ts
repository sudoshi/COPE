// =============================================================================
// COPE API — Rules Engine (BullMQ)
// Implements RULE-001 through RULE-008.
//
// ⚠  CLINICAL ADVISORY: All numeric thresholds here are provisional defaults.
//    They MUST be reviewed and signed off by a licensed mental health clinician
//    before any pilot deployment. See DECISIONS.md OQ-004.
//
// Job flow:
//   API route (daily entry submit) → rulesQueue.add() → Worker.process()
//   Nightly batch → rulesQueue.add() for every active patient → Worker.process()
// =============================================================================

import { Worker } from 'bullmq';
import { ALERT_RULE_KEYS, ALERT_THRESHOLDS, type AlertRuleKey } from '@cope/shared';
import { sql } from '@cope/db';
import { config } from '../config.js';
import { publishAlert } from '../plugins/websocket.js';
import { generateCompletion } from '../services/llmClient.js';
import { detectCrisisLanguage } from '../services/crisis-language.js';
import {
  INSTRUCTION_HIERARCHY_PREAMBLE,
  JournalSentimentSchema,
  sanitizeUntrustedText,
  validateLlmJson,
  wrapUntrusted,
  type JournalSentimentAnalysis,
} from '../services/prompt-security.js';
import { createQueue } from './queue-factory.js';

// ---------------------------------------------------------------------------
// Queue — exported so API routes can enqueue jobs
// ---------------------------------------------------------------------------

export const RULES_QUEUE_NAME = 'cope-rules';

export const connection = {
  host: new URL(config.redisUrl).hostname,
  port: Number(new URL(config.redisUrl).port || 6379),
};

export const rulesQueue = createQueue<RulesJobData>(RULES_QUEUE_NAME, {
  connection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

export interface RulesJobData {
  patientId: string;
  orgId: string;
  entryDate: string; // ISO 8601 date YYYY-MM-DD
  triggeredBy: 'daily_entry' | 'nightly_batch';
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AlertCandidate {
  ruleKey: AlertRuleKey;
  severity: AlertSeverity;
  title: string;
  detail: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Deduplication: upsert clinical_alert only if no open alert exists for this rule
// Returns the new alertId, or null if suppressed as duplicate
// ---------------------------------------------------------------------------

// Maps rule keys to clinical_alerts.alert_type constraint values
const RULE_KEY_TO_ALERT_TYPE: Record<string, string> = {
  'RULE-001': 'mood_decline',
  'RULE-002': 'missed_checkin',
  'RULE-003': 'trigger_escalation',
  'RULE-004': 'safety_flag',
  'RULE-005': 'med_nonadherence',
  'RULE-006': 'custom',
  'RULE-007': 'custom',
  'RULE-008': 'custom',
};

export async function upsertAlert(
  patientId: string,
  orgId: string,
  candidate: AlertCandidate,
): Promise<string | null> {
  const [existing] = await sql<{ id: string }[]>`
    SELECT id FROM clinical_alerts
    WHERE patient_id    = ${patientId}
      AND rule_key      = ${candidate.ruleKey}
      AND auto_resolved = FALSE
      AND acknowledged_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
  `;

  if (existing) return null; // already open — suppress

  const alertType = RULE_KEY_TO_ALERT_TYPE[candidate.ruleKey] ?? 'custom';

  const [alert] = await sql<{ id: string }[]>`
    INSERT INTO clinical_alerts
      (patient_id, organisation_id, alert_type, rule_key, severity, title, body, rule_context)
    VALUES (
      ${patientId}, ${orgId}::UUID,
      ${alertType}, ${candidate.ruleKey},
      ${candidate.severity}, ${candidate.title},
      ${candidate.title},
      ${JSON.stringify(candidate.detail)}::TEXT::JSONB
    )
    RETURNING id
  `;

  return alert?.id ?? null;
}

// ===========================================================================
// RULE-001 — Mood decline
// 7-day rolling average drops WARNING_DELTA below 28-day baseline → WARNING
// 7-day rolling average drops CRITICAL_DELTA below 28-day baseline → CRITICAL
// ===========================================================================

export async function evaluateMoodDecline(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const [row] = await sql<{ avg_7d: string | null; avg_28d: string | null }[]>`
    SELECT
      AVG(mood) FILTER (
        WHERE entry_date > (${entryDate}::date - INTERVAL '7 days')
      )::numeric(4,2) AS avg_7d,
      AVG(mood) FILTER (
        WHERE entry_date > (${entryDate}::date - INTERVAL '28 days')
      )::numeric(4,2) AS avg_28d
    FROM daily_entries
    WHERE patient_id  = ${patientId}
      AND entry_date <= ${entryDate}::date
      AND mood IS NOT NULL
  `;

  if (!row || row.avg_7d === null || row.avg_28d === null) return null;

  const avg7 = Number(row.avg_7d);
  const avg28 = Number(row.avg_28d);
  const delta = avg28 - avg7; // positive means decline

  if (delta >= ALERT_THRESHOLDS.MOOD_DECLINE_CRITICAL_DELTA) {
    return {
      ruleKey: ALERT_RULE_KEYS.MOOD_DECLINE,
      severity: 'critical',
      title: 'Significant mood decline detected',
      detail: { avg_7d: avg7, avg_28d: avg28, delta },
    };
  }
  if (delta >= ALERT_THRESHOLDS.MOOD_DECLINE_WARNING_DELTA) {
    return {
      ruleKey: ALERT_RULE_KEYS.MOOD_DECLINE,
      severity: 'warning',
      title: 'Mood decline detected',
      detail: { avg_7d: avg7, avg_28d: avg28, delta },
    };
  }
  return null;
}

// ===========================================================================
// RULE-002 — Missed check-in
// Counts consecutive days without a *submitted* daily entry up to entryDate.
// >=CRITICAL_DAYS → CRITICAL, >=WARNING_DAYS → WARNING
// ===========================================================================

export async function evaluateMissedCheckIn(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  // Walk back from yesterday; count days until we hit a submitted entry
  const [row] = await sql<{ consecutive_missed: number }[]>`
    WITH RECURSIVE counter AS (
      SELECT
        ${entryDate}::date - 1 AS check_date,
        0 AS missed
      UNION ALL
      SELECT
        c.check_date - 1,
        c.missed + 1
      FROM counter c
      WHERE c.missed < 14  -- cap at 14 to avoid runaway
        AND NOT EXISTS (
          SELECT 1 FROM daily_entries de
          WHERE de.patient_id   = ${patientId}
            AND de.entry_date   = c.check_date
            AND de.submitted_at IS NOT NULL
        )
    )
    SELECT MAX(missed)::int AS consecutive_missed FROM counter
  `;

  const missed = row?.consecutive_missed ?? 0;

  if (missed >= ALERT_THRESHOLDS.MISSED_CHECK_IN_CRITICAL_DAYS) {
    return {
      ruleKey: ALERT_RULE_KEYS.MISSED_CHECK_IN,
      severity: 'critical',
      title: `${missed} consecutive missed check-ins`,
      detail: { consecutive_missed: missed, as_of: entryDate },
    };
  }
  if (missed >= ALERT_THRESHOLDS.MISSED_CHECK_IN_WARNING_DAYS) {
    return {
      ruleKey: ALERT_RULE_KEYS.MISSED_CHECK_IN,
      severity: 'warning',
      title: `${missed} consecutive missed check-ins`,
      detail: { consecutive_missed: missed, as_of: entryDate },
    };
  }
  return null;
}

// ===========================================================================
// RULE-003 — Trigger escalation
// Any trigger rated >= TRIGGER_ESCALATION_SEVERITY for >= TRIGGER_ESCALATION_DAYS
// consecutive days → WARNING
// ===========================================================================

export async function evaluateTriggerEscalation(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const { TRIGGER_ESCALATION_SEVERITY, TRIGGER_ESCALATION_DAYS } = ALERT_THRESHOLDS;

  const rows = await sql<{ trigger_id: string; trigger_name: string; high_days: number }[]>`
    SELECT
      tl.trigger_id,
      MAX(tc.name)  AS trigger_name,
      COUNT(DISTINCT tl.entry_date)::int AS high_days
    FROM trigger_logs tl
    JOIN trigger_catalogue tc ON tc.id = tl.trigger_id
    WHERE tl.patient_id  = ${patientId}
      AND tl.entry_date  > ${entryDate}::date - INTERVAL '${sql.unsafe(String(TRIGGER_ESCALATION_DAYS))} days'
      AND tl.entry_date <= ${entryDate}::date
      AND tl.severity   >= ${TRIGGER_ESCALATION_SEVERITY}
    GROUP BY tl.trigger_id
    HAVING COUNT(DISTINCT tl.entry_date) >= ${TRIGGER_ESCALATION_DAYS}
    LIMIT 1
  `;

  if (rows.length === 0) return null;

  const top = rows[0]!;
  return {
    ruleKey: ALERT_RULE_KEYS.TRIGGER_ESCALATION,
    severity: 'warning',
    title: `High-severity trigger for ${top.high_days} days: ${top.trigger_name}`,
    detail: {
      trigger_id: top.trigger_id,
      trigger_name: top.trigger_name,
      high_days: top.high_days,
      threshold_severity: TRIGGER_ESCALATION_SEVERITY,
    },
  };
}

// ===========================================================================
// RULE-004 — Safety symptom
// DB trigger handle_safety_symptom() already created the clinical_alert + safety_event.
// This rule verifies the alert exists and publishes it over WebSocket immediately
// so clinicians receive real-time notification.
// ===========================================================================

export async function evaluateSafetySymptom(
  patientId: string,
  orgId: string,
  entryDate: string,
): Promise<void> {
  // patients.timezone is free-form (settable via PATCH /patients/me); an
  // unrecognized value would make AT TIME ZONE throw and abort this query.
  // Joining pg_timezone_names validates the value so junk falls back to the
  // default instead of throwing.
  const [alertRow] = await sql<{ id: string; title: string }[]>`
    SELECT id, title
    FROM clinical_alerts
    WHERE patient_id = ${patientId}
      AND severity   = 'critical'
      AND rule_key   = ${ALERT_RULE_KEYS.SAFETY_SYMPTOM}
      AND DATE(created_at AT TIME ZONE COALESCE(
            (SELECT p.timezone
             FROM patients p
             JOIN pg_timezone_names tz ON tz.name = p.timezone
             WHERE p.id = ${patientId}),
            'America/New_York'
          )) = ${entryDate}::date
    ORDER BY created_at DESC
    LIMIT 1
  `;

  if (alertRow) {
    await publishAlert(patientId, orgId, {
      alertId: alertRow.id,
      severity: 'critical',
      title: alertRow.title,
      ruleKey: ALERT_RULE_KEYS.SAFETY_SYMPTOM,
      patientId,
    });
  }
}

// ===========================================================================
// RULE-005 — Medication adherence
// Any active medication logged as NOT taken for >= 3 days → WARNING
// Uses patient_medications + medication_adherence_logs (corrected table names)
// ===========================================================================

export async function evaluateMedicationAdherence(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const MISSED_THRESHOLD = ALERT_THRESHOLDS.MED_NONADHERENCE_MISSED_DAYS;

  const [row] = await sql<{ missed_days: number; med_name: string | null }[]>`
    SELECT
      COUNT(DISTINCT mal.entry_date)::int AS missed_days,
      MAX(pm.medication_name)             AS med_name
    FROM medication_adherence_logs mal
    JOIN patient_medications pm ON pm.id = mal.patient_medication_id
    WHERE pm.patient_id       = ${patientId}
      AND pm.discontinued_at IS NULL
      AND pm.show_in_app      = TRUE
      AND mal.entry_date      > ${entryDate}::date - INTERVAL '${sql.unsafe(String(MISSED_THRESHOLD + 1))} days'
      AND mal.entry_date     <= ${entryDate}::date
      AND mal.taken           = FALSE
  `;

  if ((row?.missed_days ?? 0) >= MISSED_THRESHOLD) {
    return {
      ruleKey: ALERT_RULE_KEYS.MEDICATION_ADHERENCE,
      severity: 'warning',
      title: `Medication not taken for ${row!.missed_days} days`,
      detail: { missed_days: row!.missed_days, med_name: row!.med_name },
    };
  }
  return null;
}

// ===========================================================================
// RULE-006 — Sleep disruption
// Average sleep < 5 h for >= 5 consecutive days → WARNING
// ===========================================================================

export async function evaluateSleepDisruption(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const LOOKBACK_DAYS = ALERT_THRESHOLDS.SLEEP_DISRUPTION_DAYS;
  const MIN_HOURS = ALERT_THRESHOLDS.SLEEP_DISRUPTION_MIN_HOURS;

  const [row] = await sql<{ poor_days: number; avg_hours: string | null }[]>`
    SELECT
      COUNT(*)::int                               AS poor_days,
      AVG(sl.hours + sl.minutes / 60.0)::numeric(4,2) AS avg_hours
    FROM sleep_logs sl
    WHERE sl.patient_id  = ${patientId}
      AND sl.entry_date  > ${entryDate}::date - INTERVAL '${sql.unsafe(String(LOOKBACK_DAYS))} days'
      AND sl.entry_date <= ${entryDate}::date
      AND (sl.hours + sl.minutes / 60.0) < ${MIN_HOURS}
  `;

  if ((row?.poor_days ?? 0) >= LOOKBACK_DAYS) {
    return {
      ruleKey: ALERT_RULE_KEYS.SLEEP_DISRUPTION,
      severity: 'warning',
      title: `Poor sleep for ${LOOKBACK_DAYS} consecutive days`,
      detail: { poor_days: row!.poor_days, avg_hours: Number(row!.avg_hours), threshold_hours: MIN_HOURS },
    };
  }
  return null;
}

// ===========================================================================
// RULE-007 — Exercise decline
// No exercise logged across >= 7 submitted entries → INFO
// ===========================================================================

export async function evaluateExerciseDecline(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const LOOKBACK_DAYS = ALERT_THRESHOLDS.EXERCISE_INACTIVITY_DAYS;

  const [row] = await sql<{ inactive_days: number }[]>`
    SELECT COUNT(*)::int AS inactive_days
    FROM daily_entries de
    LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
    WHERE de.patient_id   = ${patientId}
      AND de.entry_date   > ${entryDate}::date - INTERVAL '${sql.unsafe(String(LOOKBACK_DAYS))} days'
      AND de.entry_date  <= ${entryDate}::date
      AND de.submitted_at IS NOT NULL
      AND (el.duration_minutes IS NULL OR el.duration_minutes = 0)
  `;

  if ((row?.inactive_days ?? 0) >= LOOKBACK_DAYS) {
    return {
      ruleKey: ALERT_RULE_KEYS.EXERCISE_DECLINE,
      severity: 'info',
      title: `No exercise logged in ${LOOKBACK_DAYS} days`,
      detail: { inactive_days: row!.inactive_days },
    };
  }
  return null;
}

// ===========================================================================
// RULE-008 — Journal sentiment (deterministic crisis screen + gated LLM pass)
//
// The deterministic crisis-language screen (detectCrisisLanguage) is a local
// regex pass — no LLM call, no PHI egress, no BAA involved — so it runs
// UNCONDITIONALLY: journal fetch + sanitize + screen happen before any AI
// compliance gate. Crisis language in a journal must produce a critical alert
// even with AI insights disabled (detail.detection_source: 'deterministic').
//
// ONLY the secondary LLM nuance pass is compliance-gated: it requires
// AI_INSIGHTS_ENABLED=true and, for the anthropic provider, a signed BAA
// (ANTHROPIC_BAA_SIGNED=true); local ollama inference needs no BAA.
//
// Hardened (Phase 1.3 / R5):
//   1. Deterministic crisis-language guardrail runs BEFORE any LLM call, so
//      the crisis pathway never depends on LLM availability, honesty, or the
//      AI compliance gates.
//   2. Journal text is sanitized + wrapped in a structural untrusted block
//      under an instruction-hierarchy preamble (prompt-injection defense).
//   3. LLM output is schema-validated (validateLlmJson) — malformed or
//      hijacked responses are discarded, never partially trusted.
// ===========================================================================

// Sanitization ceiling for the combined journal text: 3 entries at
// JOURNAL_BODY_MAX_CHARS (10,000, enforced by CreateJournalEntrySchema in
// @cope/shared) plus two 9-char '\n\n---\n\n' separators = 30,018 chars, so
// 32,000 covers the maximum with headroom. Passing this EXPLICITLY matters:
// the sanitizer's 8,000-char default would silently truncate everything past
// the first entry BEFORE the deterministic crisis screen and the LLM prompt —
// crisis language in an older entry (or deep in a long one) would never be
// seen by either detection path.
const JOURNAL_TEXT_MAX_CHARS = 32_000;

// The four sentiment values the RULE-008 prompt requests. JournalSentimentSchema
// deliberately accepts any short string so a crisis flag the LLM set is never
// discarded over an off-enum sentiment like "very concerning" — we normalize
// here instead. crisis_indicators alone drives the critical path regardless
// of what sentiment normalizes to.
const KNOWN_SENTIMENTS = ['positive', 'neutral', 'negative', 'concerning'] as const;
type KnownSentiment = (typeof KNOWN_SENTIMENTS)[number];

export function normalizeSentiment(raw: string): KnownSentiment {
  const lowered = raw.trim().toLowerCase();
  const exact = KNOWN_SENTIMENTS.find((s) => s === lowered);
  if (exact) return exact;
  return lowered.includes('concern') ? 'concerning' : 'neutral';
}

export async function evaluateJournalSentiment(
  patientId: string,
  _orgId: string,
  entryDate: string,
): Promise<AlertCandidate | null> {
  const entries = await sql<{ body: string }[]>`
    SELECT je.body
    FROM journal_entries je
    JOIN daily_entries de ON de.id = je.daily_entry_id
    WHERE de.patient_id  = ${patientId}
      AND de.entry_date <= ${entryDate}::date
    ORDER BY de.entry_date DESC
    LIMIT 3
  `;

  if (entries.length === 0) return null;

  const combinedText = entries.map((e) => e.body).join('\n\n---\n\n');

  // -- Deterministic crisis guardrail (always on, pre-LLM) --------------------
  // Explicit crisis language escalates immediately to the human alert pathway.
  // This screen is local regex — it runs regardless of the AI compliance gates
  // below. Screening the sanitized text also catches smart-quote phrasing
  // ("don’t") and zero-width-obfuscated wording the raw regexes would miss.
  // The explicit maxLength (see JOURNAL_TEXT_MAX_CHARS) keeps the WHOLE
  // combined text in scope — never rely on the sanitizer's 8,000-char default.
  const screen = detectCrisisLanguage(
    sanitizeUntrustedText(combinedText, { maxLength: JOURNAL_TEXT_MAX_CHARS }),
  );
  if (screen.detected) {
    return {
      ruleKey: ALERT_RULE_KEYS.JOURNAL_SENTIMENT,
      severity: 'critical',
      title: 'Journal: crisis indicators detected',
      detail: { detection_source: 'deterministic', categories: screen.categories },
    };
  }

  // -- Compliance gates — apply ONLY to the LLM pass below --------------------
  if (!config.aiInsightsEnabled) return null;
  if (config.aiProvider !== 'ollama' && !config.anthropicBaaSigned) return null;

  // -- Secondary LLM pass (nuance detection, injection-hardened) -------------
  let analysis: JournalSentimentAnalysis | null;
  try {
    const result = await generateCompletion(
      `${INSTRUCTION_HIERARCHY_PREAMBLE}

You are a mental health clinical assistant. Analyze the journal entries inside the untrusted block below (most recent first) and respond ONLY with valid JSON (no markdown, no explanation).

${wrapUntrusted(combinedText, 'journal_entries', { maxLength: JOURNAL_TEXT_MAX_CHARS })}

Respond with:
{
  "sentiment": "positive" | "neutral" | "negative" | "concerning",
  "crisis_indicators": true | false,
  "summary": "<clinical one-sentence summary, max 20 words>"
}

"concerning" = hopelessness, worthlessness, or passive SI language.
"crisis_indicators" = true ONLY for explicit active suicidal ideation.`,
      { maxTokens: 256, jsonMode: true },
    );

    analysis = validateLlmJson(result.text, JournalSentimentSchema);
  } catch {
    return null; // API error — deterministic screen above already ran
  }

  // Malformed or hijacked output — discard entirely; explicit crisis language
  // was already covered by the deterministic screen.
  if (!analysis) return null;

  const usedModel = config.aiProvider === 'ollama' ? config.ollamaModel : config.anthropicModel;
  const sentiment = normalizeSentiment(analysis.sentiment);

  // crisis_indicators alone drives the critical path — an off-enum sentiment
  // (normalized above) must never mask a crisis flag the LLM set.
  if (analysis.crisis_indicators) {
    return {
      ruleKey: ALERT_RULE_KEYS.JOURNAL_SENTIMENT,
      severity: 'critical',
      title: 'Journal: crisis indicators detected',
      detail: {
        detection_source: 'llm',
        sentiment,
        summary: analysis.summary,
        model: usedModel,
      },
    };
  }
  if (sentiment === 'concerning') {
    return {
      ruleKey: ALERT_RULE_KEYS.JOURNAL_SENTIMENT,
      severity: 'warning',
      title: 'Journal: concerning sentiment detected',
      detail: {
        detection_source: 'llm',
        sentiment,
        summary: analysis.summary,
        model: usedModel,
      },
    };
  }
  return null;
}

// ===========================================================================
// Master evaluator — runs all rules, upserts alerts, broadcasts over WS
// ===========================================================================

export async function evaluateAllRules(job: { data: RulesJobData }): Promise<void> {
  const { patientId, orgId, entryDate } = job.data;

  // Safety symptom is handled by DB trigger; just verify + broadcast in real-time.
  // Isolated in try/catch: a RULE-004 failure (e.g. an unrecognized
  // patients.timezone slipping past the SQL guard) must never abort the other
  // seven rules for this patient — that would silently kill ALL alerting.
  try {
    await evaluateSafetySymptom(patientId, orgId, entryDate);
  } catch (err) {
    console.error(
      `[rules] RULE-004 evaluateSafetySymptom failed for patient ${patientId}:`,
      err instanceof Error ? err.message : err,
    );
  }

  // All other rules evaluated in parallel
  const candidates = (await Promise.all([
    evaluateMoodDecline(patientId, orgId, entryDate),
    evaluateMissedCheckIn(patientId, orgId, entryDate),
    evaluateTriggerEscalation(patientId, orgId, entryDate),
    evaluateMedicationAdherence(patientId, orgId, entryDate),
    evaluateSleepDisruption(patientId, orgId, entryDate),
    evaluateExerciseDecline(patientId, orgId, entryDate),
    evaluateJournalSentiment(patientId, orgId, entryDate),
  ])).filter((c): c is AlertCandidate => c !== null);

  // Upsert each alert and broadcast if newly created
  await Promise.all(
    candidates.map(async (candidate) => {
      const alertId = await upsertAlert(patientId, orgId, candidate);
      if (alertId) {
        await publishAlert(patientId, orgId, {
          alertId,
          severity: candidate.severity,
          title: candidate.title,
          ruleKey: candidate.ruleKey,
          patientId,
        });
      }
    }),
  );
}

// ===========================================================================
// Worker factory — call from the dedicated worker.ts entrypoint
// ===========================================================================

export function startRulesWorker(): Worker<RulesJobData> {
  const worker = new Worker<RulesJobData>(
    RULES_QUEUE_NAME,
    evaluateAllRules,
    { connection, concurrency: 5 },
  );

  worker.on('completed', (job) => {
    console.info(`[rules] ✓ job ${job.id} — patient ${job.data.patientId} / ${job.data.entryDate}`);
  });

  worker.on('failed', (job, err) => {
    console.error(`[rules] ✗ job ${job?.id ?? '?'} failed:`, err.message);
  });

  return worker;
}
