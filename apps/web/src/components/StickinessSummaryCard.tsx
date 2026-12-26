// =============================================================================
// COPE Web — First-Party, Zero-PHI Healthy Stickiness Summary Card (Wave 6.3)
// Consumes GET /api/v1/metrics/stickiness/summary?days=30
// Displays strictly org-level aggregate engagement health (never patient PHI).
// =============================================================================

import { useEffect, useState } from 'react';
import { HeartHandshake, Clock, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.js';
import { Icon } from './ui/Icon.js';

interface StickinessSummary {
  window_days: number;
  check_ins: {
    total: number;
    heavy_day: number;
    quick: number;
    full: number;
  };
  median_quick_log_ms: number | null;
  bad_day_returns: number;
  pre_visit_shares: number;
  micro_sanctuary_uses: number;
  reminder_mutes: number;
  reminder_auto_tapers: number;
}

function formatSeconds(ms: number | null): string {
  if (ms === null) return '—';
  return `${Math.max(1, Math.round(ms / 1000))}s`;
}

export function StickinessSummaryCard({ token }: { token: string | null }) {
  const [summary, setSummary] = useState<StickinessSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void api
      .get<StickinessSummary>('/metrics/stickiness/summary?days=30', token)
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch(() => {
        if (active) setSummary(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="panel anim" style={{ marginTop: 16 }} data-testid="stickiness-summary-card">
      <div className="panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon icon={HeartHandshake} size="md" />
          <span className="panel-title">Healthy Engagement &amp; Stickiness (30d · Zero-PHI Aggregate)</span>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
          <Icon icon={ShieldCheck} size="sm" />
          First-party aggregate only
        </span>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', padding: '16px 0' }}>
          Loading engagement health…
        </div>
      ) : !summary ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', padding: '12px 0' }}>
          Engagement summary unavailable.
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
            marginTop: 12,
          }}
        >
          <div className="tab-inner-card">
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Three-Gear Check-Ins</div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>{summary.check_ins.total}</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Quick {summary.check_ins.quick} · Full {summary.check_ins.full} · Heavy {summary.check_ins.heavy_day}
            </div>
          </div>

          <div className="tab-inner-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
              <Icon icon={Clock} size="sm" />
              Median Quick-Log
            </div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>
              {formatSeconds(summary.median_quick_log_ms)}
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Target ≤ 20s low-burden
            </div>
          </div>

          <div className="tab-inner-card">
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Bad-Day Returns</div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>{summary.bad_day_returns}</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Forgiving rhythm recovery
            </div>
          </div>

          <div className="tab-inner-card">
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Pre-Visit Shares</div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>{summary.pre_visit_shares}</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Clinic-room agendas shared
            </div>
          </div>

          <div className="tab-inner-card">
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Micro-Sanctuaries</div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>{summary.micro_sanctuary_uses}</div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Grounding &amp; gentle relief
            </div>
          </div>

          <div className="tab-inner-card">
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>Reminder Fatigue Signals</div>
            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, marginTop: 4 }}>
              {summary.reminder_mutes + summary.reminder_auto_tapers}
            </div>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
              Muted {summary.reminder_mutes} · Auto-tapered {summary.reminder_auto_tapers}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
