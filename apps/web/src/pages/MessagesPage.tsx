// =============================================================================
// COPE Web — Clinician Secure Messaging Page (Wave 2.1)
// Wired to live /api/v1/messages with non-crisis expectation banner,
// care-team thread scoping, distinct delivery/read state, and idempotent send.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageSquare, Send, ShieldAlert, CheckCheck, Clock } from 'lucide-react';
import { api } from '../services/api.js';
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
  messages: ThreadMessage[];
  read_receipts: ReadReceipt[];
}

function patientName(thread: ThreadSummary | undefined): string {
  const name = [thread?.patient_first_name, thread?.patient_last_name].filter(Boolean).join(' ');
  return name || 'Unknown patient';
}

export function MessagesPage() {
  const token = useAuthStore((s) => s.accessToken);
  const [searchParams] = useSearchParams();
  const patientFilter = searchParams.get('patientId');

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
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>('');
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadThreads = useCallback(async () => {
    if (!token) return;
    setLoadingThreads(true);
    setError('');
    try {
      const qs = patientFilter ? `?patient_id=${encodeURIComponent(patientFilter)}` : '';
      const res = await api.get<ThreadListResponse>(`/messages${qs}`, token);
      setThreads(res.items);
      setSelectedId((current) =>
        current && res.items.some((t) => t.id === current) ? current : (res.items[0]?.id ?? null),
      );
    } catch {
      setError('Unable to load care-team message threads.');
    } finally {
      setLoadingThreads(false);
    }
  }, [token, patientFilter]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  useEffect(() => {
    if (!token) return;
    void api
      .get<{ items: PromptTemplate[] }>('/messages/prompt-templates', token)
      .then((res) => setTemplates(res.items ?? []))
      .catch(() => { /* optional enhancement */ });
  }, [token]);

  const loadThreadDetail = useCallback(
    async (threadId: string) => {
      if (!token) return;
      setLoadingDetail(true);
      setError('');
      try {
        const res = await api.get<ThreadDetailResponse>(`/messages/${threadId}`, token);
        if (activeThreadId.current !== threadId) return;
        setDetail(res);
        const latest = res.messages[res.messages.length - 1];
        if (latest) {
          void api
            .post(`/messages/${threadId}/read`, { last_read_message_id: latest.id }, token)
            .catch(() => { /* best effort */ });
        }
      } catch {
        if (activeThreadId.current === threadId) setError('Unable to open this message thread.');
      } finally {
        if (activeThreadId.current === threadId) setLoadingDetail(false);
      }
    },
    [token],
  );

  useEffect(() => {
    // Never leave one patient's conversation, or a note written for them, on
    // screen while another conversation is selected.
    activeThreadId.current = selectedId;
    setDetail(null);
    setDraft('');
    setSelectedTemplateKey('');
  }, [selectedId]);

  // Separate from the reset above: a routine token refresh reloads the
  // conversation but must not discard what the clinician is typing.
  useEffect(() => {
    if (selectedId) {
      void loadThreadDetail(selectedId);
    }
  }, [selectedId, loadThreadDetail]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    // Always send to the conversation on screen.
    const threadId = detail?.thread.id;
    if (!token || !threadId || threadId !== selectedId || !draft.trim() || sending) return;
    clientMessageId.current ??= crypto.randomUUID();
    const recipient = patientName(threads.find((t) => t.id === threadId));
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
      if (activeThreadId.current === threadId) {
        setDraft('');
        setSelectedTemplateKey('');
        await loadThreadDetail(threadId);
      }
      await loadThreads();
    } catch {
      setError(
        activeThreadId.current === threadId
          ? 'Message could not be sent. Your draft is preserved.'
          : `Your message to ${recipient} could not be confirmed. Please check that conversation.`,
      );
    } finally {
      setSending(false);
    }
  };

  const selectedPatientName = patientName(threads.find((t) => t.id === selectedId));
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
        <div style={{ color: 'var(--warning)', fontSize: 'var(--text-sm)', marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 16, minHeight: 520 }}>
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
                    {t.subject || 'Care Team Thread'} · {t.message_count} messages · {t.status}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right: Active thread */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          {!selectedId || !detail ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 'var(--text-base)', padding: 24 }}>
              {loadingDetail ? 'Loading conversation…' : 'Select a care thread to view messages.'}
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
                        <div style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                          {m.body}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 'var(--text-xs)', color: 'var(--text-muted)' }}>
                          <span>{isClinician ? 'Care team' : 'Patient'} · {new Date(m.created_at).toLocaleString()}</span>
                          {isClinician && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Icon icon={CheckCheck} size="sm" />
                              {isReadByPatient ? 'Read' : 'Sent'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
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
                      value={selectedTemplateKey}
                      onChange={(e) => {
                        const key = e.target.value;
                        setSelectedTemplateKey(key);
                        const tpl = templates.find((item) => item.key === key);
                        if (tpl) setDraft(tpl.suggested_body);
                      }}
                      style={{ fontSize: 'var(--text-xs)', padding: '4px 8px' }}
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
                <div style={{ display: 'flex', gap: 10 }}>
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={`Write a warm, clear note to ${selectedPatientName}…`}
                    aria-label={`Message to ${selectedPatientName}`}
                    disabled={sending || detail.thread.status !== 'active'}
                    style={{ flex: 1, fontSize: 'var(--text-base)', padding: '8px 12px' }}
                  />
                  <button
                    type="submit"
                    className="topbar-btn primary"
                    disabled={sending || !draft.trim() || detail.thread.status !== 'active'}
                    style={{ fontSize: 'var(--text-sm)' }}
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
