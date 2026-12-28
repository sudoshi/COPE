// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../services/api.js', () => ({ api }));

import { CrisisReviewNotice } from './CrisisReviewNotice.js';

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}><CrisisReviewNotice token="t" scope="org:me" /></QueryClientProvider>,
  );
}
const item = { patient_id: 'p1', first_name: 'Ada', last_name: 'Reyes', mrn: 'MRN-1', last_si_date: '2026-10-01', days_since_last_si: 88 };

beforeEach(() => { navigate.mockReset(); api.get.mockReset(); });
afterEach(cleanup);

describe('CrisisReviewNotice', () => {
  it('renders nothing when no patient is due a review', async () => {
    api.get.mockResolvedValue({ review_after_days: 30, items: [] });
    const { container } = show();
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/patients/crisis-review', 't'));
    await Promise.resolve();
    expect(container.textContent).toBe('');
  });

  it('counts the patients due, lists them on request and opens the chart', async () => {
    api.get.mockResolvedValue({ review_after_days: 30, items: [item] });
    show();
    const notice = await screen.findByTestId('crisis-review-notice');
    expect(notice.textContent).toContain('1 patient is in Crisis');
    expect(notice.textContent).toContain('COPE does not clear Crisis itself');
    fireEvent.click(screen.getByRole('button', { name: 'Show list' }));
    expect(notice.textContent).toContain('ideation last reported 2026-10-01 (88 days ago)');
    fireEvent.click(screen.getByRole('button', { name: 'Reyes, Ada' }));
    expect(navigate).toHaveBeenCalledWith('/patients/p1');
  });

  it('says so when the check fails rather than showing nothing', async () => {
    api.get.mockRejectedValue(new Error('boom'));
    show();
    expect((await screen.findByTestId('crisis-review-error')).textContent).toContain('Could not check');
  });
});
