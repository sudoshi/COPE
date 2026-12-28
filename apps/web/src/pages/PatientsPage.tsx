// =============================================================================
// COPE Web — All Patients page (new — matches prototype patients list view)
// Filter chips + sortable table with risk badges, mood, streak, last check-in.
// =============================================================================

import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Flame, Hourglass, TrendingDown, UserPlus, Users } from 'lucide-react';
import { api } from '../services/api.js';
import { useAuthStore } from '../stores/auth.js';
import { CrisisReviewNotice } from '../components/CrisisReviewNotice.js';
import { Icon } from '../components/ui/Icon.js';
import { InvitePatientModal } from '../components/InvitePatientModal.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PendingInvite {
  id: string;
  email: string;
  status: 'pending' | 'accepted' | 'expired' | 'cancelled';
  created_at: string;
  expires_at: string;
  resend_count: number;
}

interface ReliableChangeSummary {
  status: 'not_on_track' | 'improved' | 'remission' | 'stable';
  scale: string;
  latest_score: number;
  delta: number | null;
  severe?: boolean;
  completed_at: string;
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
  todays_submitted_at: string | null;
  unacknowledged_alert_count: number;
  highest_alert_severity: 'critical' | 'warning' | 'info' | null;
  last_checkin_at?: string | null;
  reliable_change?: ReliableChangeSummary | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function moodVar(v: number | null): string {
  if (!v) return 'rgba(255,255,255,0.08)';
  return `var(--m${Math.max(1, Math.min(10, Math.round(v)))})`;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  const days = Math.floor(d / 86400);
  if (days === 1) return 'Yesterday';
  return `${days}d ago`;
}

const RISK_ORDER: Record<string, number> = { critical: 0, high: 1, moderate: 2, low: 3 };
const RCI_ORDER: Record<string, number> = { not_on_track: 0, stable: 1, improved: 2, remission: 3 };

type FilterType = 'all' | 'crisis' | 'not-on-track' | 'high' | 'not-logged' | 'streak';
type SortType = 'risk' | 'not-on-track' | 'mood' | 'streak' | 'last-checkin' | 'name';

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function FilterChip({
  label, active, variant, onClick, testId,
}: {
  label: React.ReactNode;
  active: boolean;
  variant?: 'critical';
  onClick: () => void;
  testId?: string;
}) {
  return (
    <div
      className={`filter-chip${active ? ' active' : ''}${variant ? ` ${variant}` : ''}`}
      onClick={onClick}
      data-testid={testId}
    >
      {label}
    </div>
  );
}

function RiskBadge({ level }: { level: string | null }) {
  if (!level) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const cls = `badge badge-risk-${level}`;
  return <span className={cls}>{level}</span>;
}

function StatusBadge({ status }: { status: string }) {
  const cls = `badge badge-${status}`;
  return <span className={cls}>{status}</span>;
}

function ReliableChangeBadge({ rci }: { rci: ReliableChangeSummary | null | undefined }) {
  if (!rci) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const deltaText =
    rci.delta === null ? '' : rci.delta > 0 ? ` (+${rci.delta})` : ` (${rci.delta})`;
  const palette: Record<ReliableChangeSummary['status'], { label: string; color: string; bg: string }> = {
    not_on_track: { label: 'Not on track', color: 'var(--warning)', bg: 'var(--warning-bg)' },
    improved: { label: 'Improved', color: 'var(--safe)', bg: 'rgba(104,211,145,0.12)' },
    remission: { label: 'Remission', color: 'var(--safe)', bg: 'rgba(104,211,145,0.12)' },
    stable: { label: 'No reliable change', color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.06)' },
  };
  // Trend words must never make a severe score look reassuring.
  const style = {
    ...palette[rci.status],
    ...(rci.severe ? { color: 'var(--warning)', bg: 'var(--warning-bg)' } : {}),
    ...(rci.delta === null && rci.status === 'stable' ? { label: 'First score' } : {}),
  };
  return (
    <span
      title={`${rci.scale}: ${rci.latest_score}${deltaText}`}
      style={{
        background: style.bg,
        color: style.color,
        borderRadius: 'var(--r-xs)',
        padding: '2px 8px',
        fontSize: 'var(--text-xs)',
        fontWeight: 600,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        whiteSpace: 'nowrap',
      }}
    >
      {rci.severe ? 'Severe · ' : ''}{style.label} · {rci.scale} {rci.latest_score}{deltaText}
    </span>
  );
}

function AlertBadge({ count, severity }: { count: number; severity: string | null }) {
  if (count === 0) return <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const color =
    severity === 'critical' ? 'var(--critical)' :
    severity === 'warning'  ? 'var(--warning)'  : 'var(--info)';
  const bg =
    severity === 'critical' ? 'var(--critical-bg)' :
    severity === 'warning'  ? 'var(--warning-bg)'  : 'var(--info-bg)';
  return (
    <span style={{
      background: bg, color, borderRadius: 'var(--r-xs)',
      padding: '2px 8px', fontSize: 'var(--text-sm)', fontWeight: 700,
    }}>
      {count}
    </span>
  );
}

function InviteActions({
  invite, token, onResent, onCancelled,
}: {
  invite: PendingInvite;
  token: string;
  onResent: () => void;
  onCancelled: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<'resend' | 'cancel' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const handleResend = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setLoading('resend');
    try {
      await api.post(`/invites/${invite.id}/resend`, {}, token);
      onResent();
    } catch { /* ignore */ }
    setLoading(null);
    setOpen(false);
  };

  const handleCancel = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setLoading('cancel');
    try {
      await api.delete(`/invites/${invite.id}`, token);
      onCancelled();
    } catch { /* ignore */ }
    setLoading(null);
    setOpen(false);
  };

