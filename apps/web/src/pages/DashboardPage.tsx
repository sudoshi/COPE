// =============================================================================
// COPE Web — Population Dashboard (redesigned to match prototype)
// Layout: 5-metric row + two-column (heatmap/dist LEFT, alerts/checkin RIGHT)
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { useAlertSocket } from '../hooks/useAlertSocket.js';
import { useAuthStore } from '../stores/auth.js';
import { DrilldownModal } from '../components/DrilldownModal.js';
import type { DrilldownConfig } from '../components/DrilldownModal.js';
import { StickinessSummaryCard } from '../components/StickinessSummaryCard.js';
import { Icon } from '../components/ui/Icon.js';
import {
  BarChart3, Smile, SmilePlus, Meh, Frown, Moon, TrendingUp,
  Siren, AlertTriangle, Info, ClipboardList, Check, Users, type LucideIcon,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Snapshot {
  active_patients: number;
  crisis_patients: number;
  total_patients: number;
  avg_mood_x10: number | null;
  critical_alerts_count: number;
  warning_alerts_count: number;
  checkin_rate_pct: number | null;
  snapshot_date: string | null;
  is_live: boolean;
}

interface CaseloadRow {
  patient_id: string;
  mrn: string;
  first_name: string;
  last_name: string;
  status: 'active' | 'crisis' | 'inactive' | 'discharged';
  risk_level: 'low' | 'moderate' | 'high' | 'critical' | null;
  tracking_streak: number;
  todays_mood: number | null;
  todays_coping: number | null;
  todays_completion_pct: number | null;
  todays_submitted_at: string | null;
  todays_sleep_minutes: number | null;
  unacknowledged_alert_count: number;
  highest_alert_severity: 'critical' | 'warning' | 'info' | null;
}

interface AlertItem {
  id: string;
  patient_id: string;
  patient_name?: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  rule_key: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function moodColor(v: number | null): string {
  if (!v) return 'rgba(255,255,255,0.08)';
  const idx = Math.max(1, Math.min(10, Math.round(v)));
  return MOOD_COLORS[idx - 1] ?? 'rgba(255,255,255,0.08)';
}

const RISK_COLORS: Record<string, string> = {
  critical: 'var(--risk-fill-critical)',
  high: 'var(--risk-fill-high)',
  moderate: 'var(--risk-fill-moderate)',
  low: 'var(--risk-fill-low)',
};

function riskColor(level: string | null): string {
  return RISK_COLORS[level ?? ''] ?? 'var(--border-default)';
}

function fmtRelative(iso: string): string {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}

function initials(first: string, last: string): string {
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

const AVATAR_COLORS = [
  '#2a7ab5','#5A8A8A','#c9972a','#7c6fa0','#2a9d8f',
  '#e05a2a','#2a6db5','#9a5a8a','#3A8A8A','#c04060',
];

const MOOD_COLORS = [
  '#C0392B','#D04A2A','#D4782A','#CC9220','#C9A227',
  '#B8A436','#5BB8A0','#34B8A8','#2BB5C4','#2898B8',
];

// ---------------------------------------------------------------------------
// Drilldown Config Generators
// ---------------------------------------------------------------------------

function buildActiveTodayDrilldown(caseload: CaseloadRow[]): DrilldownConfig {
  const logged = caseload.filter((r) => r.todays_submitted_at !== null);
  const notLogged = caseload.filter((r) => r.todays_submitted_at === null);

  return {
    icon: BarChart3,
    title: 'Active Today — Check-ins',
    stats: [
      { value: logged.length, label: 'Logged Today', color: 'var(--safe)' },
      { value: notLogged.length, label: 'Not Yet Logged', color: 'var(--warning)' },
      { value: caseload.length, label: 'Total Patients' },
    ],
    patients: logged.map((r, idx) => ({
      id: r.patient_id,
      name: `${r.last_name}, ${r.first_name}`,
      initials: initials(r.first_name, r.last_name),
      avatarColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] ?? '#4a5568',
      meta: `${r.mrn} · ${r.risk_level ?? 'unknown'} risk`,
      ...(r.todays_mood ? {
        moodDot: {
          value: Math.round(r.todays_mood),
          color: MOOD_COLORS[Math.round(r.todays_mood) - 1] ?? '#666',
        },
      } : {}),
      ...(r.todays_submitted_at ? { valueSecondary: fmtRelative(r.todays_submitted_at) } : {}),
    })),
  };
}

function buildAvgMoodDrilldown(caseload: CaseloadRow[]): DrilldownConfig {
  const logged = caseload.filter((r) => r.todays_mood !== null);
  const sorted = [...logged].sort((a, b) => (a.todays_mood ?? 0) - (b.todays_mood ?? 0));

  const lowMood = logged.filter((r) => (r.todays_mood ?? 0) <= 4);
  const midMood = logged.filter((r) => (r.todays_mood ?? 0) > 4 && (r.todays_mood ?? 0) <= 7);
  const highMood = logged.filter((r) => (r.todays_mood ?? 0) > 7);

  const avgMood = logged.length > 0
    ? (logged.reduce((s, r) => s + (r.todays_mood ?? 0), 0) / logged.length).toFixed(1)
    : '—';

  return {
    icon: Smile,
    title: `Average Mood — ${avgMood}`,
    stats: [
      { value: lowMood.length, label: 'Low (1-4)', color: 'var(--critical)' },
      { value: midMood.length, label: 'Mid (5-7)', color: 'var(--warning)' },
      { value: highMood.length, label: 'High (8-10)', color: 'var(--safe)' },
    ],
    patients: sorted.map((r, idx) => {
      const mood = r.todays_mood ?? 0;
      return {
        id: r.patient_id,
        name: `${r.last_name}, ${r.first_name}`,
        initials: initials(r.first_name, r.last_name),
        avatarColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] ?? '#4a5568',
        ...(r.risk_level ? { meta: `${r.risk_level} risk` } : {}),
        moodDot: {
          value: Math.round(mood),
          color: MOOD_COLORS[Math.round(mood) - 1] ?? '#666',
        },
        valueSecondary: mood <= 4 ? 'Needs attention' : mood > 7 ? 'Doing well' : 'Moderate',
      };
    }),
  };
}

function buildAvgSleepDrilldown(caseload: CaseloadRow[]): DrilldownConfig {
  // Filter patients with sleep data
  const withSleep = caseload
    .filter((r) => r.todays_sleep_minutes != null)
    .map((r) => ({
      ...r,
      sleepHrs: (r.todays_sleep_minutes ?? 0) / 60,
    }))
    .sort((a, b) => a.sleepHrs - b.sleepHrs);

  const avgSleep = withSleep.length > 0
    ? (withSleep.reduce((s, r) => s + r.sleepHrs, 0) / withSleep.length).toFixed(1)
    : '—';

  const poor = withSleep.filter((r) => r.sleepHrs < 6);
  const ok = withSleep.filter((r) => r.sleepHrs >= 6 && r.sleepHrs < 8);
  const good = withSleep.filter((r) => r.sleepHrs >= 8);

  return {
    icon: Moon,
    title: `Average Sleep — ${avgSleep}h`,
    stats: [
      { value: poor.length, label: '< 6 hours', color: 'var(--critical)' },
      { value: ok.length, label: '6-8 hours', color: 'var(--warning)' },
      { value: good.length, label: '8+ hours', color: 'var(--safe)' },
    ],
    patients: withSleep.map((r, idx) => ({
      id: r.patient_id,
      name: `${r.last_name}, ${r.first_name}`,
      initials: initials(r.first_name, r.last_name),
      avatarColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] ?? '#4a5568',
      ...(r.risk_level ? { meta: `${r.risk_level} risk` } : {}),
      value: `${r.sleepHrs.toFixed(1)}h`,
      valueColor: r.sleepHrs < 6 ? 'var(--critical)' : r.sleepHrs >= 8 ? 'var(--safe)' : 'var(--warning)',
      valueSecondary: r.sleepHrs < 6 ? 'Below target' : r.sleepHrs >= 8 ? 'Optimal' : 'Adequate',
    })),
    emptyMessage: 'No sleep data available. Extended snapshot required.',
  };
}

