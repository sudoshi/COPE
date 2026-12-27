// =============================================================================
// COPE Web — Clinician Secure Messaging Page (Wave 2.1)
// Wired to live /api/v1/messages with non-crisis expectation banner,
// care-team thread scoping, distinct delivery/read state, and idempotent send.
// =============================================================================

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageSquare, Send, ShieldAlert, CheckCheck, Clock } from 'lucide-react';
import { api, ApiError } from '../services/api.js';
import { useAuthStore } from '../stores/auth.js';
import { Icon } from '../components/ui/Icon.js';

interface ThreadSummary {
  id: string;
  patient_id: string;
  /** Present on list rows. */
  patient_first_name?: string;
  patient_last_name?: string;
  subject: string | null;
  status: string;
  response_expectation_hours: number;
  response_expectation_copy?: string;
  last_message_at: string | null;
  message_count: number;
  unread_count: number;
}

interface ThreadListResponse {
  items: ThreadSummary[];
  total: number;
  page: number;
  limit: number;
  has_next: boolean;
}

interface ThreadMessage {
  id: string;
  thread_id: string;
  sender_type: 'patient' | 'clinician' | 'system';
  sender_id: string;
  message_type: string;
  body: string;
  created_at: string;
  acknowledged_at?: string | null;
  acknowledged_by_display?: string | null;
}

interface ReadReceipt {
  reader_type: 'patient' | 'clinician';
  reader_id: string;
  last_read_message_id: string;
  read_at: string;
}

interface PromptTemplate {
  key: string;
  suggested_body: string;
  quick_replies: { id: string; label: string }[];
}

interface ThreadDetailResponse {
  thread: ThreadSummary;
  can_acknowledge?: boolean;
  messages: ThreadMessage[];
  read_receipts: ReadReceipt[];
  page: number;
  has_next: boolean;
}

function patientName(thread: ThreadSummary | undefined): string {
  const name = [thread?.patient_first_name, thread?.patient_last_name].filter(Boolean).join(' ');
  return name || 'Unknown patient';
}

// Reading a thread updates its read cursor. Only this explicit action tells the
// patient that a member of their care team acknowledged this specific message.
function MessageAcknowledgement({
  message, thread, token, canAcknowledge, onUnavailable,
}: {
  message: ThreadMessage;
  thread: ThreadSummary;
  token: string;
  canAcknowledge: boolean;
  onUnavailable: () => void;
}) {
  const hintId = useId();
  const action = useRef<HTMLButtonElement>(null);
  const [receipt, setReceipt] = useState<ThreadMessage | null>(null);
  const [state, setState] = useState<'idle' | 'pending' | 'failed'>('idle');
  if (
    message.thread_id !== thread.id || message.sender_type !== 'patient' ||
    message.sender_id !== thread.patient_id ||
    !['text', 'checkin_response'].includes(message.message_type)
  ) return null;

  const confirmed = receipt ?? message;
  if (confirmed.acknowledged_at) {
    return (
      <div role="status" style={{ marginTop: 8, fontSize: 'var(--text-sm)', color: 'var(--safe)' }}>
        Acknowledged by {confirmed.acknowledged_by_display || 'care team'} ·{' '}
        <time dateTime={confirmed.acknowledged_at}>{new Date(confirmed.acknowledged_at).toLocaleString()}</time>
      </div>
    );
  }
  if (!canAcknowledge || thread.status !== 'active') return null;

  async function acknowledge() {
    if (state === 'pending') return;
    setState('pending');
    try {
      const { message: updated } = await api.post<{ message: ThreadMessage }>(
        `/messages/${thread.id}/messages/${message.id}/acknowledge`, {}, token,
      );
      if (updated.id !== message.id || updated.thread_id !== thread.id ||
          updated.sender_type !== 'patient' || updated.sender_id !== thread.patient_id ||
          !updated.acknowledged_at) {
        throw new Error('Missing acknowledgement receipt');
      }
      setReceipt(updated);
      setState('idle');
    } catch (err) {
      // A denial for an action that has since disappeared must not close a
      // freshly reopened conversation, even if it has the same thread ID.
      if (!action.current) return;
      if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
        onUnavailable();
      } else {
        setState('failed');
      }
    }
  }

  return (
    <div style={{ marginTop: 10, fontSize: 'var(--text-sm)' }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <button ref={action} type="button" className="btn secondary" onClick={() => void acknowledge()}
          style={{ minHeight: 40, fontSize: 'var(--text-base)', color: 'var(--text-primary)' }}
          disabled={state === 'pending'} aria-describedby={hintId + ' message-body-' + message.id}>
          <Icon icon={CheckCheck} size="sm" />
          {state === 'pending' ? 'Acknowledging…' : 'Acknowledge'}
        </button>
        <span id={hintId} style={{ color: 'var(--text-secondary)' }}>Visible to the patient</span>
      </div>
      {state === 'failed' && (
        <div role="alert" style={{ marginTop: 6, color: 'var(--warning)' }}>
          Couldn’t confirm the acknowledgement. Try again.
        </div>
      )}
    </div>
  );
}

