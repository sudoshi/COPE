// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../services/api.js', () => ({ api }));

import { CrisisStatusPanel } from './CrisisStatusPanel.js';

const basis = {
  status: 'crisis', last_si_date: '2026-10-01', last_si_level: 1, days_since_last_si: 88,
  open_critical_alerts: 0, acknowledged_critical_alerts: 1,
};
const onEnded = vi.fn();

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CrisisStatusPanel patientId="p1" patientName="Ada Reyes" token="t" onEnded={onEnded} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  onEnded.mockReset();
  api.get.mockReset().mockResolvedValue(basis);
  api.post.mockReset().mockResolvedValue({ id: 'p1', status: 'active' });
});
afterEach(cleanup);

describe('CrisisStatusPanel', () => {
  it('shows what the status rests on', async () => {
    show();
    expect((await screen.findByTestId('crisis-basis-ideation')).textContent).toContain('2026-10-01 (88 days ago)');
    expect(api.get).toHaveBeenCalledWith('/patients/p1/crisis-basis', 't');
  });

  it('ends Crisis only with a reason, and passes the server record on', async () => {
    show();
    fireEvent.click(await screen.findByTestId('end-crisis'));
    const submit = screen.getByRole('button', { name: 'End Crisis status' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'too short' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Reviewed today, denies ideation.  ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/patients/p1/end-crisis', { reason: 'Reviewed today, denies ideation.' }, 't',
    ));
    await waitFor(() => expect(onEnded).toHaveBeenCalledWith({ id: 'p1', status: 'active' }));
  });

  it('blocks the action while a critical alert is unacknowledged', async () => {
    api.get.mockResolvedValue({ ...basis, open_critical_alerts: 1 });
    show();
    expect(((await screen.findByTestId('end-crisis')) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Acknowledge the open critical alert/)).toBeTruthy();
  });

  it('shows the server reason and keeps the form when the change is refused', async () => {
    api.post.mockRejectedValue(new Error('The patient record changed while you were deciding.'));
    show();
    fireEvent.click(await screen.findByTestId('end-crisis'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Reviewed today, denies ideation.' } });
    fireEvent.click(screen.getByRole('button', { name: 'End Crisis status' }));
    expect((await screen.findByRole('alert')).textContent).toContain('changed while you were deciding');
    expect(onEnded).not.toHaveBeenCalled();
    expect(screen.getByTestId('end-crisis-form')).toBeTruthy();
  });

  it('says so when the basis cannot be loaded', async () => {
    api.get.mockRejectedValue(new Error('boom'));
    show();
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load');
    expect(screen.queryByTestId('end-crisis')).toBeNull();
  });
});
