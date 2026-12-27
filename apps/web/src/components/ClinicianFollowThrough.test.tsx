// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const route = vi.hoisted(() => ({ patientId: 'a' }));
const auth = vi.hoisted(() => ({ accessToken: 'token', orgId: 'org', clinicianId: 'c' }));
vi.mock('../services/api.js', () => ({
  api, ApiError: class extends Error {
    constructor(readonly code: string, message: string, readonly status: number) { super(message); }
  },
}));
vi.mock('../stores/auth.js', () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));
vi.mock('../stores/ui.js', () => ({ uiActions: { setPatientName: vi.fn(), setPatientId: vi.fn() } }));
vi.mock('react-router-dom', () => ({ useParams: () => route, useNavigate: () => vi.fn() }));
vi.mock('./ui/Icon.js', () => ({ Icon: () => null }));
vi.mock('recharts', () => ({}));

import { ApiError } from '../services/api.js';
import { PatientDetailPage } from '../pages/PatientDetailPage.js';
import { PreVisitAgendaCard } from './PreVisitAgendaCard.js';
import { VisitTakeaway } from './VisitTakeaway.js';

const when = '2026-12-22T11:11:22.333Z';
const focusPath = '/pre-visit/patient/a/takeaway';
const receipt = { acknowledged_at: when, acknowledged_by_display: 'Test Clinician' };
const agenda = (revision: number, id = 'a') => ({
  id: 'agenda-' + id, patient_id: id, revision, updated_at: when, shared_at: when, can_review: true,
  items: [
    { id: '1', text: 'Topic ' + revision, source: 'patient', included: true },
    { id: '2', text: 'Private topic', source: 'patient', included: false },
  ],
});
const takeaway = (text: string) => ({ takeaway: { id: 'focus', text, clinician_display: 'Test Clinician', created_at: when } });
const topics = (id = 'a') => <PreVisitAgendaCard patientId={id} token="token" onOpenMessages={vi.fn()} />;
const focus = (id = 'a') => <VisitTakeaway patientId={id} patientName={'Test ' + id} token="token" />;
const review = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Mark as reviewed' });
const share = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Share with patient' });
const deferred = () => {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => { resolve = done; });
  return { promise, resolve };
};

