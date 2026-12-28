// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('react-router-dom', () => ({ Outlet: () => null, useLocation: () => ({ pathname: '/' }) }));

import { PageErrorBoundary } from './PageErrorBoundary.js';

const flags = { fail: true };
function Chart() {
  if (flags.fail) throw new Error('date_of_birth is undefined');
  return <p>Chart loaded</p>;
}

describe('PageErrorBoundary', () => {
  afterEach(() => { cleanup(); flags.fail = true; vi.restoreAllMocks(); });

  it('shows a message in place of a page that throws, and keeps siblings on screen', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <div>
        <nav>Menu</nav>
        <PageErrorBoundary><Chart /></PageErrorBoundary>
      </div>,
    );
    expect(screen.getByRole('alert').textContent).toContain('could not be displayed');
    expect(screen.getByText('Menu')).toBeTruthy();
  });

  it('renders the page again after Try again once the cause is gone', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<PageErrorBoundary><Chart /></PageErrorBoundary>);
    flags.fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Chart loaded')).toBeTruthy();
  });

  it('renders children untouched when nothing fails', () => {
    flags.fail = false;
    render(<PageErrorBoundary><Chart /></PageErrorBoundary>);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
