// =============================================================================
// COPE Web — Crisis review prompt (Patients page)
// COPE never clears Crisis status itself. It lists the patients whose Crisis
// status has nothing current behind it so a clinician can review each one.
// Renders nothing when no patient is due.
// =============================================================================

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';

interface CrisisReview {
  review_after_days: number;
  items: Array<{
    patient_id: string; first_name: string; last_name: string; mrn: string | null;
    last_si_date: string | null; days_since_last_si: number | null;
  }>;
}

export function CrisisReviewNotice({ token, scope }: { token: string | null; scope: string }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const review = useQuery({
    queryKey: ['crisis-review', scope],
    enabled: !!token,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const result = await api.get<CrisisReview>('/patients/crisis-review', token ?? undefined);
      if (!Array.isArray(result?.items)) throw new Error('Invalid crisis review list');
      return result;
    },
  });

  if (review.isError) {
    return (
      <p role="alert" style={{ margin: '0 24px 12px' }} data-testid="crisis-review-error">
        Could not check which Crisis patients are due a review.{' '}
        <button type="button" onClick={() => void review.refetch()}>Retry</button>
      </p>
    );
  }
  const items = review.data?.items ?? [];
  if (!review.data || items.length === 0) return null;
  const days = review.data.review_after_days;

  return (
    <section
      aria-label="Crisis status due a review"
      data-testid="crisis-review-notice"
      style={{
        margin: '0 24px 12px', padding: '10px 14px', borderRadius: 10,
        border: '1px solid var(--border2)', borderLeft: '3px solid var(--warning)',
        fontSize: 'var(--text-sm)', color: 'var(--text-primary)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>
          <strong>{items.length} {items.length === 1 ? 'patient is' : 'patients are'} in Crisis with nothing current behind it:</strong>{' '}
          no check-in reporting suicidal ideation in {days} days and no unacknowledged critical alert.
          COPE does not clear Crisis itself; open each chart to review.
        </span>
        <button type="button" className="btn secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide list' : 'Show list'}
        </button>
      </div>
      {open && (
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {items.map((p) => (
            <li key={p.patient_id}>
              <button
                type="button"
                onClick={() => navigate(`/patients/${p.patient_id}`)}
                style={{ background: 'none', border: 'none', padding: 0, color: 'var(--info)', cursor: 'pointer', textDecoration: 'underline', fontSize: 'inherit' }}
              >
                {p.last_name}, {p.first_name}
              </button>
              {p.mrn ? ` · ${p.mrn}` : ''}
              {p.last_si_date ? ` · ideation last reported ${p.last_si_date} (${p.days_since_last_si} days ago)` : ' · no ideation on record'}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