  return (
    <div style={{ position: 'relative', display: 'inline-block' }} ref={ref}>
      <span
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        style={{
          background: 'rgba(255,190,50,0.12)', color: 'var(--warning)',
          borderRadius: 'var(--r-xs)', padding: '2px 8px',
          fontSize: 'var(--text-sm)', fontWeight: 700, cursor: 'pointer',
          border: '1px solid rgba(255,190,50,0.3)',
          display: 'inline-flex', alignItems: 'center', gap: 4,
        }}
      >
        <Icon icon={Hourglass} size="sm" /> Pending
      </span>
      {open && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, marginTop: 4,
          background: 'var(--bg)', border: '1px solid var(--border)',
          borderRadius: 8, boxShadow: '0 4px 24px rgba(0,0,0,0.4)',
          zIndex: 200, minWidth: 140, overflow: 'hidden',
        }}>
          <button
            onClick={(e) => void handleResend(e)}
            disabled={loading !== null || invite.resend_count >= 3}
            style={{
              display: 'block', width: '100%', padding: '9px 14px',
              background: 'none', border: 'none', textAlign: 'left',
              color: invite.resend_count >= 3 ? 'var(--text-ghost)' : 'var(--text-primary)',
              fontSize: 'var(--text-base)', cursor: invite.resend_count >= 3 ? 'not-allowed' : 'pointer',
            }}
          >
            {loading === 'resend' ? 'Sending…' : `Resend (${invite.resend_count}/3)`}
          </button>
          <button
            onClick={(e) => void handleCancel(e)}
            disabled={loading !== null}
            style={{
              display: 'block', width: '100%', padding: '9px 14px',
              background: 'none', border: 'none', textAlign: 'left',
              borderTop: '1px solid var(--border)',
              color: 'var(--critical)', fontSize: 'var(--text-base)', cursor: 'pointer',
            }}
          >
            {loading === 'cancel' ? 'Cancelling…' : 'Cancel Invite'}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function PatientsPage() {
  const token = useAuthStore((s) => s.accessToken);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialSearch = searchParams.get('q') ?? '';

  const clinician = useAuthStore(s => s.clinicianId);
  const org = useAuthStore(s => s.orgId);
  const options = { enabled: !!token, retry: false, gcTime: 0, staleTime: 0 };
  const caseload = useQuery({
    ...options,
    queryKey: ['caseload', org, clinician],
    queryFn: async () => {
      const data = await api.get<CaseloadRow[]>('/clinicians/caseload', token ?? undefined);
      if (!Array.isArray(data)) throw new Error('Invalid caseload');
      return data;
    },
  });
  const rows = caseload.data ?? [];
  const loading = caseload.isPending;
  const [filter, setFilter] = useState<FilterType>('all');
  const [sort, setSort] = useState<SortType>('risk');
  const [search, setSearch] = useState(initialSearch);

  // Invite state
  const invites = useQuery({
    ...options,
    queryKey: ['patient-invites', org, clinician],
    queryFn: async () => {
      const data = await api.get<PendingInvite[]>('/invites', token ?? undefined);
      if (!Array.isArray(data)) throw new Error('Invalid invites');
      return data.filter(i => i.status === 'pending');
    },
  });
  const pendingInvites = invites.isError ? [] : invites.data ?? [];
  const fetchInvites = invites.refetch;
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteToast, setInviteToast] = useState('');

