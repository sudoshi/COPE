// =============================================================================
// COPE Web — Shared Pre-Visit Agenda Card (Wave 3.1)
// Reads GET /api/v1/pre-visit/patient/:patientId — respects patient sovereignty:
// clinicians only see items the patient explicitly included and shared.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, CheckCircle2, MessageSquare } from 'lucide-react';
import { api, ApiError } from '../services/api.js';
import { Icon } from './ui/Icon.js';

interface AgendaItem {
  id: string;
  text: string;
  included: boolean;
  source: 'auto' | 'patient';
}

interface SharedPreVisitAgenda {
  id: string;
  patient_id: string;
  items: AgendaItem[];
  shared_at: string | null;
  revision: number;
  can_review?: boolean;
  updated_at: string;
  acknowledged_at?: string | null;
  acknowledged_by_display?: string | null;
}

interface AgendaCardProps {
  patientId: string;
  token: string | null;
  onOpenMessages: () => void;
}

export function PreVisitAgendaCard(props: AgendaCardProps) {
  if (!props.token || !props.patientId) return null;
  return <SharedTopics key={props.patientId} {...props} token={props.token} />;
}

function SharedTopics({ patientId, token, onOpenMessages }: AgendaCardProps & { token: string }) {
  const path = `/pre-visit/patient/${patientId}`;
  const [agenda, setAgenda] = useState<SharedPreVisitAgenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [reload, setReload] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    const current = ++request.current;
    setLoading(true);
    setReviewing(false);
    setAgenda(null);
    setError('');

    void api
      .get<SharedPreVisitAgenda>(path, token)
      .then((res) => {
        if (current !== request.current) return;
        if (res.patient_id !== patientId || !Number.isInteger(res.revision) || res.revision < 1) {
          throw new Error('Unexpected agenda');
        }
        setAgenda({ ...res, items: res.items.filter((item) => item.included) });
      })
      .catch((err: unknown) => {
        if (current !== request.current || (err instanceof ApiError && err.status === 404)) return;
        setError(err instanceof ApiError && [401, 403].includes(err.status)
          ? 'These visit topics are unavailable to you.'
          : 'Unable to load shared visit topics.');
      })
      .finally(() => {
        if (current === request.current) setLoading(false);
      });

    return () => { request.current++; };
  }, [path, patientId, token, reload]);

  async function acknowledge() {
    if (agenda?.can_review !== true || !agenda.items.length || agenda.acknowledged_at || reviewing) return;
    const current = ++request.current;
    setReviewing(true);
    setNotice('');
    try {
      const receipt = await api.post<Pick<SharedPreVisitAgenda, 'id' | 'revision' | 'acknowledged_at' | 'acknowledged_by_display'>>(
        `${path}/acknowledge`, { revision: agenda.revision }, token,
      );
      if (current !== request.current) return;
      if (!receipt?.acknowledged_at || receipt.revision !== agenda.revision || receipt.id !== agenda.id) {
        setNotice('Couldn’t confirm your review. Check the refreshed topics before trying again.');
        setReload((value) => value + 1);
        return;
      }
      setAgenda({
        ...agenda,
        acknowledged_at: receipt.acknowledged_at,
        acknowledged_by_display: receipt.acknowledged_by_display ?? null,
      });
    } catch (err) {
      if (current !== request.current) return;
      if (err instanceof ApiError && err.status === 409) {
        // Never acknowledge a new revision until the clinician reviews it.
        setNotice('The topics changed. Check the updated list before marking it reviewed.');
        setReload((value) => value + 1);
      } else if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        setAgenda(null);
        setError('The shared topics or your permission to review them are no longer available.');
      } else {
        setNotice('Couldn’t confirm your review. Try again.');
      }
    } finally {
      if (current === request.current) setReviewing(false);
    }
  }

  return (
    <div className="tab-card span-full" data-testid="pre-visit-agenda-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon icon={CalendarCheck} size="md" />
          <h3 className="tab-section-title" style={{ margin: 0 }}>
            Shared Pre-Visit Agenda
          </h3>
        </div>
        <button
          type="button"
          className="btn secondary"
          onClick={onOpenMessages}
          style={{ fontSize: 'var(--text-sm)' }}
        >
          <Icon icon={MessageSquare} size="sm" />
          Message Care Thread
        </button>
      </div>

      {loading ? (
        <p role="status" style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)', margin: 0 }}>
          Checking for shared pre-visit agenda…
        </p>
      ) : error ? (
        <div role="alert" style={{ display: 'flex', gap: 12, alignItems: 'center', color: 'var(--warning)' }}>
          {error}
          <button className="btn secondary" type="button" onClick={() => setReload((value) => value + 1)}>Try again</button>
        </div>
      ) : !agenda ? (
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)', margin: 0 }}>
          No shared visit topics are available to you. Patients choose which topics to share.
        </p>
      ) : (
        <div>
          {notice && !agenda.acknowledged_at && (
            <p role="alert" style={{ color: 'var(--warning)', marginBottom: 10 }}>{notice}</p>
          )}
          {agenda.shared_at && (
            <div style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', marginBottom: 10 }}>
              Shared {new Date(agenda.shared_at).toLocaleString()} · {agenda.items.length}{' '}
              {agenda.items.length === 1 ? 'topic' : 'topics'} selected by patient
            </div>
          )}
          {agenda.items.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)', margin: 0 }}>
              Patient shared their agenda with no specific topics checked.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {agenda.items.map((item) => (
                <div
                  key={item.id}
                  className="tab-inner-card"
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 0, padding: '10px 12px' }}
                >
                  <span style={{ color: 'var(--text-secondary)', marginTop: 2 }}>
                    <Icon icon={CheckCircle2} size="sm" />
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
                      {item.text}
                    </div>
                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 2 }}>
                      {item.source === 'auto' ? 'Suggested from 14-day summary · kept by patient' : 'Added by patient'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {agenda.acknowledged_at ? (
            <div role="status" style={{ marginTop: 12, color: 'var(--safe)', fontSize: 'var(--text-sm)' }}>
              Reviewed by {agenda.acknowledged_by_display || 'care team'} ·{' '}
              <time dateTime={agenda.acknowledged_at}>{new Date(agenda.acknowledged_at).toLocaleString()}</time>
            </div>
          ) : agenda.can_review === true && agenda.items.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 12 }}>
              <button type="button" className="btn primary" onClick={() => void acknowledge()}
                style={{ minHeight: 40, fontSize: 'var(--text-base)' }} disabled={reviewing} aria-describedby="visit-review-visibility">
                <Icon icon={CheckCircle2} size="sm" />
                {reviewing ? 'Saving review…' : 'Mark as reviewed'}
              </button>
              <span id="visit-review-visibility" style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                The patient will see who reviewed these topics and when.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