function buildCheckInRateDrilldown(caseload: CaseloadRow[]): DrilldownConfig {
  const logged = caseload.filter((r) => r.todays_submitted_at !== null);
  const notLogged = caseload.filter((r) => r.todays_submitted_at === null);
  const rate = caseload.length > 0 ? Math.round((logged.length / caseload.length) * 100) : 0;

  // Show not-logged patients first (they need attention)
  const sortedNotLogged = [...notLogged].sort((a, b) => {
    // Sort by risk level (crisis/critical first)
    const riskOrder: Record<string, number> = { critical: 0, high: 1, moderate: 2, low: 3 };
    return (riskOrder[a.risk_level ?? 'low'] ?? 4) - (riskOrder[b.risk_level ?? 'low'] ?? 4);
  });

  return {
    icon: TrendingUp,
    title: `Check-In Rate — ${rate}%`,
    stats: [
      { value: logged.length, label: 'Checked In', color: 'var(--safe)' },
      { value: notLogged.length, label: 'Not Logged', color: 'var(--warning)' },
      { value: `${rate}%`, label: 'Rate' },
    ],
    patients: sortedNotLogged.map((r, idx) => ({
      id: r.patient_id,
      name: `${r.last_name}, ${r.first_name}`,
      initials: initials(r.first_name, r.last_name),
      avatarColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] ?? '#4a5568',
      meta: `${r.mrn} · ${r.tracking_streak}d streak`,
      value: 'Not logged',
      valueColor: 'var(--warning)',
      ...(r.risk_level ? { valueSecondary: `${r.risk_level} risk` } : {}),
    })),
    emptyMessage: 'All patients have checked in today!',
  };
}