export function MessagesPage() {
  const token = useAuthStore((s) => s.accessToken);
  const clinicianId = useAuthStore((s) => s.clinicianId);
  const orgId = useAuthStore((s) => s.orgId);
  const role = useAuthStore((s) => s.role);
  const [searchParams] = useSearchParams();
  const patientFilter = searchParams.get('patientId');
  if (!token || role === 'patient') return null;
  return <MessagesInbox key={JSON.stringify([orgId, clinicianId, patientFilter])} token={token} patientFilter={patientFilter} />;
}

function MessagesInbox({ token, patientFilter }: { token: string; patientFilter: string | null }) {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ThreadDetailResponse | null>(null);
  const [draft, setDraftText] = useState('');
  // One id per composed message, kept across retries so a lost response
  // cannot deliver the same message twice. Any edit makes a new message.
  const clientMessageId = useRef<string | null>(null);
  const setDraft = (text: string) => {
    clientMessageId.current = null;
    setDraftText(text);
  };
  // The conversation the clinician is looking at right now; late responses
  // for any other conversation are discarded.
  const activeThreadId = useRef<string | null>(null);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const sendRequest = useRef(0);
  const selectedThread = threads.find((thread) => thread.id === selectedId);
  const selectedPatientId = selectedThread?.patient_id;
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>('');
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadThreads = useCallback(async () => {
    const request = ++listRequest.current;
    setLoadingThreads(true);
    setError('');
    try {
      const qs = patientFilter ? `?patient_id=${encodeURIComponent(patientFilter)}` : '';
      const res = await api.get<ThreadListResponse>(`/messages${qs}`, token);
      if (request !== listRequest.current) return;
      const scoped = res.items.filter((thread) => !patientFilter || thread.patient_id === patientFilter);
      setThreads(scoped);
      setSelectedId((current) =>
        current && scoped.some((t) => t.id === current) ? current : (scoped[0]?.id ?? null),
      );
    } catch {
      if (request === listRequest.current) setError('Unable to load care-team message threads.');
    } finally {
      if (request === listRequest.current) setLoadingThreads(false);
    }
  }, [token, patientFilter]);

  useEffect(() => {
    void loadThreads();
    return () => { listRequest.current++; };
  }, [loadThreads]);

  useEffect(() => {
    if (!token) return;
    void api
      .get<{ items: PromptTemplate[] }>('/messages/prompt-templates', token)
      .then((res) => setTemplates(res.items ?? []))
      .catch(() => { /* optional enhancement */ });
  }, [token]);

  const loadThreadDetail = useCallback(
    async (threadId: string, page = 1) => {
      if (!selectedPatientId || threadId !== selectedId) return;
      const request = ++detailRequest.current;
      setLoadingDetail(true);
      setError('');
      try {
        const res = await api.get<ThreadDetailResponse>(`/messages/${threadId}${page > 1 ? '?page=' + page : ''}`, token);
        if (request !== detailRequest.current || activeThreadId.current !== threadId) return;
        if (res.thread.id !== threadId || res.thread.patient_id !== selectedPatientId ||
            res.messages.some((message) => message.thread_id !== threadId)) {
          setDetail(null);
          throw new Error('Incorrect conversation');
        }
        setDetail((previous) => page > 1 && previous?.thread.id === threadId
          ? { ...res, messages: [...previous.messages, ...res.messages] }
          : res);
        const latest = res.messages[res.messages.length - 1];
        if (latest) {
          void api
            .post(`/messages/${threadId}/read`, { last_read_message_id: latest.id }, token)
            .catch(() => { /* best effort */ });
        }
      } catch (err) {
        if (request !== detailRequest.current) return;
        if (err instanceof ApiError && [401, 403, 404].includes(err.status)) {
          setDetail(null);
          setError('This conversation is no longer available to you.');
        } else {
          setDetail((previous) => previous && { ...previous, can_acknowledge: false });
          setError('Unable to open this message thread.');
        }
      } finally {
        if (request === detailRequest.current) setLoadingDetail(false);
      }
    },
    [token, selectedId, selectedPatientId],
  );

  useEffect(() => {
    // Never leave one patient's conversation, or a note written for them, on
    // screen while another conversation is selected.
    activeThreadId.current = selectedId;
    setDetail(null);
    setDraft('');
    setSending(false);
    setSelectedTemplateKey('');
    return () => {
      activeThreadId.current = null;
      sendRequest.current++;
    };
  }, [selectedId, selectedPatientId]);

  // Separate from the reset above: a routine token refresh reloads the
  // conversation but must not discard what the clinician is typing.
  useEffect(() => {
    if (selectedId) {
      void loadThreadDetail(selectedId);
    }
    return () => { detailRequest.current++; };
  }, [selectedId, loadThreadDetail]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    // Always send to the conversation on screen.
    const threadId = detail?.thread.id;
    if (!threadId || threadId !== selectedId || detail.thread.status !== 'active' ||
        selectedThread?.patient_id !== detail.thread.patient_id || !draft.trim() || sending) return;
    clientMessageId.current ??= crypto.randomUUID();
    const request = ++sendRequest.current;
    setSending(true);
    setError('');
    try {
      const payload: Record<string, unknown> = {
        body: draft.trim(),
        client_message_id: clientMessageId.current,
      };
      if (selectedTemplateKey) {
        payload.message_type = 'checkin_prompt';
        payload.structured_data = { template_key: selectedTemplateKey };
      }
      await api.post(`/messages/${threadId}/messages`, payload, token);
      if (request !== sendRequest.current) return;
      setDraft('');
      setSelectedTemplateKey('');
      await loadThreadDetail(threadId);
      if (request === sendRequest.current) await loadThreads();
    } catch {
      if (request === sendRequest.current) {
        setError('Couldn’t confirm the message. Your draft is preserved.');
      }
    } finally {
      if (request === sendRequest.current) setSending(false);
    }
  };

  const selectedPatientName = patientName(selectedThread);
  const patientReadId = detail?.read_receipts.find((r) => r.reader_type === 'patient')?.last_read_message_id;

  return (
    <div className="content-area" data-testid="messages-page">
      {/* Non-crisis clinical expectation banner */}
      <div
        className="panel"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          marginBottom: 16,
          padding: '12px 16px',
        }}
      >
        <Icon icon={ShieldAlert} size="md" />
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text-primary)' }}>Asynchronous care-team messaging (not a crisis channel).</strong>{' '}
          Crisis-language detection automatically surfaces 988 / 741741 resources to patients and opens an audited alert.
        </div>
      </div>

      {error && (
        <div role="alert" style={{ color: 'var(--warning)', fontSize: 'var(--text-sm)', marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(230px, 33%) minmax(0, 1fr)', gap: 16, minHeight: 520 }}>
        {/* Left: Thread list */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Icon icon={MessageSquare} size="md" />
            <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
              Care Threads ({threads.length})
            </span>
          </div>

          {loadingThreads ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>Loading threads…</div>
          ) : threads.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>
              No care-team message threads yet.
            </div>
          ) : (
            threads.map((t) => {
              const active = t.id === selectedId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  aria-pressed={active}
                  className="tab-inner-card"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    borderColor: active ? 'var(--primary)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--text-primary)' }}>
                      {patientName(t)}
                    </span>
                    {t.unread_count > 0 && (
                      <span className="nav-badge warning">{t.unread_count}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 4 }}>
                    {t.subject || 'Care Team Thread'} · {t.message_count} {t.message_count === 1 ? 'message' : 'messages'} · {t.status}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right: Active thread */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          {!selectedThread || detail?.thread.id !== selectedThread.id || detail.thread.patient_id !== selectedThread.patient_id ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', padding: 24 }}>
              {loadingDetail ? 'Loading conversation…' : 'Select a care thread to view messages.'}
              {selectedId && !loadingDetail && error && (
                <button type="button" className="btn secondary" style={{ marginTop: 12 }}
                  onClick={() => void loadThreadDetail(selectedId)}>Reload conversation</button>
              )}
            </div>
          ) : (
            <>
              <div>
                <div style={{ borderBottom: '1px solid var(--border)', paddingBottom: 10, marginBottom: 12 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-lg)' }}>
                    {selectedPatientName}
                  </div>
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                    {detail.thread.subject || 'Care Team Thread'}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-muted)', fontSize: 'var(--text-xs)', marginTop: 4 }}>
                    <Icon icon={Clock} size="sm" />
                    {detail.thread.response_expectation_copy ??
                      `Response expectation: within ${detail.thread.response_expectation_hours}h`}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 380, overflowY: 'auto', paddingRight: 4 }}>
                  {detail.messages.map((m) => {
                    const isClinician = m.sender_type === 'clinician';
                    const isReadByPatient = isClinician && patientReadId === m.id;
                    return (
                      <div
                        key={m.id}
                        className="tab-inner-card"
                        style={{
                          alignSelf: isClinician ? 'flex-end' : 'flex-start',
                          maxWidth: '80%',
                          borderColor: isClinician ? 'var(--primary)' : undefined,
                        }}
                      >
                        <div id={'message-body-' + m.id} style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                          {m.body}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                          <span>{isClinician ? 'Care team' : m.sender_type === 'system' ? 'System' : 'Patient'} · {new Date(m.created_at).toLocaleString()}</span>
                          {isClinician && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Icon icon={CheckCheck} size="sm" />
                              {isReadByPatient ? 'Read' : 'Sent'}
                            </span>
                          )}
                        </div>
                        <MessageAcknowledgement
                          message={m} thread={detail.thread} token={token}
                          canAcknowledge={!loadingDetail && detail.can_acknowledge === true}
                          onUnavailable={() => {
                            if (activeThreadId.current !== m.thread_id) return;
                            detailRequest.current++;
                            setLoadingDetail(false);
                            setDetail(null);
                            setError('Acknowledgement is no longer available for this conversation.');
                          }}
                        />
                      </div>
                    );
                  })}
                  {detail.has_next && (
                    <button className="btn secondary" type="button" disabled={loadingDetail}
                      onClick={() => void loadThreadDetail(detail.thread.id, detail.page + 1)}>
                      {loadingDetail ? 'Loading…' : 'Load newer messages'}
                    </button>
                  )}
                </div>
              </div>

              <form onSubmit={(e) => void handleSend(e)} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                {templates.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <label htmlFor="prompt-template-select" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                      Structured check-in prompt (optional):
                    </label>
                    <select
                      id="prompt-template-select"
                      className="form-input"
                      disabled={sending || detail.thread.status !== 'active'}
                      value={selectedTemplateKey}
                      onChange={(e) => {
                        const key = e.target.value;
                        setSelectedTemplateKey(key);
                        const tpl = templates.find((item) => item.key === key);
                        if (tpl) setDraft(tpl.suggested_body);
                      }}
                      style={{ fontSize: 'var(--text-sm)', padding: '6px 10px' }}
                    >
                      <option value="">Regular message</option>
                      {templates.map((tpl) => (
                        <option key={tpl.key} value={tpl.key}>
                          {tpl.suggested_body}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <input
                    type="text"
                    className="form-input"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={`Write a warm, clear note to ${selectedPatientName}…`}
                    aria-label={`Message to ${selectedPatientName}`}
                    disabled={sending || detail.thread.status !== 'active'}
                    style={{ flex: '1 1 170px', fontSize: 'var(--text-base)', padding: '8px 12px' }}
                  />
                  <button
                    type="submit"
                    className="btn primary"
                    disabled={sending || !draft.trim() || detail.thread.status !== 'active'}
                    style={{ minHeight: 40, fontSize: 'var(--text-base)' }}
                  >
                    <Icon icon={Send} size="sm" />
                    {sending ? 'Sending…' : selectedTemplateKey ? 'Send Prompt' : 'Send'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
