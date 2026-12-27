// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const query = vi.hoisted(() => new URLSearchParams());
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'clinician', clinicianId: 'c', orgId: 'org', accessToken: 'token' }));
vi.mock('../services/api.js', () => ({
  api, ApiError: class extends Error {
    constructor(readonly code: string, message: string, readonly status: number) { super(message); }
  },
}));
vi.mock('../stores/auth.js', () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));
vi.mock('../components/ui/Icon.js', () => ({ Icon: () => null }));
vi.mock('react-router-dom', () => ({ useSearchParams: () => [query] }));

import { MessagesPage } from './MessagesPage.js';
import { ApiError } from '../services/api.js';

const when = '2026-12-22T11:11:22.333Z';
const thread = (id: string) => ({
  id, patient_id: 'patient-' + id, patient_first_name: 'Test', patient_last_name: id,
  status: 'active', subject: 'Follow up', response_expectation_hours: 48, unread_count: 0, message_count: 1,
});
const message = (id: string) => ({
  id: 'note-' + id, body: 'Message for ' + id, thread_id: id,
  sender_id: 'patient-' + id, sender_type: 'patient', message_type: 'text', created_at: when,
});
const detail = (id: string) => ({ thread: thread(id), messages: [message(id)], read_receipts: [], page: 1, can_acknowledge: true });
const acknowledged = { ...message('a'), acknowledged_at: when, acknowledged_by_display: 'Test Clinician' };
const ackPath = '/messages/a/messages/note-a/acknowledge';
const actions = () => api.post.mock.calls.filter(([path]) => String(path).endsWith('/acknowledge'));
const acknowledge = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Acknowledge' });
const list = { items: [thread('a'), thread('b')] };
let first: () => Promise<unknown>;

