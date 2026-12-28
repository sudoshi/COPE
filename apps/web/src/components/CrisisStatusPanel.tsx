// =============================================================================
// COPE Web — Crisis status panel (chart header)
// Shows what a patient's Crisis status rests on and lets a clinician end it
// with a recorded reason. Crisis used to be a one-way flag (audit L-01).
// =============================================================================

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api.js';
import { MIN_END_CRISIS_REASON, summariseCrisisBasis, type CrisisBasis } from '../lib/crisis-basis.js';

interface CrisisStatusPanelProps {
  patientId: string;
  patientName: string;
  token: string | null;
  /** Called with the server's record after Crisis status is ended. */
  onEnded: (updated: { id: string; status: string }) => void;
}

export function CrisisStatusPanel({ patientId, patientName, token, onEnded }: CrisisStatusPanelProps) {
  const client = useQueryClient();
  const [ending, setEnding] = useState(false);
  const [reason, setReason] = useState('');

  const basis = useQuery({
    queryKey: ['crisis-basis', patientId],
    enabled: !!token,
    staleTime: 0,
    retry: false,
    queryFn: () => api.get<CrisisBasis>(`/patients/${patientId}/crisis-basis`, token ?? undefined),
  });

  const endCrisis = useMutation({
    mutationFn: () => api.post<{ id: string; status: string }>(
      `/patients/${patientId}/end-crisis`, { reason: reason.trim() }, token ?? undefined,
    ),
    onSuccess: (updated) => {
      if (updated.id !== patientId || updated.status === 'crisis') throw new Error('Unexpected response');
      void client.invalidateQueries({ queryKey: ['crisis-basis', patientId] });
      onEnded(updated);
    },
    onError: () => { void basis.refetch(); },
  });

  const summary = basis.data ? summariseCrisisBasis(basis.data) : null;
  const reasonOk = reason.trim().length >= MIN_END_CRISIS_REASON;

  return (
    <section
      aria-label="Crisis status"
      data-testid="crisis-status-panel"
      style={{
        margin: '12px 24px 0', padding: '12px 16px', borderRadius: 10,
        border: '1px solid var(--critical-border)', borderLeft: '3px solid var(--critical)',
        background: 'rgba(255,77,109,0.06)', fontSize: 'var(--text-sm)', color: 'var(--text-primary)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          <strong style={{ color: 'var(--critical)' }}>Crisis status</strong>
          {basis.isPending ? (
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)' }}>Loading what this rests on…</p>
          ) : basis.isError || !summary ? (
            <p role="alert" style={{ margin: '4px 0 0' }}>
              Could not load what this status rests on.{' '}
              <button type="button" onClick={() => void basis.refetch()}>Retry</button>
            </p>
          ) : (
            <>
              <p style={{ margin: '4px 0 0' }} data-testid="crisis-basis-ideation">{summary.ideation}</p>
              <p style={{ margin: '2px 0 0', color: 'var(--text-secondary)' }} data-testid="crisis-basis-alerts">{summary.alerts}</p>
              <p style={{ margin: '6px 0 0', color: 'var(--text-secondary)' }}>
                COPE sets Crisis when a check-in reports suicidal ideation. It never clears it: a clinician does.
              </p>
            </>
          )}
        </div>
        {summary && !ending && (
          <button
            type="button"
            className="detail-actions-btn"
            data-testid="end-crisis"
            disabled={!summary.canEnd}
            title={summary.blockedReason ?? undefined}
            onClick={() => { setEnding(true); endCrisis.reset(); }}
          >
            End Crisis status…
          </button>
        )}
      </div>

      {summary?.blockedReason && <p style={{ margin: '8px 0 0', color: 'var(--warning)' }}>{summary.blockedReason}</p>}

      {ending && summary && (
        <form
          data-testid="end-crisis-form"
          style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}
          onSubmit={(e) => { e.preventDefault(); if (reasonOk && !endCrisis.isPending) endCrisis.mutate(); }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            Clinical reason for returning {patientName} to Active (recorded in the audit log with your name)
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: reviewed today, denies ideation since …, safety plan updated."
              style={{ padding: '8px 10px', background: 'var(--glass-01)', border: '1px solid var(--border2)', borderRadius: 6, color: 'var(--text-primary)', fontSize: 'var(--text-base)' }}
            />
          </label>
          {endCrisis.isError && (
            <p role="alert" style={{ margin: 0, color: 'var(--critical)' }}>
              {endCrisis.error instanceof Error && endCrisis.error.message
                ? endCrisis.error.message
                : 'Crisis status was not changed.'}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="detail-actions-btn" disabled={!reasonOk || endCrisis.isPending}>
              {endCrisis.isPending ? 'Saving…' : 'End Crisis status'}
            </button>
            <button type="button" className="detail-actions-btn" disabled={endCrisis.isPending}
              onClick={() => { setEnding(false); setReason(''); }}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
