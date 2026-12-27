import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Compass, Send } from 'lucide-react';
import { api, ApiError } from '../services/api.js';
import { Icon } from './ui/Icon.js';

interface Takeaway {
  id: string;
  text: string;
  clinician_display: string;
  created_at: string;
}

interface TakeawayProps {
  patientId: string;
  patientName: string;
  token: string | null;
}

const limit = 280;
type FocusState = 'loading' | 'unavailable' | 'restricted' | 'ready' | 'posting' | 'failed'
  | 'checking' | 'unconfirmed' | 'shared' | 'superseded' | 'conflict';

function accessUnavailable(err: unknown): boolean {
  return err instanceof ApiError && [401, 403, 404].includes(err.status);
}

export function VisitTakeaway(props: TakeawayProps) {
  if (!props.token || !props.patientId) return null;
  return <TakeawayEditor key={props.patientId} {...props} token={props.token} />;
}

function TakeawayEditor({ patientId, patientName, token }: TakeawayProps & { token: string }) {
  const path = `/pre-visit/patient/${patientId}/takeaway`;
  const id = useId();
  const [latest, setLatest] = useState<Takeaway | null>(null);
  const [draft, setDraft] = useState('');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<FocusState>('loading');
  const request = useRef(0);
  const mutationId = useRef<string | null>(null);
  const saved = useRef<Takeaway | null>(null);
  const posting = state === 'posting';
  const verifying = state === 'checking' || state === 'unconfirmed';

  useEffect(() => {
    const current = ++request.current;
    const publication = saved.current;
    setState(publication ? 'checking' : 'loading');
    setLatest(null);
    void api.get<{ takeaway: Takeaway | null }>(path, token)
      .then(({ takeaway }) => {
        if (current !== request.current) return;
        if (!publication) {
          setLatest(takeaway);
          setState('ready');
          return;
        }
        // A retried POST returns that publication's receipt, even when another
        // clinician has since shared a different focus. Only GET is current.
        if (!takeaway?.id || !takeaway.text || !Number.isFinite(Date.parse(takeaway.created_at)) ||
            Date.parse(takeaway.created_at) < Date.parse(publication.created_at) ||
            (takeaway.id === publication.id && takeaway.text !== publication.text)) {
          setState('unconfirmed');
          return;
        }
        setLatest(takeaway);
        setDraft('');
        saved.current = null;
        mutationId.current = null;
        setState(takeaway.id === publication.id ? 'shared' : 'superseded');
      })
      .catch((err: unknown) => {
        if (current !== request.current) return;
        setState(accessUnavailable(err) ? 'restricted' : publication ? 'unconfirmed' : 'unavailable');
      });
    return () => { request.current++; };
  }, [path, token, reload]);

  async function share(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || text.length > limit || posting || saved.current) return;
    const current = ++request.current;
    setState('posting');
    try {
      // Keep the same key when a response is lost. Editing creates a new intent.
      mutationId.current ??= crypto.randomUUID();
      const { takeaway } = await api.post<{ takeaway: Takeaway | null }>(
        path, { text, client_mutation_id: mutationId.current }, token,
      );
      if (current !== request.current) return;
      if (!takeaway?.id || takeaway.text !== text || !Number.isFinite(Date.parse(takeaway.created_at))) {
        throw new Error('Missing saved focus');
      }
      saved.current = takeaway;
      setState('checking');
      setReload((value) => value + 1);
    } catch (err) {
      if (current !== request.current) return;
      if (err instanceof ApiError && err.status === 409) {
        mutationId.current = null;
        setState('conflict');
      } else {
        setState(accessUnavailable(err) ? 'restricted' : 'failed');
      }
    }
  }

  return (
    <section className="tab-card span-full" aria-labelledby={id + '-title'}>
      <h3 id={id + '-title'} className="tab-section-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <Icon icon={Compass} size="md" />
        Focus for the week
      </h3>
      <p id={id + '-audience'} style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)', margin: '0 0 12px' }}>
        Visible to <strong>{patientName}</strong> in COPE and to their care team.
      </p>
      {state === 'loading' ? (
        <div role="status">Checking for a shared focus…</div>
      ) : state === 'unavailable' || state === 'restricted' || state === 'conflict' ? (
        <div role="alert" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', color: 'var(--warning)' }}>
          {state === 'restricted' ? 'This focus is unavailable to you.'
            : state === 'conflict' ? 'Couldn’t match this publication. Refresh the latest focus before sharing again.'
            : 'Couldn’t load the latest focus.'}
          <button type="button" className="btn secondary" onClick={() => setReload((value) => value + 1)}>Try again</button>
        </div>
      ) : (
        <>
          {latest && (
            <div className="tab-inner-card" style={{ marginBottom: 12 }}>
              <p style={{ margin: '0 0 6px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 'var(--text-base)' }}>
                {latest.text}
              </p>
              <div style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
                Shared by {latest.clinician_display || 'care team'} ·{' '}
                <time dateTime={latest.created_at}>{new Date(latest.created_at).toLocaleString()}</time>
              </div>
            </div>
          )}
          <form onSubmit={(event) => void share(event)} style={{ display: 'grid', gap: 8 }}>
            <label htmlFor={id} style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
              {latest ? 'Share a new focus' : 'One small step you agreed on together'}
            </label>
            <textarea className="form-input" id={id} rows={2} maxLength={limit} value={draft} disabled={posting} readOnly={verifying}
              aria-describedby={id + '-audience ' + id + '-count'}
              placeholder="In a sentence or two, describe what you discussed."
              onChange={(event) => {
                mutationId.current = null;
                setDraft(event.target.value);
                setState('ready');
              }}
              style={{ resize: 'vertical', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 'var(--text-sm)' }}>
              <span id={id + '-count'} style={{ color: 'var(--text-secondary)', marginRight: 'auto' }}>{draft.length}/{limit}</span>
              {state === 'failed' && <span role="alert" style={{ color: 'var(--warning)' }}>Couldn’t confirm sharing. Your draft is here to retry.</span>}
              {state === 'shared' && <span role="status" style={{ color: 'var(--safe)' }}>Shared with {patientName}.</span>}
              {state === 'superseded' && <span role="status">Saved. A newer focus is visible to {patientName}.</span>}
              {verifying ? (
                state === 'checking' ? <span role="status">Checking what {patientName} can see…</span> : (
                  <>
                    <span role="alert">Saved, but couldn’t confirm which focus is visible. Your draft is preserved.</span>
                    <button type="button" className="btn secondary" onClick={() => setReload((value) => value + 1)}>Check latest focus</button>
                  </>
                )
              ) : (
                <button type="submit" className="btn primary" style={{ minHeight: 40, fontSize: 'var(--text-base)' }}
                  disabled={posting || !draft.trim() || draft.length > limit}>
                  <Icon icon={Send} size="sm" />
                  {posting ? 'Sharing…' : 'Share with patient'}
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </section>
  );
}