function buildMoodBucketDrilldown(
  caseload: CaseloadRow[],
  bucket: { label: string; min: number; max: number; color: string }
): DrilldownConfig {
  const logged = caseload.filter((r) => r.todays_mood !== null);
  const inBucket = logged.filter(
    (r) => (r.todays_mood ?? 0) >= bucket.min && (r.todays_mood ?? 0) <= bucket.max
  );
  const sorted = [...inBucket].sort((a, b) => (a.todays_mood ?? 0) - (b.todays_mood ?? 0));

  // Determine icon based on bucket
  const iconMap: Record<string, LucideIcon> = {
    'High (8–10)': SmilePlus,
    'Good (6–7)': Smile,
    'Moderate (4–5)': Meh,
    'Low (1–3)': Frown,
  };

  return {
    icon: iconMap[bucket.label] ?? BarChart3,
    title: `${bucket.label} Mood — ${inBucket.length} patients`,
    stats: [
      { value: inBucket.length, label: 'In Range' },
      { value: logged.length, label: 'Total Logged' },
      {
        value: logged.length > 0 ? `${Math.round((inBucket.length / logged.length) * 100)}%` : '—',
        label: 'Of Logged',
      },
    ],
    patients: sorted.map((r, idx) => {
      const mood = r.todays_mood ?? 0;
      return {
        id: r.patient_id,
        name: `${r.last_name}, ${r.first_name}`,
        initials: initials(r.first_name, r.last_name),
        avatarColor: AVATAR_COLORS[idx % AVATAR_COLORS.length] ?? '#4a5568',
        ...(r.risk_level ? { meta: `${r.risk_level} risk` } : {}),
        moodDot: {
          value: Math.round(mood),
          color: MOOD_COLORS[Math.round(mood) - 1] ?? '#666',
        },
        ...(r.todays_submitted_at ? { valueSecondary: fmtRelative(r.todays_submitted_at) } : {}),
      };
    }),
    emptyMessage: `No patients with mood in ${bucket.label} range today.`,
  };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function MetricCard({
  label, value, valueClass, delta, deltaDir, variant, onClick,
}: {
  label: string;
  value: string;
  valueClass?: string;
  delta?: string;
  deltaDir?: 'up' | 'down' | 'flat';
  variant?: 'critical' | 'warning';
  onClick?: () => void;
}) {
  return (
    <div
      className={`metric-card${variant ? ` ${variant}` : ''}${onClick ? ' clickable' : ''}`}
      onClick={onClick}
      data-testid={`metric-card-${label.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <div className="metric-label">{label}</div>
      <div className={`metric-value${valueClass ? ` ${valueClass}` : ''}`}>{value}</div>
      {delta && <div className={`metric-delta${deltaDir ? ` ${deltaDir}` : ''}`}>{delta}</div>}
    </div>
  );
}

function CaseloadMoodPanel({ caseload }: { caseload: CaseloadRow[] }) {
  const navigate = useNavigate();
  const sorted = [...caseload].sort((a, b) => {
    const ord: Record<string, number> = { crisis: 0, active: 1, inactive: 2, discharged: 3 };
    return (ord[a.status] ?? 4) - (ord[b.status] ?? 4);
  });

  // Determine if anyone logged mood today — if not, fall back to risk level coloring
  const hasMoodData = caseload.some((r) => r.todays_mood !== null);
  const title = hasMoodData ? "Today's Mood — Caseload" : 'Risk Level — Caseload';
  const subtitle = hasMoodData
    ? 'One cell per patient · Border = crisis'
    : 'One cell per patient · No check-ins yet today';

  return (
    <div className="panel anim anim-d2" style={{ marginBottom: 14 }}>
      <div className="panel-header">
        <div>
          <div className="panel-title">{title}</div>
          <div className="panel-sub">{subtitle}</div>
        </div>
        <div className="panel-action" onClick={() => navigate('/patients')}>All patients →</div>
      </div>
      <div style={{ padding: '16px 20px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {sorted.map((row, idx) => {
            // Use mood color if available, otherwise fall back to risk level
            const bg = row.todays_mood
              ? moodColor(row.todays_mood)
              : riskColor(row.risk_level);
            return (
              <div
                key={`${row.patient_id}-${idx}`}
                title={`${row.last_name}, ${row.first_name} — ${row.todays_mood ? `Mood: ${row.todays_mood}` : `Risk: ${row.risk_level ?? 'unknown'}`}`}
                onClick={() => navigate(`/patients/${row.patient_id}`)}
                style={{
                  width: 18, height: 18, borderRadius: 3,
                  background: bg,
                  border: row.status === 'crisis' ? '1px solid var(--critical)' : '1px solid transparent',
                  cursor: 'pointer', flexShrink: 0,
                }}
              />
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
          {hasMoodData ? (
            <>
              {[1,3,5,7,9].map((m) => (
                <div key={m} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <div style={{ width: 10, height: 10, borderRadius: 2, background: moodColor(m) }} />
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{m}</span>
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <div style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.15)' }} />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Not logged</span>
              </div>
            </>
          ) : (
            <>
              {(['critical', 'high', 'moderate', 'low'] as const).map((level) => (
                <div key={level} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <div style={{ width: 10, height: 10, borderRadius: 2, background: RISK_COLORS[level] }} />
                  <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', textTransform: 'capitalize' }}>{level}</span>
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <div style={{ width: 10, height: 10, borderRadius: 2, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.15)' }} />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Unknown</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const MOOD_BUCKETS = [
  { label: 'High (8–10)', min: 8, max: 10, color: '#2BB5C4' },
  { label: 'Good (6–7)', min: 6, max: 7, color: '#5BB8A0' },
  { label: 'Moderate (4–5)', min: 4, max: 5, color: '#CC9220' },
  { label: 'Low (1–3)', min: 1, max: 3, color: '#D04A2A' },
];

const RISK_BUCKETS = [
  { label: 'Critical', key: 'critical', color: 'var(--risk-fill-critical)' },
  { label: 'High', key: 'high', color: 'var(--risk-fill-high)' },
  { label: 'Moderate', key: 'moderate', color: 'var(--risk-fill-moderate)' },
  { label: 'Low', key: 'low', color: 'var(--risk-fill-low)' },
];

function MoodDistributionPanel({
  caseload,
  onBucketClick,
}: {
  caseload: CaseloadRow[];
  onBucketClick?: (bucket: typeof MOOD_BUCKETS[number]) => void;
}) {
  const logged = caseload.filter((r) => r.todays_mood !== null);
  const hasMoodData = logged.length > 0;

  // Risk-level distribution (used when no one has logged mood)
  const riskCounts = RISK_BUCKETS.map((b) => ({
    ...b,
    count: caseload.filter((r) => r.risk_level === b.key).length,
  }));
  const maxRiskCount = Math.max(...riskCounts.map((r) => r.count), 1);

  const maxMoodCount = Math.max(...MOOD_BUCKETS.map((b) =>
    logged.filter((r) => (r.todays_mood ?? 0) >= b.min && (r.todays_mood ?? 0) <= b.max).length
  ), 1);

  return (
    <div className="panel anim anim-d3" style={{ marginBottom: 14 }}>
      <div className="panel-header">
        <div className="panel-title">
          {hasMoodData ? 'Mood Distribution — Today' : 'Risk Distribution — Caseload'}
        </div>
        <div className="panel-sub">
          {hasMoodData
            ? `Reported by ${logged.length} patients`
            : `${caseload.length} patients · No check-ins yet today`}
        </div>
      </div>
      <div style={{ padding: '12px 0' }}>
        {hasMoodData
          ? MOOD_BUCKETS.map((b) => {
              const count = logged.filter((r) =>
                (r.todays_mood ?? 0) >= b.min && (r.todays_mood ?? 0) <= b.max
              ).length;
              const pct = Math.round((count / maxMoodCount) * 100);
              return (
                <div
                  key={b.label}
                  className={`mini-bar-row${onBucketClick ? ' clickable' : ''}`}
                  onClick={() => onBucketClick?.(b)}
                  style={onBucketClick ? { cursor: 'pointer' } : undefined}
                >
                  <div className="mini-bar-label">{b.label}</div>
                  <div className="mini-bar-track">
                    <div className="mini-bar-fill" style={{ width: `${pct}%`, background: b.color }} />
                  </div>
                  <div className="mini-bar-val">{count}</div>
                </div>
              );
            })
          : riskCounts.map((b) => {
              const pct = Math.round((b.count / maxRiskCount) * 100);
              return (
                <div key={b.key} className="mini-bar-row">
                  <div className="mini-bar-label">{b.label}</div>
                  <div className="mini-bar-track">
                    <div className="mini-bar-fill" style={{ width: `${pct}%`, background: b.color }} />
                  </div>
                  <div className="mini-bar-val">{b.count}</div>
                </div>
              );
            })}
      </div>
    </div>
  );
}

function ActiveAlertsPanel({ token, onViewAll }: { token: string | null; onViewAll: () => void }) {
  const navigate = useNavigate();
  const clinician = useAuthStore(s => s.clinicianId);
  const org = useAuthStore(s => s.orgId);
  const feed = useQuery({
    queryKey: ['clinical-alerts', org, clinician, 'preview'],
    enabled: !!token,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const result = await api.get<{ items: AlertItem[] }>('/alerts?limit=5&status=new', token ?? undefined);
      if (!Array.isArray(result?.items)) throw new Error('Invalid alerts');
      return result.items;
    },
  });
  const alerts = feed.data ?? [];

  const severityIcon: Record<string, LucideIcon> = { critical: Siren, warning: AlertTriangle, info: Info };

  return (
    <div className="panel anim anim-d2" style={{ marginBottom: 14 }}>
      <div className="panel-header">
        <div>
          <div className="panel-title">Active Alerts</div>
          <div className="panel-sub">Requires your attention</div>
        </div>
        <div className="panel-action" onClick={onViewAll}>All →</div>
      </div>
      {feed.isError ? (
        <p role="alert">Alerts unavailable. <button onClick={() => void feed.refetch()}>Retry</button></p>
      ) : feed.isPending ? <p role="status">Loading alerts…</p> : alerts.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon"><Icon icon={Check} size="2xl" /></div>
          <div className="empty-state-title">No unacknowledged alerts</div>
        </div>
      ) : (
        alerts.map((a, idx) => (
          <div
            key={`${a.id}-${idx}`}
            className="alert-item"
            onClick={() => navigate(`/patients/${a.patient_id}`)}
          >
            <div className={`alert-item-icon ${a.severity}`}>
              <Icon icon={severityIcon[a.severity] ?? ClipboardList} size="sm" />
            </div>
            <div className="alert-item-content">
              <div className="alert-item-title">{a.title}</div>
              {a.patient_name && <div className="alert-item-body">{a.patient_name}</div>}
              <div className="alert-item-footer">{a.rule_key} · {fmtRelative(a.created_at)}</div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function CheckInActivityPanel({ caseload }: { caseload: CaseloadRow[] }) {
  const navigate = useNavigate();
  const loggedIn = caseload.filter((r) => r.todays_submitted_at !== null).slice(0, 8);
  const notLogged = caseload.filter((r) => r.todays_submitted_at === null).length;

  return (
    <div className="panel anim anim-d3">
      <div className="panel-header">
        <div className="panel-title">Check-In Activity</div>
        <div className="panel-sub">{loggedIn.length} logged · {notLogged} pending</div>
      </div>
      {loggedIn.length === 0 ? (
        <div className="empty-state">No check-ins yet today</div>
      ) : (
        <div style={{ paddingBottom: 8 }}>
          {loggedIn.map((row, idx) => (
            <div
              key={`${row.patient_id}-${idx}`}
              className="checkin-item"
              style={{ cursor: 'pointer' }}
              onClick={() => navigate(`/patients/${row.patient_id}`)}
            >
              <div
                className="checkin-avatar"
                style={{ background: AVATAR_COLORS[idx % AVATAR_COLORS.length] }}
              >
                {initials(row.first_name, row.last_name)}
              </div>
              <div className="checkin-name">{row.last_name}, {row.first_name}</div>
              {row.todays_mood != null && (
                <div
                  className="mood-dot"
                  style={{ background: moodColor(row.todays_mood) }}
                  title={`Mood: ${row.todays_mood}`}
                />
              )}
              <div className="checkin-time">
                {row.todays_submitted_at ? fmtRelative(row.todays_submitted_at) : '—'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function DashboardPage() {
  const token = useAuthStore((s) => s.accessToken);
  const navigate = useNavigate();
  const clinician = useAuthStore(s => s.clinicianId);
  const org = useAuthStore(s => s.orgId);
  const client = useQueryClient();
  const [drilldown, setDrilldown] = useState<DrilldownConfig | null>(null);
  const options = { enabled: !!token, retry: false, gcTime: 0, staleTime: 0 };
  const summary = useQuery({
    ...options,
    queryKey: ['dashboard', org, clinician],
    queryFn: async () => {
      const [snapshot, rows] = await Promise.all([
        api.get<Snapshot>('/clinicians/snapshot', token ?? undefined),
        api.get<CaseloadRow[]>('/clinicians/caseload', token ?? undefined),
      ]);
      if (!snapshot || !Array.isArray(rows)) throw new Error('Invalid dashboard response');
      return { snapshot, rows };
    },
  });
  const critical = useQuery({
    ...options,
    queryKey: ['clinical-alerts', org, clinician, 'critical-count'],
    queryFn: async () => {
      const result = await api.get<{ total: number }>('/alerts?status=new&severity=critical&limit=1', token ?? undefined);
      if (!Number.isInteger(result?.total) || result.total < 0) throw new Error('Invalid alert count');
      return result.total;
    },
  });
  useAlertSocket({ token, onAlert: () => {
    void client.invalidateQueries({ queryKey: ['clinical-alerts', org, clinician] });
    void summary.refetch();
  } });
  const loading = summary.isPending;
  const snapshot = summary.data?.snapshot;
  const caseload = summary.data?.rows ?? [];
  const criticalAlerts = critical.isError ? undefined : critical.data;
  const checkedInToday = caseload.filter((r) => r.todays_submitted_at !== null).length;
  const avgMood = (() => {
    if (snapshot?.avg_mood_x10 != null) return (snapshot.avg_mood_x10 / 10).toFixed(1);
    const moods = caseload.map((r) => r.todays_mood).filter((m): m is number => m !== null);
    return moods.length > 0 ? (moods.reduce((a, b) => a + b, 0) / moods.length).toFixed(1) : '—';
  })();
  // Avg sleep + check-in rate derive from the live caseload so they stay
  // consistent with "Active Today" (the precomputed snapshot lags a day).
  const avgSleep = (() => {
    const mins = caseload.map((r) => r.todays_sleep_minutes).filter((m): m is number => m != null);
    return mins.length > 0 ? (mins.reduce((a, b) => a + b, 0) / mins.length / 60).toFixed(1) : '—';
  })();
  const checkinRate = caseload.length > 0 ? Math.round((checkedInToday / caseload.length) * 100) : 0;

  return (
    <div className="view-pad" data-testid="dashboard-page">
      {/* ── 5 Metric cards ── */}
      <div className="metric-row anim" data-testid="metric-row">
        <MetricCard
          label="Critical Alerts"
          value={critical.isPending ? '…' : criticalAlerts == null ? '—' : String(criticalAlerts)}
          {...(criticalAlerts ? { valueClass: 'critical', variant: 'critical' as const } : {})}
          delta={critical.isPending ? 'Loading…' : criticalAlerts == null ? 'Count unavailable' : 'Unacknowledged'}
          onClick={() => navigate('/alerts')}
        />
        {summary.isSuccess && <>
          <MetricCard
            label="Active Today"
            value={loading ? '…' : `${checkedInToday} / ${caseload.length}`}
            delta={`of ${caseload.length} patients logged`}
            deltaDir={checkedInToday < caseload.length * 0.6 ? 'down' : 'flat'}
            {...(!loading && checkedInToday < caseload.length * 0.6 ? { variant: 'warning' as const } : {})}
            onClick={() => !loading && setDrilldown(buildActiveTodayDrilldown(caseload))}
          />
          <MetricCard
            label="Avg Mood"
            value={loading ? '…' : avgMood}
            {...(avgMood !== '—' && Number(avgMood) < 5
              ? { valueClass: 'critical' }
              : avgMood !== '—' && Number(avgMood) >= 7
              ? { valueClass: 'safe' }
              : {})}
            delta="Today's caseload"
            deltaDir="flat"
            onClick={() => !loading && setDrilldown(buildAvgMoodDrilldown(caseload))}
          />
          <MetricCard
            label="Avg Sleep"
            value={loading ? '…' : avgSleep === '—' ? '—' : `${avgSleep}h`}
            delta="Today's caseload"
            deltaDir="flat"
            onClick={() => !loading && setDrilldown(buildAvgSleepDrilldown(caseload))}
          />
          <MetricCard
            label="Check-In Rate"
            value={loading ? '…' : `${checkinRate}%`}
            valueClass="safe"
            delta="Today"
            deltaDir="flat"
            onClick={() => !loading && setDrilldown(buildCheckInRateDrilldown(caseload))}
          />
        </>}
      </div>

      {/* ── Two-column layout ── */}
      {critical.isError && <p role="alert">Critical count unavailable. <button onClick={() => void critical.refetch()}>Retry</button></p>}
      {summary.isError || (!loading && !caseload.length) ? <ActiveAlertsPanel token={token} onViewAll={() => navigate('/alerts')} /> : null}
      {summary.isError ? (
        <p role="alert">Caseload summary unavailable. <button onClick={() => void summary.refetch()}>Retry</button></p>
      ) : loading ? (
        <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 48 }}>
          Loading caseload…
        </div>
      ) : caseload.length === 0 ? (
        <div className="panel anim" style={{ marginTop: 8 }}>
          <div className="empty-state" style={{ padding: '56px 24px' }}>
            <div className="empty-state-icon"><Icon icon={Users} size="2xl" /></div>
            <div className="empty-state-title">No patients in your caseload</div>
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', maxWidth: 340, margin: '0 auto' }}>
              Patients will appear here once they are enrolled and assigned to your care team.
            </div>
          </div>
        </div>
      ) : (
        <div className="two-col">
          {/* LEFT: Mood cells + Distribution */}
          <div>
            <CaseloadMoodPanel caseload={caseload} />
            <MoodDistributionPanel
              caseload={caseload}
              onBucketClick={(bucket) => setDrilldown(buildMoodBucketDrilldown(caseload, bucket))}
            />
          </div>
          {/* RIGHT: Active alerts + Check-in activity */}
          <div>
            <ActiveAlertsPanel token={token} onViewAll={() => navigate('/alerts')} />
            <CheckInActivityPanel caseload={caseload} />
          </div>
        </div>
      )}

      {/* Healthy Stickiness & Engagement (zero-PHI first-party org aggregates) */}
      <StickinessSummaryCard token={token} />

      {/* Snapshot age footnote */}
      {!summary.isError && snapshot && !snapshot.is_live && snapshot.snapshot_date && (
        <div style={{ marginTop: 10, fontSize: 'var(--text-sm)', color: 'var(--text-ghost)', textAlign: 'right' }}>
          KPI figures from nightly snapshot ({snapshot.snapshot_date}).
        </div>
      )}

      {/* KPI Drilldown Modal */}
      {drilldown && (
        <DrilldownModal
          config={drilldown}
          onClose={() => setDrilldown(null)}
        />
      )}
    </div>
  );
}