  // Sync URL ?q= param to search state (topbar search navigates here without remount)
  useEffect(() => {
    setSearch(searchParams.get('q') ?? '');
  }, [searchParams]);

  if (caseload.isError) {
    return <div className="view" data-testid="patients-page">
      <p role="alert">Caseload unavailable. <button onClick={() => void caseload.refetch()}>Retry</button></p>
    </div>;
  }
  if (loading) return <div className="view" data-testid="patients-page" role="status">Loading patients…</div>;

  // Compute filter counts
  const crisisCount = rows.filter((r) => r.status === 'crisis').length;
  const notOnTrackCount = rows.filter((r) => r.reliable_change?.status === 'not_on_track').length;
  const highCount = rows.filter((r) => r.risk_level === 'high').length;
  const notLoggedCount = rows.filter((r) => r.todays_submitted_at === null).length;
  const streakCount = rows.filter((r) => r.tracking_streak >= 7).length;

  // Apply filter
  const filtered = rows.filter((r) => {
    if (search) {
      const q = search.toLowerCase();
      if (
        !r.first_name.toLowerCase().includes(q) &&
        !r.last_name.toLowerCase().includes(q) &&
        !r.mrn.toLowerCase().includes(q)
      ) return false;
    }
    if (filter === 'crisis') return r.status === 'crisis';
    if (filter === 'not-on-track') return r.reliable_change?.status === 'not_on_track';
    if (filter === 'high') return r.risk_level === 'high' || r.risk_level === 'critical';
    if (filter === 'not-logged') return r.todays_submitted_at === null;
    if (filter === 'streak') return r.tracking_streak >= 7;
    return true;
  });

