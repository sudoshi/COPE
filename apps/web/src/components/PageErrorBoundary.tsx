import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router-dom';

interface BoundaryProps {
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
}

/**
 * Catches a render failure in one page so the shell (navigation, sign-out,
 * the forced password-change modal) stays on screen. Without it a single bad
 * field blanked the whole app until reload.
 */
export class PageErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[page-error]', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" data-testid="page-error" style={{ padding: 'var(--space-8, 32px)', maxWidth: 560 }}>
        <h2 style={{ marginBottom: 8 }}>This page could not be displayed</h2>
        <p style={{ color: 'var(--text-secondary)', marginBottom: 16 }}>
          Something on this page failed to load. Nothing you entered elsewhere was affected. Try
          again, or use the menu to go to another page.
        </p>
        <button type="button" className="detail-actions-btn primary" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}

/** Layout route: one boundary per page, reset when the path changes. */
export function PageBoundaryOutlet() {
  const { pathname } = useLocation();
  return (
    <PageErrorBoundary key={pathname}>
      <Outlet />
    </PageErrorBoundary>
  );
}
