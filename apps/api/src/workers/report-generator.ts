// =============================================================================
// COPE API — Report generation worker
// BullMQ Worker: fetches patient data → renders HTML → Puppeteer PDF
//               → saves to local storage → notifies clinician.
//
// HIPAA notes:
//   - PDFs stored under STORAGE_DIR/reports/ on the local filesystem.
//   - Download links are HMAC-signed (7-day expiry), generated on-demand and
//     served by GET /api/v1/files/reports/... — the signature is the authz.
//   - No PHI leaves the server except via Resend (requires BAA).
// =============================================================================

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Worker, type Job } from 'bullmq';
import { sql } from '@cope/db';
import { config } from '../config.js';
import { createSignedUrl as signedDownloadUrl, saveObject } from '../services/storage.js';
import { connection } from './rules-engine.js';
import { createQueue } from './queue-factory.js';

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export const REPORT_QUEUE_NAME = 'cope-reports';
export const reportQueue = createQueue<ReportJobData>(REPORT_QUEUE_NAME, { connection });

// ---------------------------------------------------------------------------
// Job data shape
// ---------------------------------------------------------------------------

export interface ReportJobData {
  reportId: string;
  patientId?: string;
  clinicianId: string;
  orgId: string;
  reportType: 'weekly_summary' | 'monthly_summary' | 'clinical_export' | 'cda_handover';
  periodStart: string; // YYYY-MM-DD
  periodEnd: string;   // YYYY-MM-DD
  title: string;
}

// ---------------------------------------------------------------------------
// DB query result shapes
// ---------------------------------------------------------------------------

interface PatientRow {
  id: string;
  first_name: string;
  last_name: string;
  mrn: string;
  date_of_birth: string;
  gender: string | null;
  diagnosis: string | null;
  risk_level: string | null;
  status: string;
}

interface ClinicianRow {
  first_name: string;
  last_name: string;
  email: string;
  push_token: string | null;
  alert_push_enabled: boolean;
  alert_email_enabled: boolean;
}

interface DailyEntryRow {
  entry_date: string;
  mood: number | null;
  coping: number | null;
  sleep_hours: number | null;
  sleep_minutes: number | null;
  exercise_minutes: number | null;
  submitted_at: string | null;
  notes: string | null;
}

interface AlertRow {
  created_at: string;
  severity: string;
  title: string;
  rule_key: string | null;
  status: string;
}

interface MedRow {
  name: string;
  dosage: string | null;
  frequency: string;
  total_doses: number;
  taken_doses: number;
}

interface NoteRow {
  created_at: string;
  note_type: string;
  body: string;
  clinician_first: string;
  clinician_last: string;
}

interface JournalRow {
  entry_date: string;
  word_count: number | null;
  mood_at_writing: number | null;
}

// ---------------------------------------------------------------------------
// Data fetch
// ---------------------------------------------------------------------------

type ReportJobDataWithPatient = ReportJobData & { patientId: string };