beforeAll(() => {
  // jsdom 20 does not implement native dialog methods.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
beforeEach(() => {
  route.patientId = 'a';
  api.get.mockReset();
  api.post.mockReset();
});
afterEach(cleanup);

describe('Shared visit topics', () => {
  it('requests an explicit review of each revision and refreshes a conflict without replaying it', async () => {
    api.get.mockResolvedValueOnce(agenda(3)).mockResolvedValueOnce(agenda(4));
    api.post.mockRejectedValueOnce(new ApiError('CONFLICT', 'changed', 409))
      .mockResolvedValueOnce({ id: 'agenda-a', revision: 4, ...receipt });
    render(topics());
    await screen.findByText('Topic 3');
    expect(screen.queryByText('Private topic')).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(await review());
    await screen.findByText('Topic 4');
    expect(screen.queryByText('Topic 3')).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/changed/);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/pre-visit/patient/a/acknowledge', { revision: 3 }, 'token');
    fireEvent.click(await review());
    const confirmed = await screen.findByText(/Reviewed by Test Clinician/);
    expect(confirmed.querySelector('time')?.dateTime).toBe(when);
    expect(api.post).toHaveBeenLastCalledWith('/pre-visit/patient/a/acknowledge', { revision: 4 }, 'token');
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });

  it('does not show unshared or mismatched topics or authorize reviewing either', async () => {
    api.get.mockResolvedValueOnce(agenda(3, 'other')).mockRejectedValueOnce(new ApiError('NOT_FOUND', 'unshared', 404));
    render(topics());
    await screen.findByRole('alert');
    expect(screen.queryByText('Topic 3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/No shared visit topics are available/);
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([undefined, false, 'true'])('hides review without an explicit grant (%s)', async (flag) => {
    api.get.mockResolvedValueOnce({ ...agenda(6), can_review: flag });
    render(topics());
    await screen.findByText('Topic 6');
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('distinguishes lost access from a revision conflict, immediately hiding old topics', async () => {
    api.get.mockResolvedValueOnce(agenda(2));
    api.post.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Missing', 404));
    render(topics());
    fireEvent.click(await review());
    await screen.findByText(/permission to review/);
    expect(screen.queryByText('Topic 2')).toBeNull();
    expect(screen.queryByText(/topics changed/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('refetches if a receipt is incomplete and displays the confirmed reviewer', async () => {
    api.get.mockResolvedValueOnce(agenda(5)).mockResolvedValueOnce({ ...agenda(5), ...receipt });
    api.post.mockResolvedValueOnce({});
    render(topics());
    fireEvent.click(await review());
    await screen.findByText(/Reviewed by Test Clinician/);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('keeps a pending or failed review local to the selected patient', async () => {
    const pending = deferred();
    api.get.mockResolvedValueOnce(agenda(1)).mockResolvedValueOnce(agenda(2, 'b'));
    api.post.mockRejectedValueOnce(new Error()).mockReturnValueOnce(pending.promise);
    const view = render(topics());
    fireEvent.click(await review());
    await screen.findByRole('alert');
    fireEvent.click(await review());
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Saving review…' }).disabled).toBe(true);
    view.rerender(topics('b'));
    expect(screen.queryByText('Topic 1')).toBeNull();
    await screen.findByText('Topic 2');
    await act(async () => pending.resolve({ ...agenda(1), ...receipt }));
    expect(screen.queryByText(/Reviewed by/)).toBeNull();
    expect(await review()).toBeTruthy();
  });
});

describe('Patient-visible weekly focus', () => {
  it('shows the audience, latest focus and limits, preserving the same mutation ID after a lost response', async () => {
    api.get.mockResolvedValueOnce(takeaway('Previous idea')).mockResolvedValueOnce(takeaway('New idea'));
    api.post.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(takeaway('New idea'));
    render(focus());
    await screen.findByText('Previous idea');
    expect(screen.getByText(/Shared by Test Clinician/).querySelector('time')?.dateTime).toBe(when);
    expect(screen.getByText('Test a').parentElement?.textContent).toContain('their care team');
    const field = screen.getByRole<HTMLTextAreaElement>('textbox');
    expect(field.maxLength).toBe(280);
    fireEvent.change(field, { target: { value: '   ' } });
    expect(share().disabled).toBe(true);
    fireEvent.change(field, { target: { value: ' New idea ' } });
    fireEvent.click(share());
    await screen.findByRole('alert');
    expect(field.value).toBe(' New idea ');
    fireEvent.click(share());
    await screen.findByText('Shared with Test a.');
    expect(screen.getByText('New idea', { selector: 'p' })).toBeTruthy();
    expect(screen.queryByText('Previous idea')).toBeNull();
    expect(field.value).toBe('');
    const payload = api.post.mock.calls[0]?.[1] as { text: string; client_mutation_id: string };
    expect(payload.text).toBe('New idea');
    expect(payload.client_mutation_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(api.post.mock.calls).toEqual([[focusPath, payload, 'token'], [focusPath, payload, 'token']]);
  });

  it('blocks posting while loading and during requests, generating a new ID after an edit', async () => {
    const pending = deferred();
    api.get.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ takeaway: null });
    api.post.mockResolvedValueOnce({ takeaway: null }).mockReturnValueOnce(pending.promise);
    const view = render(focus());
    expect(screen.queryByRole('textbox')).toBeNull();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(field, { target: { value: 'First idea' } });
    fireEvent.click(share());
    await screen.findByRole('alert');
    fireEvent.change(field, { target: { value: 'Second idea' } });
    fireEvent.click(share());
    expect(field.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sharing…' }).disabled).toBe(true);
    const ids = api.post.mock.calls.map(([, payload]) => (payload as { client_mutation_id: string }).client_mutation_id);
    expect(ids[0]).not.toBe(ids[1]);
    api.get.mockResolvedValueOnce({ takeaway: null });
    view.rerender(focus('b'));
    const next = await screen.findByRole<HTMLTextAreaElement>('textbox');
    await act(async () => pending.resolve(takeaway('Second idea')));
    expect(screen.queryByText('Second idea')).toBeNull();
    expect(next.value).toBe('');
    expect(share().disabled).toBe(true);
  });

  it('allows 280 characters and never submits a longer focus', async () => {
    const text = 'x'.repeat(280);
    api.get.mockResolvedValueOnce({ takeaway: null }).mockResolvedValueOnce(takeaway(text));
    api.post.mockResolvedValueOnce(takeaway(text));
    render(focus());
    const field = await screen.findByRole('textbox');
    fireEvent.change(field, { target: { value: text + 'x' } });
    expect(share().disabled).toBe(true);
    fireEvent.change(field, { target: { value: text } });
    fireEvent.click(share());
    await screen.findByText(text, { selector: 'p' });
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('rechecks the patient-visible focus on replay and shows a newer publication', async () => {
    const newer = { ...takeaway('Newer focus').takeaway, id: 'next', created_at: '2026-12-22T11:20:00Z' };
    api.get.mockResolvedValueOnce({ takeaway: null }).mockResolvedValueOnce({ takeaway: newer });
    api.post.mockResolvedValueOnce(takeaway('My previous focus'));
    render(focus());
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'My previous focus' } });
    fireEvent.click(share());
    await screen.findByText('Newer focus');
    expect(screen.getByRole('status').textContent).toMatch(/newer focus is visible/);
    expect(screen.queryByText('My previous focus')).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('preserves the draft and retries only the visibility check after a confirmed post', async () => {
    const published = takeaway('Small step');
    api.get.mockResolvedValueOnce({ takeaway: null }).mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ takeaway: null }).mockResolvedValueOnce(published);
    api.post.mockResolvedValueOnce(published);
    render(focus());
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox');
    fireEvent.change(field, { target: { value: 'Small step' } });
    fireEvent.click(share());
    const retry = () => screen.findByRole('button', { name: 'Check latest focus' });
    fireEvent.click(await retry());
    expect(field.value).toBe('Small step');
    expect(field.readOnly).toBe(true);
    fireEvent.click(await retry());
    await screen.findByText('Shared with Test a.');
    expect(field.value).toBe('');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledTimes(4);
  });

  it('removes stale focus and controls when access is unavailable', async () => {
    api.get.mockResolvedValueOnce(takeaway('Earlier focus'));
    api.post.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Missing', 404));
    render(focus());
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Next step' } });
    fireEvent.click(share());
    await screen.findByText(/focus is unavailable to you/);
    expect(screen.queryByText('Earlier focus')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('Patient detail and assessment requests', () => {
  const member = {
    clinician_id: 'c', first_name: 'Clinician', last_name: 'Test', care_team_role: 'primary',
    clinician_role: 'clinician', assigned_at: '2022-01-01T00:00:00Z',
  };
  let roster: () => Promise<unknown>;
  beforeEach(() => {
    roster = async () => [member];
    api.get.mockImplementation(async (path: string) => {
      const id = path.split('/').pop();
      if (path.endsWith('/care-team')) return roster();
      if (path.endsWith('/takeaway')) return { takeaway: null };
      if (path.startsWith('/pre-visit/')) return agenda(1, id);
      return {
        id, first_name: 'Test', last_name: id, date_of_birth: '1981-01-01', created_at: when,
        mrn: 'test', status: 'active', risk_level: 'low', tracking_streak: 0, longest_streak: 0,
      };
    });
  });

  async function open() {
    fireEvent.click(await screen.findByRole('button', { name: 'Request Assessment' }));
    return within(screen.getByRole('dialog', { name: 'Request Assessment' }));
  }

  it.each([
    { label: 'empty', team: [] },
    { label: 'different clinician', team: [{ ...member, clinician_id: 'different' }] },
    { label: 'future assignment', team: [{ ...member, assigned_at: '2099-01-01T00:00:00Z' }] },
    { label: 'unknown assignment', team: [{ ...member, assigned_at: null }] },
    { label: 'past assignment', team: [{ ...member, unassigned_at: when }] },
  ])('hides assessment requests with a $label roster', async ({ team }) => {
    roster = async () => team;
    render(<PatientDetailPage />);
    await screen.findByRole('heading', { name: /Care Team \(/ });
    expect(screen.queryByRole('button', { name: 'Request Assessment' })).toBeNull();
  });

  it('waits for current membership and hides requests if the roster fails to load', async () => {
    const team = deferred();
    roster = () => team.promise;
    render(<PatientDetailPage />);
    await screen.findByText('Checking care team…');
    expect(screen.queryByRole('button', { name: 'Request Assessment' })).toBeNull();
    await act(async () => team.resolve(null));
    await screen.findByText('Care team details are unavailable.');
    expect(screen.queryByRole('button', { name: 'Request Assessment' })).toBeNull();
  });

  it('retires stale request controls after a server denial', async () => {
    api.post.mockRejectedValueOnce(new ApiError('FORBIDDEN', 'No longer assigned', 403));
    render(<PatientDetailPage />);
    const dialog = await open();
    fireEvent.click(dialog.getByRole('button', { name: 'Request check-in' }));
    await screen.findByText(/Assessment requests are no longer available/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Request Assessment' })).toBeNull();
  });

  it('mounts the focus composer and reports a saved request without claiming a notification was sent', async () => {
    api.post.mockResolvedValueOnce({ sent: false, suppressed_reason: 'no_device' });
    render(<PatientDetailPage />);
    await screen.findByRole('heading', { name: 'Focus for the week' });
    const dialog = await open();
    fireEvent.change(dialog.getByRole('combobox'), { target: { value: 'GAD-7' } });
    expect(dialog.getByRole('option', { name: /GAD-7 · Anxiety check-in/ })).toBeTruthy();
    expect(dialog.getByText('Anxiety check-in')).toBeTruthy();
    const note = dialog.getByRole<HTMLTextAreaElement>('textbox', { name: /Note to Test a/ });
    expect(note.maxLength).toBe(200);
    fireEvent.change(note, { target: { value: 'x'.repeat(201) } });
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Request check-in' }).disabled).toBe(true);
    fireEvent.change(note, { target: { value: '  A little context.  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Request check-in' }));
    await screen.findByText(/No notification was sent/);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/notifications/send-assessment-request', {
      patient_id: 'a', scale: 'GAD-7', message: 'A little context.',
    }, 'token');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('omits empty context and distinguishes a dispatch from a duplicate request', async () => {
    api.post.mockResolvedValueOnce({ sent: true })
      .mockResolvedValueOnce({ sent: false, suppressed_reason: 'already_requested' });
    render(<PatientDetailPage />);
    const dialog = await open();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Request check-in' }));
    await screen.findByText(/Notification sent/);
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/notifications/send-assessment-request', {
      patient_id: 'a', scale: 'PHQ-9',
    }, 'token');
    const next = await open();
    fireEvent.click(next.getByRole('button', { name: 'Request check-in' }));
    await screen.findByText(/No new notification was sent/);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('keeps failed requests editable and clears drafts and pending callbacks on a chart switch', async () => {
    const pending = deferred();
    api.post.mockRejectedValueOnce(new Error()).mockReturnValueOnce(pending.promise);
    const view = render(<PatientDetailPage />);
    const field = await screen.findByRole('textbox', { name: /One small step/ });
    fireEvent.change(field, { target: { value: 'Focus for a only' } });
    const dialog = await open();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Note for a only' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Request check-in' }));
    await dialog.findByRole('alert');
    expect(dialog.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Note for a only');
    fireEvent.click(dialog.getByRole('button', { name: 'Request check-in' }));
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Saving request…' }).disabled).toBe(true);
    route.patientId = 'b';
    view.rerender(<PatientDetailPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByDisplayValue('Focus for a only')).toBeNull();
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/pre-visit/patient/b/takeaway', 'token'));
    await act(async () => pending.resolve({ sent: true }));
    expect(screen.queryByTestId('toast')).toBeNull();
    const next = await open();
    expect(next.getByRole<HTMLTextAreaElement>('textbox', { name: /Note to Test b/ }).value).toBe('');
    fireEvent.click(next.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
