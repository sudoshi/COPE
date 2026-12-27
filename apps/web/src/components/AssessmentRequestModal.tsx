import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ASSESSMENT_DISPLAY_COPY,
  ASSESSMENT_SCALE_VALUES,
  type AssessmentScale,
} from '@cope/shared/constants';
import { api, ApiError } from '../services/api.js';
import { useAuthStore } from '../stores/auth.js';

interface RequestReceipt {
  sent: boolean;
  suppressed_reason?: string | null;
}

interface AssessmentRequestModalProps {
  patientId: string;
  patientName: string;
  onClose: () => void;
  onUnavailable: () => void;
  onSuccess: (receipt: RequestReceipt) => void;
}

export function AssessmentRequestModal(props: AssessmentRequestModalProps) {
  return <RequestDialog key={props.patientId} {...props} />;
}

function RequestDialog({ patientId, patientName, onClose, onSuccess, onUnavailable }: AssessmentRequestModalProps) {
  const token = useAuthStore((s) => s.accessToken);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selectedScale, setSelectedScale] = useState<AssessmentScale>('PHQ-9');
  const [customMessage, setCustomMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const display = ASSESSMENT_DISPLAY_COPY[selectedScale];

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  async function requestAssessment() {
    if (!token || !patientId || sending || customMessage.length > 200) return;
    setSending(true);
    setError('');
    const message = customMessage.trim();
    try {
      const result = await api.post<RequestReceipt>(
        '/notifications/send-assessment-request',
        { patient_id: patientId, scale: selectedScale, ...(message && { message }) },
        token,
      );
      if (typeof result?.sent !== 'boolean') throw new Error('Missing dispatch status');
      // A successful request can be saved even when no push was sent.
      if (dialog.current?.open) onSuccess(result);
    } catch (err) {
      if (!dialog.current?.open) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        onUnavailable();
        return;
      }
      setError('Couldn’t confirm the request. Check the patient’s record before trying again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="modal-content"
      data-testid="assessment-modal"
      aria-labelledby={id + '-title'}
      aria-describedby={id + '-recipient'}
      onCancel={(event) => {
        event.preventDefault();
        if (!sending) onClose();
      }}
      style={{ margin: 'auto', padding: 0, width: 'min(520px, calc(100vw - 32px))', color: 'var(--text-primary)' }}
    >
      <header className="modal-header">
        <div>
          <h2 id={id + '-title'} className="modal-title">Request Assessment</h2>
          <div id={id + '-recipient'} className="modal-subtitle" style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-base)' }}>
            For {patientName}
          </div>
        </div>
        <button className="modal-close" type="button" aria-label="Close request" onClick={onClose} disabled={sending}>×</button>
      </header>
      <div className="modal-body" style={{ display: 'grid', gap: 16 }}>
        <div>
          <label htmlFor={id + '-scale'} style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Assessment
          </label>
          <select id={id + '-scale'} className="form-input" value={selectedScale} disabled={sending}
            onChange={(event) => setSelectedScale(event.target.value as AssessmentScale)}>
            {ASSESSMENT_SCALE_VALUES.map((scale) => (
              <option key={scale} value={scale}>
                {ASSESSMENT_DISPLAY_COPY[scale].clinicianLabel} · {ASSESSMENT_DISPLAY_COPY[scale].patientTitle}
              </option>
            ))}
          </select>
          <div style={{ marginTop: 6, color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
            {display.clinicianDescription}
          </div>
        </div>
        <section className="tab-inner-card" aria-live="polite" style={{ marginBottom: 0 }}>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: 4 }}>What the patient sees</div>
          <strong>{display.patientTitle}</strong>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 'var(--text-base)' }}>{display.patientDescription}</p>
        </section>
        <div>
          <label htmlFor={id + '-message'} style={{ display: 'block', marginBottom: 6, fontWeight: 600 }}>
            Note to {patientName} (optional)
          </label>
          <textarea
            id={id + '-message'} value={customMessage} maxLength={200} rows={3} disabled={sending}
            aria-describedby={id + '-context ' + id + '-count'}
            placeholder="Why are you asking for this check-in now?"
            onChange={(event) => setCustomMessage(event.target.value)}
            className="form-input" style={{ boxSizing: 'border-box', resize: 'vertical' }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 4, fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
            <span id={id + '-context'}>Your note will appear with the request in COPE.</span>
            <span id={id + '-count'}>{customMessage.length}/200</span>
          </div>
        </div>
        {error && <div role="alert" style={{ color: 'var(--critical)' }}>{error}</div>}
      </div>
      <footer className="modal-footer" style={{ flexWrap: 'wrap' }}>
        <button className="btn secondary" type="button" disabled={sending} onClick={onClose}
          style={{ minHeight: 40, fontSize: 'var(--text-base)' }}>Cancel</button>
        <button className="btn primary" type="button" onClick={() => void requestAssessment()}
          style={{ minHeight: 40, fontSize: 'var(--text-base)' }}
          disabled={!token || !patientId || sending || customMessage.length > 200}>
          {sending ? 'Saving request…' : 'Request check-in'}
        </button>
      </footer>
    </dialog>
  );
}