  // Apply sort
  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'not-on-track') {
      const ra = a.reliable_change ? (RCI_ORDER[a.reliable_change.status] ?? 4) : 5;
      const rb = b.reliable_change ? (RCI_ORDER[b.reliable_change.status] ?? 4) : 5;
      if (ra !== rb) return ra - rb;
      return (b.reliable_change?.delta ?? -999) - (a.reliable_change?.delta ?? -999);
    }
    if (sort === 'risk') {
      const ra = RISK_ORDER[a.risk_level ?? 'low'] ?? 4;
      const rb = RISK_ORDER[b.risk_level ?? 'low'] ?? 4;
      if (ra !== rb) return ra - rb;
      // Secondary: crisis status
      if (a.status === 'crisis' && b.status !== 'crisis') return -1;
      if (b.status === 'crisis' && a.status !== 'crisis') return 1;
      return b.unacknowledged_alert_count - a.unacknowledged_alert_count;
    }
    if (sort === 'mood') {
      // Worst mood first (null = not logged → bottom)
      if (a.todays_mood === null && b.todays_mood !== null) return 1;
      if (b.todays_mood === null && a.todays_mood !== null) return -1;
      return (a.todays_mood ?? 0) - (b.todays_mood ?? 0);
    }
    if (sort === 'streak') return b.tracking_streak - a.tracking_streak;
    if (sort === 'last-checkin') {
      const da = a.todays_submitted_at ? new Date(a.todays_submitted_at).getTime() : 0;
      const db = b.todays_submitted_at ? new Date(b.todays_submitted_at).getTime() : 0;
      return db - da;
    }
    if (sort === 'name') {
      return `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`);
    }
    return 0;
  });

  return (
    <div className="view" data-testid="patients-page">
      <CrisisReviewNotice token={token} scope={`${org}:${clinician}`} />
      {invites.isError && <p role="alert">Invitations unavailable. <button onClick={() => void fetchInvites()}>Retry</button></p>}
      {/* Invite toast */}
      {inviteToast && (
        <div style={{
          position: 'fixed', top: 16, right: 16, zIndex: 999,
          background: 'var(--safe)', color: '#0a0e1a',
          borderRadius: 8, padding: '10px 18px', fontWeight: 600, fontSize: 'var(--text-base)',
          boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
        }}>
          {inviteToast}
        </div>
      )}

      {/* Invite Patient Modal */}
      {showInviteModal && token && (
        <InvitePatientModal
          token={token}
          onClose={() => setShowInviteModal(false)}
          onSuccess={(email) => {
            setShowInviteModal(false);
            setInviteToast(`Invite sent to ${email}`);
            setTimeout(() => setInviteToast(''), 3500);
            void fetchInvites();
          }}
        />
      )}

      {/* Page header */}
      <div style={{ padding: '0 24px 4px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }} data-testid="patient-count">
          {rows.length} patients on your caseload
          {pendingInvites.length > 0 && (
            <span style={{ marginLeft: 10, color: 'var(--warning)' }}>
              · {pendingInvites.length} pending invite{pendingInvites.length > 1 ? 's' : ''}
            </span>
          )}
        </div>
        <button
          onClick={() => setShowInviteModal(true)}
          data-testid="invite-patient-btn"
          style={{
            background: 'var(--safe)', color: '#0a0e1a',
            border: 'none', borderRadius: 8, padding: '7px 16px',
            fontSize: 'var(--text-sm)', fontWeight: 700, cursor: 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6,
          }}
        >
          <Icon icon={UserPlus} size="sm" /> Invite Patient
        </button>
      </div>

      {/* Filter bar */}
      <div style={{ padding: '0 24px' }}>
        <div className="filter-bar" data-testid="filter-bar">
          <FilterChip
            label={`All (${rows.length})`}
            active={filter === 'all'}
            onClick={() => setFilter('all')}
            testId="filter-all"
          />
          <FilterChip
            label={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon icon={AlertTriangle} size="sm" /> Crisis ({crisisCount})
              </span>
            }
            variant="critical"
            active={filter === 'crisis'}
            onClick={() => setFilter(filter === 'crisis' ? 'all' : 'crisis')}
            testId="filter-crisis"
          />
          <FilterChip
            label={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon icon={TrendingDown} size="sm" /> Not on track ({notOnTrackCount})
              </span>
            }
            active={filter === 'not-on-track'}
            onClick={() => setFilter(filter === 'not-on-track' ? 'all' : 'not-on-track')}
            testId="filter-not-on-track"
          />
          <FilterChip
            label={`High risk (${highCount})`}
            active={filter === 'high'}
            onClick={() => setFilter(filter === 'high' ? 'all' : 'high')}
            testId="filter-high"
          />
          <FilterChip
            label={`Not logged (${notLoggedCount})`}
            active={filter === 'not-logged'}
            onClick={() => setFilter(filter === 'not-logged' ? 'all' : 'not-logged')}
            testId="filter-not-logged"
          />
          <FilterChip
            label={
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Icon icon={Flame} size="sm" /> Streak 7d+ ({streakCount})
              </span>
            }
            active={filter === 'streak'}
            onClick={() => setFilter(filter === 'streak' ? 'all' : 'streak')}
            testId="filter-streak"
          />
          <div className="filter-spacer" />
          {/* Search */}
          <input
            type="text"
            placeholder="Search by name or MRN…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="form-input"
            style={{ width: 200, fontSize: 'var(--text-sm)', padding: '5px 10px' }}
            data-testid="patient-search"
          />
          <select
            className="sort-select"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortType)}
            data-testid="patient-sort"
          >
            <option value="risk">Sort: Risk level</option>
            <option value="not-on-track">Sort: Not on track first</option>
            <option value="mood">Sort: Mood (worst first)</option>
            <option value="streak">Sort: Streak</option>
            <option value="last-checkin">Sort: Last check-in</option>
            <option value="name">Sort: Name</option>
          </select>
        </div>
      </div>

      {/* Pending invites table */}
      {pendingInvites.length > 0 && (
        <div style={{ padding: '0 24px 8px' }}>
          <div className="panel" style={{ marginBottom: 0 }}>
            <div style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--warning)', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon icon={Hourglass} size="lg" /> Pending Invites
            </div>
            <table className="patient-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Sent</th>
                  <th>Expires</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pendingInvites.map((inv) => (
                  <tr key={inv.id} onClick={(e) => e.stopPropagation()}>
                    <td style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)' }}>{inv.email}</td>
                    <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{fmtDate(inv.created_at)}</td>
                    <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                      {new Date(inv.expires_at) < new Date()
                        ? <span style={{ color: 'var(--critical)' }}>Expired</span>
                        : fmtDate(inv.expires_at)}
                    </td>
                    <td>
                      {token && (
                        <InviteActions
                          invite={inv}
                          token={token}
                          onResent={() => {
                            setInviteToast(`Invite resent to ${inv.email}`);
                            setTimeout(() => setInviteToast(''), 3000);
                            void fetchInvites();
                          }}
                          onCancelled={() => void fetchInvites()}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Table */}
      <div style={{ padding: '0 24px 40px' }}>
        {sorted.length === 0 ? (
          <div className="panel">
            <div className="empty-state">
              <div className="empty-state-icon"><Icon icon={Users} size="2xl" /></div>
              <div className="empty-state-title">No patients match</div>
              Try a different filter or search term.
            </div>
          </div>
        ) : (
          <table className="patient-table" data-testid="patient-table">
            <thead>
              <tr>
                <th onClick={() => setSort('name')}>Patient {sort === 'name' ? '↕' : ''}</th>
                <th onClick={() => setSort('risk')}>Risk {sort === 'risk' ? '↕' : ''}</th>
                <th onClick={() => setSort('not-on-track')}>Trajectory {sort === 'not-on-track' ? '↕' : ''}</th>
                <th>Status</th>
                <th onClick={() => setSort('mood')}>Today's Mood {sort === 'mood' ? '↕' : ''}</th>
                <th onClick={() => setSort('streak')}>Streak {sort === 'streak' ? '↕' : ''}</th>
                <th onClick={() => setSort('last-checkin')}>Last Check-in {sort === 'last-checkin' ? '↕' : ''}</th>
                <th>Alerts</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, idx) => (
                <tr
                  key={`${row.patient_id}-${idx}`}
                  className={row.status === 'crisis' ? 'crisis-row' : ''}
                  onClick={() => navigate(`/patients/${row.patient_id}`)}
                  data-testid={`patient-row-${row.patient_id}`}
                >
                  {/* Patient name + MRN */}
                  <td>
                    <div style={{ fontWeight: 600, fontSize: 'var(--text-base)', color: 'var(--text-primary)' }}>
                      {row.last_name}, {row.first_name}
                    </div>
                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 2 }}>
                      {row.mrn}
                    </div>
                  </td>

                  {/* Risk badge */}
                  <td><RiskBadge level={row.risk_level} /></td>

                  {/* Reliable Change / Not-On-Track */}
                  <td><ReliableChangeBadge rci={row.reliable_change} /></td>

                  {/* Status badge */}
                  <td><StatusBadge status={row.status} /></td>

                  {/* Today's mood */}
                  <td>
                    {row.todays_mood != null ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div
                          className="mood-dot"
                          style={{ background: moodVar(row.todays_mood), width: 12, height: 12 }}
                        />
                        <span style={{ fontWeight: 700, fontSize: 'var(--text-md)', color: moodVar(row.todays_mood) }}>
                          {row.todays_mood}
                        </span>
                      </div>
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)' }}>—</span>
                    )}
                  </td>

                  {/* Streak */}
                  <td style={{ fontSize: 'var(--text-base)', color: row.tracking_streak >= 7 ? 'var(--warning)' : 'var(--text-muted)' }}>
                    {row.tracking_streak > 0 ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Icon icon={Flame} size="sm" /> {row.tracking_streak}d
                      </span>
                    ) : '—'}
                  </td>

                  {/* Last check-in */}
                  <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                    {row.todays_submitted_at
                      ? fmtDate(row.todays_submitted_at)
                      : (row.last_checkin_at ? fmtDate(row.last_checkin_at) : '—')}
                  </td>

                  {/* Alert count */}
                  <td>
                    <AlertBadge
                      count={row.unacknowledged_alert_count}
                      severity={row.highest_alert_severity}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Showing count */}
        {sorted.length > 0 && (
          <div style={{ marginTop: 10, fontSize: 'var(--text-sm)', color: 'var(--text-muted)', textAlign: 'right' }}>
            Showing {sorted.length} of {rows.length} patients
          </div>
        )}
      </div>
    </div>
  );
}