export async function fetchReportData(job: ReportJobDataWithPatient) {
  const { patientId, clinicianId, orgId, periodStart, periodEnd } = job;

  const [patient, clinician, entries, alerts, meds, notes, journals] = await Promise.all([
    // Patient demographics. Active diagnoses come from patient_diagnoses; the
    // primary ICD-10 code on the patient row is the fallback. Pinned to the
    // requesting organisation.
    sql<PatientRow[]>`
      SELECT p.id, p.first_name, p.last_name, p.mrn, p.date_of_birth, p.gender,
             COALESCE(
               (SELECT STRING_AGG(
                         pd.icd10_code || COALESCE(' — ' || pd.description_override, ''),
                         '; ' ORDER BY pd.is_primary DESC, pd.diagnosed_at)
                  FROM patient_diagnoses pd
                 WHERE pd.patient_id = p.id AND pd.resolved_at IS NULL),
               p.primary_icd10_code
             ) AS diagnosis,
             p.risk_level, p.status
      FROM patients p
      WHERE p.id = ${patientId} AND p.organisation_id = ${orgId}
      LIMIT 1
    `,

    // Clinician info + notification prefs
    sql<ClinicianRow[]>`
      SELECT c.first_name, c.last_name, c.email,
             np.push_token,
             COALESCE(np.alert_push_enabled, TRUE)  AS alert_push_enabled,
             COALESCE(np.alert_email_enabled, TRUE) AS alert_email_enabled
      FROM clinicians c
      LEFT JOIN clinician_notification_preferences np ON np.clinician_id = c.id
      WHERE c.id = ${clinicianId} LIMIT 1
    `,

    // Daily entries in range. Sleep and exercise are read per entry so that
    // two exercise logs on one day do not duplicate the row.
    sql<DailyEntryRow[]>`
      SELECT
        de.entry_date,
        de.mood,
        de.coping,
        sl.hours   AS sleep_hours,
        sl.minutes AS sleep_minutes,
        (SELECT SUM(el.duration_minutes)::INT FROM exercise_logs el
          WHERE el.daily_entry_id = de.id) AS exercise_minutes,
        de.submitted_at,
        de.notes
      FROM daily_entries de
      LEFT JOIN LATERAL (
        SELECT s.hours, s.minutes FROM sleep_logs s
        WHERE s.daily_entry_id = de.id
        ORDER BY s.created_at DESC LIMIT 1
      ) sl ON TRUE
      WHERE de.patient_id = ${patientId}
        AND de.entry_date BETWEEN ${periodStart}::DATE AND ${periodEnd}::DATE
      ORDER BY de.entry_date ASC
    `,

    // Clinical alerts in range. The table has no status column; status is
    // derived the same way the alerts routes derive it.
    sql<AlertRow[]>`
      SELECT created_at, severity, title,
             COALESCE(rule_key, alert_type) AS rule_key,
             CASE
               WHEN auto_resolved = TRUE        THEN 'resolved'
               WHEN escalated_at IS NOT NULL    THEN 'escalated'
               WHEN acknowledged_at IS NOT NULL THEN 'acknowledged'
               ELSE 'new'
             END AS status
      FROM clinical_alerts
      WHERE patient_id = ${patientId}
        AND created_at::DATE BETWEEN ${periodStart}::DATE AND ${periodEnd}::DATE
      ORDER BY created_at DESC
      LIMIT 20
    `,

    // Current medications + adherence for the period
    sql<MedRow[]>`
      SELECT
        pm.medication_name AS name,
        NULLIF(CONCAT_WS(' ', pm.dose::FLOAT8::TEXT, pm.dose_unit), '') AS dosage,
        COALESCE(pm.frequency_other, pm.frequency::TEXT, '') AS frequency,
        COUNT(mal.id)::INT                                AS total_doses,
        COUNT(mal.id) FILTER (WHERE mal.taken = TRUE)::INT AS taken_doses
      FROM patient_medications pm
      LEFT JOIN medication_adherence_logs mal
        ON mal.patient_medication_id = pm.id
        AND mal.entry_date BETWEEN ${periodStart}::DATE AND ${periodEnd}::DATE
      WHERE pm.patient_id = ${patientId}
        AND pm.discontinued_at IS NULL
      GROUP BY pm.id, pm.medication_name, pm.dose, pm.dose_unit, pm.frequency, pm.frequency_other
      ORDER BY pm.medication_name
    `,

    // Clinician notes on this patient in range (non-private only for report)
    sql<NoteRow[]>`
      SELECT cn.created_at, cn.note_type, cn.body,
             c.first_name AS clinician_first, c.last_name AS clinician_last
      FROM clinician_notes cn
      JOIN clinicians c ON c.id = cn.clinician_id
      WHERE cn.patient_id = ${patientId}
        AND cn.deleted_at IS NULL
        AND cn.is_private = FALSE
        AND cn.created_at::DATE BETWEEN ${periodStart}::DATE AND ${periodEnd}::DATE
      ORDER BY cn.created_at DESC
      LIMIT 10
    `,

    // Journal entries the patient shared (dates and length only — bodies are
    // omitted; the clinician reads them in the chart)
    sql<JournalRow[]>`
      SELECT je.entry_date, je.word_count, de.mood AS mood_at_writing
      FROM journal_entries je
      LEFT JOIN daily_entries de ON de.id = je.daily_entry_id
      WHERE je.patient_id = ${patientId}
        AND je.shared_with_clinician = TRUE
        AND je.entry_date BETWEEN ${periodStart}::DATE AND ${periodEnd}::DATE
      ORDER BY je.entry_date DESC
      LIMIT 10
    `,
  ]);

  return {
    patient: patient[0] ?? null,
    clinician: clinician[0] ?? null,
    entries,
    alerts,
    meds,
    notes,
    journals,
  };
}