beforeEach(() => {
  query.delete('patientId');
  auth.role = 'clinician';
  first = async () => detail('a');
  api.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/messages/prompt-templates') return { items: [] };
    if (path === '/messages/a') return first();
    if (path === '/messages/b') return detail('b');
    if (path === '/messages/a?page=2') return { ...detail('a'), page: 2, messages: [{ ...message('a'), id: 'newer', body: 'Newer' }] };
    return list;
  });
  api.post.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe('Clinician acknowledgement', () => {
  it('distinguishes the read cursor from an explicit patient-visible action and accepts only a server receipt', async () => {
    let confirm!: (value: unknown) => void;
    api.post.mockImplementation((path: string) => path === ackPath
      ? new Promise((resolve) => { confirm = resolve; }) : Promise.resolve({}));
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    expect(api.post).toHaveBeenCalledWith('/messages/a/read', { last_read_message_id: 'note-a' }, 'token');
    expect(actions()).toHaveLength(0);
    fireEvent.click(acknowledge());
    expect(actions()).toEqual([[ackPath, {}, 'token']]);
    const pending = screen.getByRole<HTMLButtonElement>('button', { name: 'Acknowledging…' });
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    expect(actions()).toHaveLength(1);
    expect(screen.queryByText(/Acknowledged by/)).toBeNull();
    await act(async () => confirm({ message: acknowledged }));
    expect(screen.getByText(/Acknowledged by Test Clinician/).querySelector('time')?.dateTime).toBe(when);
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  it('offers only a valid incoming patient message, never system, outgoing, unrelated or already acknowledged messages', async () => {
    first = async () => ({ ...detail('a'), messages: [
      acknowledged,
      { ...message('a'), id: 'system', sender_type: 'system', message_type: 'system' },
      { ...message('a'), id: 'clinician', sender_type: 'clinician', sender_id: 'c' },
      { ...message('a'), id: 'other', sender_id: 'patient-b' },
      { ...message('a'), id: 'response', message_type: 'checkin_response' },
    ] });
    render(<MessagesPage />);
    await screen.findByText(/Acknowledged by Test Clinician/);
    expect(screen.getAllByRole('button', { name: 'Acknowledge' })).toHaveLength(1);
    fireEvent.click(acknowledge());
    expect(actions()[0]?.[0]).toBe('/messages/a/messages/response/acknowledge');
    await screen.findByRole('alert');
  });

  it('disables acknowledgement of closed conversations', async () => {
    first = async () => ({ ...detail('a'), thread: { ...thread('a'), status: 'closed' } });
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
  });

  it.each([false, undefined, 'true'])('requires explicit server eligibility, got %s', async (flag) => {
    first = async () => ({ ...detail('a'), can_acknowledge: flag });
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
    expect(actions()).toHaveLength(0);
  });

  it('removes actions and stale content if access changes during acknowledgement', async () => {
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    api.post.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Unavailable', 404));
    fireEvent.click(acknowledge());
    await screen.findByText(/Acknowledgement is no longer available/);
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).toBeNull();
    expect(screen.queryByText('Message for a')).toBeNull();
    expect(actions()).toHaveLength(1);
  });

  it('ignores a delayed denial from a previously closed instance of the same conversation', async () => {
    let deny!: (error: ApiError) => void;
    api.post.mockImplementation((path: string) => path === ackPath
      ? new Promise((_, reject) => { deny = reject; }) : Promise.resolve({}));
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    fireEvent.click(acknowledge());
    fireEvent.click(screen.getByRole('button', { name: /Test b/ }));
    await screen.findByText('Message for b');
    fireEvent.click(screen.getByRole('button', { name: /Test a/ }));
    await screen.findByText('Message for a');
    await act(async () => deny(new ApiError('NOT_FOUND', 'Unavailable', 404)));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Message for a')).toBeTruthy();
    expect(acknowledge()).toBeTruthy();
  });

  it('does not expose clinician actions in a patient session', () => {
    auth.role = 'patient';
    render(<MessagesPage />);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('does not clear a fresh draft when an earlier send finishes after switching away and back', async () => {
    let finish!: (value: unknown) => void;
    api.post.mockImplementation((path: string) => path === '/messages/a/messages'
      ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve({}));
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'First draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(screen.getByRole('button', { name: /Test b/ }));
    await screen.findByText('Message for b');
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Test a/ }));
    await screen.findByText('Message for a');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Second draft' } });
    await act(async () => finish({}));
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Second draft');
  });

  it('fails closed on mismatched detail and never advances the wrong read cursor', async () => {
    first = async () => detail('b');
    render(<MessagesPage />);
    await screen.findByRole('alert');
    expect(screen.queryByText('Message for b')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('permits retry after an unrelated receipt, and reaches new messages in longer threads', async () => {
    first = async () => ({ ...detail('a'), has_next: true });
    render(<MessagesPage />);
    await screen.findByText('Message for a');
    api.post.mockResolvedValueOnce({ message: { ...acknowledged, thread_id: 'b' } });
    fireEvent.click(acknowledge());
    await screen.findByRole('alert');
    api.post.mockResolvedValueOnce({ message: acknowledged });
    fireEvent.click(acknowledge());
    await screen.findByText(/Acknowledged by Test Clinician/);
    fireEvent.click(screen.getByRole('button', { name: 'Load newer messages' }));
    await screen.findByText('Newer');
    expect(screen.getByText('Message for a')).toBeTruthy();
    expect(acknowledge()).toBeTruthy();
    expect(actions()).toHaveLength(2);
  });

  it('separates routes, drafts and delayed receipts when the patient filter changes', async () => {
    let confirm!: (value: unknown) => void;
    api.post.mockImplementation((path: string) => path === ackPath
      ? new Promise((resolve) => { confirm = resolve; }) : Promise.resolve({}));
    query.set('patientId', 'patient-a');
    const view = render(<MessagesPage />);
    await screen.findByText('Message for a');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft for A only' } });
    fireEvent.click(acknowledge());
    query.set('patientId', 'patient-b');
    view.rerender(<MessagesPage />);
    expect(screen.queryByText('Message for a')).toBeNull();
    await screen.findByText('Message for b');
    await act(async () => confirm({ message: acknowledged }));
    expect(screen.queryByText(/Acknowledged by/)).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('');
    fireEvent.click(acknowledge());
    await waitFor(() => expect(actions()[1]?.[0]).toBe('/messages/b/messages/note-b/acknowledge'));
  });
});
