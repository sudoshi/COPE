// =============================================================================
// COPE Web — Shared Pre-Visit Agenda Card (Wave 3.1)
// Reads GET /api/v1/pre-visit/patient/:patientId — respects patient sovereignty:
// clinicians only see items the patient explicitly included and shared.
// =============================================================================

import { useEffect, useState } from 'react';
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
  updated_at: string;
}

export function PreVisitAgendaCard({
  patientId,
  token,
  onOpenMessages,
}: {
  patientId: string;
  token: string | null;
  onOpenMessages: () => void;
}) {
  const [agenda, setAgenda] = useState<SharedPreVisitAgenda | null>(null);
  const [notShared, setNotShared] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token || !patientId) return;
    let active = true;
    setLoading(true);
    setError('');
    setNotShared(false);

    void api
      .get<SharedPreVisitAgenda>(`/pre-visit/patient/${patientId}`, token)
      .then((res) => {
        if (!active) return;
        setAgenda(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          setNotShared(true);
          setAgenda(null);
        } else {
          setError('Unable to load shared pre-visit agenda.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [patientId, token]);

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
          className="topbar-btn"
          onClick={onOpenMessages}
          style={{ fontSize: 'var(--text-sm)' }}
        >
          <Icon icon={MessageSquare} size="sm" />
          Message Care Thread
        </button>
      </div>

      {loading ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', margin: 0 }}>
          Checking for shared pre-visit agenda…
        </p>
      ) : error ? (
        <p style={{ color: 'var(--warning)', fontSize: 'var(--text-base)', margin: 0 }}>
          {error}
        </p>
      ) : notShared || !agenda ? (
        <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', margin: 0 }}>
          No pre-visit agenda shared yet. Patients choose which topics to include and share before visits.
        </p>
      ) : (
        <div>
          {agenda.shared_at && (
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)', marginBottom: 10 }}>
              Shared {new Date(agenda.shared_at).toLocaleString()} · {agenda.items.length}{' '}
              {agenda.items.length === 1 ? 'topic' : 'topics'} selected by patient
            </div>
          )}
          {agenda.items.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', margin: 0 }}>
              Patient shared their agenda with no specific topics checked.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {agenda.items.map((item) => (
                <div
                  key={item.id}
                  className="tab-inner-card"
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}
                >
                  <span style={{ color: 'var(--primary)', marginTop: 2 }}>
                    <Icon icon={CheckCircle2} size="sm" />
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)' }}>
                      {item.text}
                    </div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 2 }}>
                      {item.source === 'auto' ? 'Suggested from 14-day summary · kept by patient' : 'Added by patient'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