// ---------------------------------------------------------------------------
// SVG mood trend chart (inline — no external dependencies)
// ---------------------------------------------------------------------------

function buildMoodSvg(entries: DailyEntryRow[]): string {
  const W = 560; const H = 100;
  const PAD = { top: 8, right: 8, bottom: 20, left: 24 };
  const chartW = W - PAD.left - PAD.right;
  const chartH = H - PAD.top - PAD.bottom;

  const submitted = entries.filter((e) => e.mood !== null);
  if (submitted.length < 2) {
    return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#999">Not enough data</text>
    </svg>`;
  }

  const n = submitted.length;
  const points = submitted.map((e, i) => {
    const x = PAD.left + (i / (n - 1)) * chartW;
    const y = PAD.top + chartH - ((( e.mood! - 1) / 9) * chartH);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');

  // Gradient fill under line
  const fillPoints = [
    `${PAD.left},${PAD.top + chartH}`,
    ...submitted.map((e, i) => {
      const x = PAD.left + (i / (n - 1)) * chartW;
      const y = PAD.top + chartH - (((e.mood! - 1) / 9) * chartH);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }),
    `${PAD.left + chartW},${PAD.top + chartH}`,
  ].join(' ');

  // X-axis date labels (first, middle, last)
  const labelIndices = [0, Math.floor((n - 1) / 2), n - 1];
  const xLabels = labelIndices.map((i) => {
    const x = PAD.left + (i / (n - 1)) * chartW;
    const d = new Date(submitted[i]!.entry_date);
    const label = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    return `<text x="${x.toFixed(1)}" y="${H - 4}" text-anchor="middle" font-family="sans-serif" font-size="9" fill="#999">${label}</text>`;
  }).join('');

  // Y-axis tick marks at 2, 4, 6, 8, 10
  const yTicks = [2, 4, 6, 8, 10].map((v) => {
    const y = PAD.top + chartH - (((v - 1) / 9) * chartH);
    return `
      <line x1="${PAD.left - 3}" y1="${y.toFixed(1)}" x2="${PAD.left + chartW}" y2="${y.toFixed(1)}" stroke="#e5e7eb" stroke-width="0.5" stroke-dasharray="2,2"/>
      <text x="${PAD.left - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-family="sans-serif" font-size="9" fill="#999">${v}</text>
    `;
  }).join('');

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="moodGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2a9d8f" stop-opacity="0.3"/>
        <stop offset="100%" stop-color="#2a9d8f" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${yTicks}
    <polygon points="${fillPoints}" fill="url(#moodGrad)"/>
    <polyline points="${points}" fill="none" stroke="#2a9d8f" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    ${submitted.map((e, i) => {
      const x = PAD.left + (i / (n - 1)) * chartW;
      const y = PAD.top + chartH - (((e.mood! - 1) / 9) * chartH);
      const color = e.mood! <= 3 ? '#d62828' : e.mood! <= 6 ? '#faa307' : '#6a994e';
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="${color}" stroke="white" stroke-width="1"/>`;
    }).join('')}
    ${xLabels}
  </svg>`;
}

// ---------------------------------------------------------------------------
// HTML template
// ---------------------------------------------------------------------------

/**
 * Escapes text for the report HTML. Notes, alert titles and names are typed
 * by people; unescaped they would run as markup inside the PDF renderer.
 */
export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderHtml(job: ReportJobDataWithPatient, data: Awaited<ReturnType<typeof fetchReportData>>): string {
  const { patient, clinician, entries, alerts, meds, notes, journals } = data;
  if (!patient) return '<html><body>Patient not found</body></html>';

  const reportTypeLabel: Record<string, string> = {
    weekly_summary: 'Weekly Summary',
    monthly_summary: 'Monthly Summary',
    clinical_export: 'Clinical Export',
  };

  const riskColor: Record<string, string> = {
    critical: '#d62828', high: '#e76f51', moderate: '#faa307', low: '#6a994e',
  };
  const severityColor: Record<string, string> = {
    critical: '#d62828', warning: '#faa307', info: '#2a9d8f',
  };

  // KPI derivations
  const submitted = entries.filter((e) => e.submitted_at !== null);
  const totalDays = Math.ceil((new Date(job.periodEnd).getTime() - new Date(job.periodStart).getTime()) / 86400000) + 1;
  const checkinRate = totalDays > 0 ? Math.round((submitted.length / totalDays) * 100) : 0;
  const moodValues = submitted.filter((e) => e.mood !== null).map((e) => e.mood!);
  const avgMood = moodValues.length > 0 ? (moodValues.reduce((a, b) => a + b, 0) / moodValues.length).toFixed(1) : '—';
  const sleepMins = submitted.filter((e) => e.sleep_hours !== null).map((e) => (e.sleep_hours! * 60) + (e.sleep_minutes ?? 0));
  const avgSleep = sleepMins.length > 0
    ? (() => { const m = Math.round(sleepMins.reduce((a, b) => a + b, 0) / sleepMins.length); return `${Math.floor(m / 60)}h ${m % 60}m`; })()
    : '—';

  const dob = new Date(patient.date_of_birth);
  const age = Math.floor((Date.now() - dob.getTime()) / 31557600000);
  const fmtDate = (value: string | Date) =>
    new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  // Calendar dates (period bounds, date of birth) carry no time zone.
  const fmtCalendarDate = (value: string | Date) =>
    new Date(value).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    });
  // postgres.js returns Date objects for both column kinds.
  const fmtShort = (value: string | Date) =>
    new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  // DATE columns arrive as midnight UTC; formatting them in local time would
  // show the previous day west of Greenwich.
  const fmtDay = (value: string | Date) =>
    new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

  const moodSvg = buildMoodSvg(entries);

  const entryRows = submitted.map((e) => {
    const moodCell = e.mood !== null
      ? `<span style="color:${e.mood <= 3 ? '#d62828' : e.mood <= 6 ? '#e76f51' : '#6a994e'};font-weight:600">${e.mood}</span>`
      : '—';
    const sleepCell = e.sleep_hours !== null ? `${e.sleep_hours}h${e.sleep_minutes ? ` ${e.sleep_minutes}m` : ''}` : '—';
    const exCell = e.exercise_minutes ? `${e.exercise_minutes}m` : '—';
    return `<tr>
      <td>${fmtDay(e.entry_date)}</td>
      <td style="text-align:center">${moodCell}</td>
      <td style="text-align:center">${e.coping ?? '—'}</td>
      <td style="text-align:center">${sleepCell}</td>
      <td style="text-align:center">${exCell}</td>
      <td style="color:#555;font-size:11px">${e.notes ? esc(e.notes.slice(0, 80)) + (e.notes.length > 80 ? '…' : '') : ''}</td>
    </tr>`;
  }).join('');

  const alertRows = alerts.map((a) => `<tr>
    <td>${fmtShort(a.created_at)}</td>
    <td><span style="color:${severityColor[a.severity] ?? '#555'};font-weight:600;font-size:11px;text-transform:uppercase">${a.severity}</span></td>
    <td>${esc(a.title)}</td>
    <td style="color:#888;font-size:11px">${esc(a.rule_key ?? '')}</td>
    <td style="color:#888;font-size:11px;text-transform:capitalize">${esc(a.status.replace('_', ' '))}</td>
  </tr>`).join('');

  const medRows = meds.map((m) => {
    const adh = m.total_doses > 0 ? Math.round((Number(m.taken_doses) / Number(m.total_doses)) * 100) : null;
    return `<tr>
      <td>${esc(m.name)}</td>
      <td>${m.dosage ? esc(m.dosage) : '—'}</td>
      <td style="text-transform:capitalize">${esc(m.frequency.replace(/_/g, ' ')) || '—'}</td>
      <td style="text-align:center;font-weight:600;color:${adh !== null && adh < 70 ? '#d62828' : '#6a994e'}">
        ${adh !== null ? `${adh}%` : '—'}
      </td>
    </tr>`;
  }).join('');

  const noteRows = notes.map((n) => `<tr>
    <td style="white-space:nowrap">${fmtShort(n.created_at)}</td>
    <td style="color:#888;font-size:11px;text-transform:capitalize;white-space:nowrap">${esc(n.note_type.replace(/_/g, ' '))}</td>
    <td>${esc(n.body.slice(0, 200))}${n.body.length > 200 ? '…' : ''}</td>
  </tr>`).join('');

  const journalRows = journals.map((j) => `<tr>
    <td style="white-space:nowrap">${fmtDay(j.entry_date)}</td>
    <td style="text-align:center">${j.word_count ?? '—'}</td>
    <td style="text-align:center">${j.mood_at_writing ?? '—'}</td>
  </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 12px; color: #1a1a1a; background: #fff; line-height: 1.5; }
  .page { max-width: 740px; margin: 0 auto; padding: 32px; }
  /* Header */
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2a9d8f; padding-bottom: 16px; margin-bottom: 20px; }
  .brand { font-size: 22px; font-weight: 700; color: #2a9d8f; letter-spacing: -0.5px; }
  .report-meta { text-align: right; }
  .report-type { font-size: 14px; font-weight: 600; color: #1a1a1a; }
  .report-date { font-size: 11px; color: #888; margin-top: 2px; }
  /* Patient block */
  .patient-block { background: #f8fafb; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; display: flex; gap: 40px; }
  .patient-field { margin-bottom: 4px; }
  .patient-label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; color: #888; }
  .patient-value { font-size: 13px; color: #1a1a1a; }
  /* KPI cards */
  .kpi-row { display: flex; gap: 12px; margin-bottom: 24px; }
  .kpi { flex: 1; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
  .kpi-label { font-size: 10px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; color: #888; margin-bottom: 4px; }
  .kpi-value { font-size: 22px; font-weight: 700; color: #1a1a1a; }
  /* Sections */
  .section { margin-bottom: 24px; }
  .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #2a9d8f; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 12px; }
  /* Tables */
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th { background: #f8fafb; border-bottom: 1px solid #e2e8f0; padding: 7px 8px; text-align: left; font-weight: 600; font-size: 10px; color: #555; text-transform: uppercase; letter-spacing: 0.3px; }
  td { border-bottom: 1px solid #f0f2f5; padding: 7px 8px; vertical-align: top; }
  tr:last-child td { border-bottom: none; }
  /* Footer */
  .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 10px; color: #aaa; }
  .crisis-box { background: #fff5f5; border: 1px solid #fed7d7; border-radius: 6px; padding: 10px 14px; margin-bottom: 20px; font-size: 11px; color: #c53030; }
  .badge { display: inline-block; border-radius: 3px; padding: 1px 6px; font-size: 10px; font-weight: 600; }
  .empty { color: #aaa; font-style: italic; font-size: 11px; padding: 10px 0; }
  svg { display: block; }
</style>
</head>
<body>
<div class="page">

  <!-- Header -->
  <div class="header">
    <div>
      <div class="brand">COPE</div>
      <div style="font-size:11px;color:#888;margin-top:2px">Clinical Documentation Platform</div>
    </div>
    <div class="report-meta">
      <div class="report-type">${reportTypeLabel[job.reportType] ?? job.reportType}</div>
      <div class="report-date">Period: ${fmtCalendarDate(job.periodStart)} – ${fmtCalendarDate(job.periodEnd)}</div>
      <div class="report-date">Generated: ${fmtDate(new Date().toISOString())}</div>
      ${clinician ? `<div class="report-date">Clinician: ${esc(clinician.first_name)} ${esc(clinician.last_name)}</div>` : ''}
    </div>
  </div>

  <!-- Patient demographics -->
  <div class="patient-block">
    <div>
      <div class="patient-label">Patient</div>
      <div class="patient-value" style="font-size:15px;font-weight:700">${esc(patient.first_name)} ${esc(patient.last_name)}</div>
      <div style="font-size:11px;color:#888;margin-top:2px">MRN: ${esc(patient.mrn)}</div>
    </div>
    <div>
      <div class="patient-label">Date of Birth</div>
      <div class="patient-value">${fmtCalendarDate(patient.date_of_birth)} (${age}y)</div>
      ${patient.gender ? `<div style="font-size:11px;color:#888;text-transform:capitalize">${esc(patient.gender)}</div>` : ''}
    </div>
    ${patient.diagnosis ? `<div>
      <div class="patient-label">Diagnosis</div>
      <div class="patient-value">${esc(patient.diagnosis)}</div>
    </div>` : ''}
    <div>
      <div class="patient-label">Risk Level</div>
      <div class="patient-value" style="font-weight:600;color:${riskColor[patient.risk_level ?? ''] ?? '#555'};text-transform:capitalize">
        ${esc(patient.risk_level ?? 'Not set')}
      </div>
    </div>
    <div>
      <div class="patient-label">Status</div>
      <div class="patient-value" style="text-transform:capitalize">${esc(patient.status)}</div>
    </div>
  </div>

  <!-- KPI summary -->
  <div class="kpi-row">
    <div class="kpi">
      <div class="kpi-label">Avg Mood</div>
      <div class="kpi-value">${avgMood}<span style="font-size:13px;color:#888">/10</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Check-in Rate</div>
      <div class="kpi-value">${checkinRate}<span style="font-size:13px;color:#888">%</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Entries</div>
      <div class="kpi-value">${submitted.length}<span style="font-size:13px;color:#888"> / ${totalDays}d</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Avg Sleep</div>
      <div class="kpi-value" style="font-size:18px">${avgSleep}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Alerts</div>
      <div class="kpi-value" style="color:${alerts.filter((a) => a.severity === 'critical').length > 0 ? '#d62828' : '#1a1a1a'}">${alerts.length}</div>
    </div>
  </div>

  <!-- Mood trend chart -->
  <div class="section">
    <div class="section-title">Mood Trend</div>
    ${moodSvg}
  </div>

  <!-- Daily entries table -->
  <div class="section">
    <div class="section-title">Daily Entries (${submitted.length})</div>
    ${submitted.length === 0
      ? '<div class="empty">No submitted entries in this period.</div>'
      : `<table>
          <thead><tr><th>Date</th><th>Mood</th><th>Coping</th><th>Sleep</th><th>Exercise</th><th>Notes</th></tr></thead>
          <tbody>${entryRows}</tbody>
        </table>`
    }
  </div>

  <!-- Clinical alerts -->
  ${alerts.length > 0 ? `
  <div class="section">
    <div class="section-title">Clinical Alerts (${alerts.length})</div>
    <table>
      <thead><tr><th>Date</th><th>Severity</th><th>Alert</th><th>Rule</th><th>Status</th></tr></thead>
      <tbody>${alertRows}</tbody>
    </table>
  </div>` : ''}

  <!-- Medications -->
  ${meds.length > 0 ? `
  <div class="section">
    <div class="section-title">Medications &amp; Adherence</div>
    <table>
      <thead><tr><th>Medication</th><th>Dosage</th><th>Frequency</th><th style="text-align:center">Adherence</th></tr></thead>
      <tbody>${medRows}</tbody>
    </table>
  </div>` : ''}

  <!-- Shared journal entries (dates and length only) -->
  ${journals.length > 0 ? `
  <div class="section">
    <div class="section-title">Shared Journal Entries (${journals.length})</div>
    <table>
      <thead><tr><th>Date</th><th style="text-align:center">Words</th><th style="text-align:center">Mood that day</th></tr></thead>
      <tbody>${journalRows}</tbody>
    </table>
    <div style="font-size:10px;color:#aaa;margin-top:6px">Journal entry bodies are not included in this report. View full entries in the COPE clinician dashboard.</div>
  </div>` : ''}

  <!-- Clinician notes -->
  ${notes.length > 0 ? `
  <div class="section">
    <div class="section-title">Clinical Notes (non-private)</div>
    <table>
      <thead><tr><th>Date</th><th>Type</th><th>Note</th></tr></thead>
      <tbody>${noteRows}</tbody>
    </table>
  </div>` : ''}

  <!-- Crisis resources -->
  <div class="crisis-box">
    🚨 <strong>Crisis Resources:</strong>&nbsp; 988 Suicide &amp; Crisis Lifeline: Call or text <strong>988</strong> &nbsp;·&nbsp;
    Crisis Text Line: Text <strong>HOME</strong> to <strong>741741</strong> &nbsp;·&nbsp;
    Veterans Crisis Line: Call <strong>988</strong>, Press 1
  </div>

  <!-- Footer -->
  <div class="footer">
    <div>
      COPE Clinical Documentation &nbsp;·&nbsp; Confidential — Not for distribution outside care team
    </div>
    <div>
      Report ID: ${job.reportId.slice(0, 8).toUpperCase()}
    </div>
  </div>

</div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Local storage helpers (services/storage.ts) — content type derives from the
// file extension at download time.
// ---------------------------------------------------------------------------

const STORAGE_BUCKET = 'reports';
const SIGNED_URL_EXPIRY_SECONDS = 7 * 24 * 3600; // 7 days

async function uploadToStorage(
  fileBuffer: Buffer,
  objectPath: string,
  _contentType = 'application/pdf',
): Promise<string> {
  await saveObject(STORAGE_BUCKET, objectPath, fileBuffer);
  return `${STORAGE_BUCKET}/${objectPath}`;
}

async function createSignedUrl(objectPath: string): Promise<string> {
  // objectPath is already 'reports/orgId/...' — strip bucket prefix
  const pathWithoutBucket = objectPath.replace(`${STORAGE_BUCKET}/`, '');
  return signedDownloadUrl(STORAGE_BUCKET, pathWithoutBucket, SIGNED_URL_EXPIRY_SECONDS);
}

// ---------------------------------------------------------------------------
// Clinician notification after report ready
// ---------------------------------------------------------------------------

async function notifyClinicianReportReady(
  clinician: ClinicianRow,
  job: ReportJobDataWithPatient,
  signedUrl: string,
): Promise<void> {
  if (!config.resendApiKey) return;

  const html = `
    <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px">
      <h2 style="color:#2a9d8f">📄 Clinical Report Ready</h2>
      <p style="font-size:15px">${job.title}</p>
      <p style="color:#666;font-size:13px">Period: ${job.periodStart} to ${job.periodEnd}</p>
      <a href="${signedUrl}"
         style="display:inline-block;padding:12px 24px;background:#2a9d8f;color:white;
                text-decoration:none;border-radius:8px;margin-top:16px;font-weight:600">
        Download PDF
      </a>
      <p style="color:#aaa;font-size:11px;margin-top:16px">
        This link expires in 7 days. Re-generate from the COPE dashboard if needed.
      </p>
      <hr style="margin-top:24px;border:none;border-top:1px solid #eee"/>
      <p style="font-size:11px;color:#aaa">
        COPE &nbsp;·&nbsp; 988 Suicide &amp; Crisis Lifeline: Call or text 988 &nbsp;·&nbsp;
        Crisis Text Line: Text HOME to 741741
      </p>
    </div>`;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.resendApiKey}`,
    },
    body: JSON.stringify({
      from: config.emailFrom,
      to: [clinician.email],
      subject: `📄 Report Ready: ${job.title}`,
      html,
    }),
  }).catch((e: unknown) => {
    console.error('[report-generator] Resend notification failed:', e);
  });
}

// ---------------------------------------------------------------------------
// Browser scratch space
// ---------------------------------------------------------------------------

/**
 * The worker service runs with a read-only filesystem apart from the
 * application directory, so the browser cannot use /tmp for its profile or
 * temporary files. Both go under STORAGE_DIR/tmp, which the service may write.
 */
export async function createBrowserScratchDir(): Promise<{ tmpDir: string; profileDir: string }> {
  const tmpDir = resolve(config.storageDir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const profileDir = await mkdtemp(join(tmpDir, 'chrome-'));
  return { tmpDir, profileDir };
}

// ---------------------------------------------------------------------------
// Core job processor
// ---------------------------------------------------------------------------

async function processReportJob(job: Job<ReportJobData>): Promise<void> {
  const { reportId, orgId } = job.data;

  console.info(`[report-generator] Starting job ${job.id} — report ${reportId}`);

  // Mark as generating
  await sql`
    UPDATE clinical_reports SET status = 'generating' WHERE id = ${reportId}
  `;

  try {
    // ── CDA Handover: generate XML, upload, skip Puppeteer ──────────────────
    if (job.data.reportType === 'cda_handover') {
      if (!job.data.patientId) throw new Error('cda_handover requires patientId');

      const { generateCda } = await import('../services/cdaGenerator.js');
      const xmlStr = await generateCda({
        patientId:   job.data.patientId,
        clinicianId: job.data.clinicianId,
        periodStart: job.data.periodStart,
        periodEnd:   job.data.periodEnd,
        title:       job.data.title,
      });

      const xmlBuffer = Buffer.from(xmlStr, 'utf8');
      const objectPath = `${orgId}/${reportId}.xml`;
      await uploadToStorage(xmlBuffer, objectPath, 'text/xml');
      const storageRef = `${STORAGE_BUCKET}/${objectPath}`;
      const signedUrl = await createSignedUrl(storageRef);
      const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

      await sql`
        UPDATE clinical_reports
        SET status          = 'ready',
            file_url        = ${signedUrl},
            file_size_bytes = ${xmlBuffer.byteLength},
            generated_at    = NOW(),
            expires_at      = ${expiresAt}
        WHERE id = ${reportId}
      `;

      console.info(`[report-generator] CDA done — report ${reportId} (${xmlBuffer.byteLength} bytes)`);
      return;
    }

    // ── Standard PDF reports ────────────────────────────────────────────────
    if (!job.data.patientId) throw new Error(`${job.data.reportType} requires patientId`);

    let pdfBuffer: Buffer;

    // 1. Fetch all data
    const data = await fetchReportData(job.data as ReportJobData & { patientId: string });
    if (!data.patient) throw new Error(`Patient ${job.data.patientId} not found`);

    // 2. Render HTML
    const html = renderHtml(job.data as ReportJobData & { patientId: string }, data);

    // 3. Puppeteer → PDF (dynamic import to keep startup fast)
    const { default: puppeteer } = await import('puppeteer');
    const scratch = await createBrowserScratchDir();
    // 'shell' is the headless-only browser build. The full browser exits at
    // start-up under the service's read-only filesystem; the shell does not.
    const browser = await puppeteer.launch({
      headless: 'shell',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-crash-reporter'],
      userDataDir: scratch.profileDir,
      env: { ...process.env, TMPDIR: scratch.tmpDir },
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle0' });
      const rawBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '15mm', bottom: '15mm', left: '12mm', right: '12mm' },
      });
      pdfBuffer = Buffer.from(rawBuffer);
    } finally {
      await browser.close();
      await rm(scratch.profileDir, { recursive: true, force: true }).catch(() => {});
    }

    // 4. Save the PDF to local storage
    const objectPath = `${orgId}/${reportId}.pdf`;
    await uploadToStorage(pdfBuffer, objectPath);
    const storageRef = `${STORAGE_BUCKET}/${objectPath}`;
    const signedUrl = await createSignedUrl(storageRef);
    const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY_SECONDS * 1000).toISOString();

    // 5. Update DB — mark ready
    await sql`
      UPDATE clinical_reports
      SET
        status           = 'ready',
        file_url         = ${signedUrl},
        file_size_bytes  = ${pdfBuffer.byteLength},
        generated_at     = NOW(),
        expires_at       = ${expiresAt}
      WHERE id = ${reportId}
    `;

    // 6. Notify clinician
    if (data.clinician?.alert_email_enabled) {
      await notifyClinicianReportReady(data.clinician, job.data as ReportJobData & { patientId: string }, signedUrl);
    }

    console.info(`[report-generator] Done — report ${reportId} (${pdfBuffer.byteLength} bytes)`);
  } catch (err) {
    console.error(`[report-generator] Failed — report ${reportId}:`, err);
    await sql`
      UPDATE clinical_reports SET status = 'failed' WHERE id = ${reportId}
    `;
    throw err; // re-throw so BullMQ marks job as failed
  }
}

// ---------------------------------------------------------------------------
// Worker factory
// ---------------------------------------------------------------------------

export function startReportWorker(): Worker<ReportJobData> {
  const worker = new Worker<ReportJobData>(REPORT_QUEUE_NAME, processReportJob, {
    connection,
    concurrency: 2, // at most 2 simultaneous Puppeteer instances
    limiter: { max: 10, duration: 60_000 }, // 10 reports/minute
  });

  worker.on('completed', (job) => {
    console.info(`[report-generator] Job ${job.id} completed`);
  });
  worker.on('failed', (job, err) => {
    console.error(`[report-generator] Job ${job?.id} failed:`, err.message);
  });

  console.info('[report-generator] Worker started');
  return worker;
}
