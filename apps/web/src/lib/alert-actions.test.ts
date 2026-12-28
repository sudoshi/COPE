import { describe, expect, it } from 'vitest';
import { alertActions } from './alert-actions.js';

describe('alertActions', () => {
  it('offers Acknowledge and Resolve on a new alert', () => {
    expect(alertActions({ acknowledged_at: null, auto_resolved: false }))
      .toEqual({ canAcknowledge: true, canResolve: true, stateLabel: null });
  });

  // Audit F-02: Resolve vanished once an alert was acknowledged.
  it('still offers Resolve on an acknowledged alert', () => {
    expect(alertActions({ acknowledged_at: '2026-12-27T10:00:00Z', auto_resolved: false }))
      .toEqual({ canAcknowledge: false, canResolve: true, stateLabel: 'Acknowledged' });
  });

  it('offers nothing on a resolved alert, acknowledged or not', () => {
    const none = { canAcknowledge: false, canResolve: false, stateLabel: 'Resolved' };
    expect(alertActions({ acknowledged_at: null, auto_resolved: true })).toEqual(none);
    expect(alertActions({ acknowledged_at: '2026-12-27T10:00:00Z', auto_resolved: true })).toEqual(none);
  });
});
