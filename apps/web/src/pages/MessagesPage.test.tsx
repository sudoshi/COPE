// @vitest-environment jsdom
// =============================================================================
// COPE Web — MessagesPage: a note must never reach the wrong patient
// =============================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

// The monorepo root holds the mobile app's older React, which hoisted packages
// load under vitest. Stub the two this page uses rather than mix React copies.
const params = vi.hoisted(() => new URLSearchParams());
vi.mock('react-router-dom', () => ({ useSearchParams: () => [params] }));
vi.mock('../components/ui/Icon.js', () => ({ Icon: () => null }));

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../services/api.js', () => ({ api }));
const auth = vi.hoisted(() => ({ accessToken: 'token-1' }));
vi.mock('../stores/auth.js', () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));

import { MessagesPage } from './MessagesPage.js';

const thread = (id: string, first: string) => ({
  id, patient_id: `p-${id}`, patient_first_name: first, patient_last_name: 'Test',
  subject: 'Check in', status: 'active', response_expectation_hours: 72,
  last_message_at: null, message_count: 1, unread_count: 0,
});
const detail = (id: string) => ({
  thread: { ...thread(id, ''), patient_first_name: undefined, patient_last_name: undefined },
  messages: [{
    id: `m-${id}`, thread_id: id, sender_type: 'patient', sender_id: 'x', message_type: 'text',
    body: `body of ${id}`, created_at: '2026-12-26T10:00:00Z',
  }],
  read_receipts: [],
});

/** Thread details stay pending until the test releases them. */
let release: Record<string, () => void>;
const page = () => <MessagesPage />;
const sends = () => api.post.mock.calls.filter(([path]) => String(path).endsWith('/messages'));
const input = (name: string) => screen.findByLabelText<HTMLInputElement>(`Message to ${name} Test`);

beforeEach(() => {
  release = {};
  auth.accessToken = 'token-1';
  api.post.mockReset().mockResolvedValue({});
  api.get.mockReset().mockImplementation((path: string) => {
    if (path === '/messages/prompt-templates') return Promise.resolve({ items: [] });
    if (path === '/messages') {
      return Promise.resolve({ items: [thread('a', 'Ana'), thread('b', 'Ben')], total: 2 });
    }
    const id = path.split('/').pop()!;
    return new Promise((done) => { release[id] = () => done(detail(id)); });
  });
});
afterEach(cleanup);

async function open(id: string) {
  await waitFor(() => expect(release[id]).toBeDefined());
  release[id]!();
  await screen.findByText(`body of ${id}`);
}

describe('MessagesPage', () => {
  it('names the patient in the list and beside the message box', async () => {
    render(page());
    await open('a');
    expect(screen.getAllByText('Ana Test').length).toBe(2); // list row + open conversation
    expect(screen.getByText('Ben Test')).toBeTruthy();
    expect(await input('Ana')).toBeTruthy();
  });

  it('removes the previous conversation and draft as soon as another is chosen', async () => {
    render(page());
    await open('a');
    fireEvent.change(await input('Ana'), { target: { value: 'for Ana only' } });
    fireEvent.click(screen.getByText('Ben Test'));

    // Ben is still loading: nothing of Ana's is visible and nothing can be sent.
    expect(screen.queryByText('body of a')).toBeNull();
    expect(screen.queryByRole('button', { name: /send/i })).toBeNull();

    await open('b');
    expect((await input('Ben')).value).toBe('');
  });

  it('ignores a late response for a conversation that is no longer selected', async () => {
    render(page());
    await waitFor(() => expect(release['a']).toBeDefined());
    fireEvent.click(await screen.findByText('Ben Test'));
    await open('b');
    release['a']!();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('body of a')).toBeNull();

    fireEvent.change(await input('Ben'), { target: { value: 'hello Ben' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() => expect(sends()).toHaveLength(1));
    expect(sends()[0]![0]).toBe('/messages/b/messages');
  });

  it('retries with the same message id, and uses a new one after an edit', async () => {
    api.post.mockImplementation((path: string) =>
      path.endsWith('/messages') ? Promise.reject(new Error('offline')) : Promise.resolve({}));
    render(page());
    await open('a');
    fireEvent.change(await input('Ana'), { target: { value: 'hi' } });
    const attempt = async (n: number) => {
      fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
      await waitFor(() => expect(sends()).toHaveLength(n));
      await screen.findByRole('button', { name: /^send$/i });
    };
    await attempt(1);
    await attempt(2);
    fireEvent.change(await input('Ana'), { target: { value: 'hi again' } });
    await attempt(3);
    const ids = sends().map(([, body]) => (body as { client_message_id: string }).client_message_id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('keeps the draft when the access token refreshes', async () => {
    const view = render(page());
    await open('a');
    fireEvent.change(await input('Ana'), { target: { value: 'half written' } });
    auth.accessToken = 'token-2';
    view.rerender(page());
    expect((await input('Ana')).value).toBe('half written');
  });
});
