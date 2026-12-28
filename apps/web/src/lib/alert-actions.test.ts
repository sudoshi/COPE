import { describe, expect, it } from 'vitest';
import { alertActions, feedAlertActions } from './alert-actions.js';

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

describe('feedAlertActions', () => {
  const ME = 'me';

  it('offers all three actions on a new alert', () => {
    expect(feedAlertActions({ status: 'new' }, ME)).toEqual({
      isOpen: true, canAcknowledge: true, canResolve: true, canEscalate: true,
      escalatedToMe: false, handoffLabel: null,
    });
  });

  // Audit E-01: an escalated alert showed no actions to anyone.
  it('keeps an escalated alert open for the recipient', () => {
    const a = feedAlertActions({ status: 'escalated', escalated_to: ME, escalated_to_name: 'Me Myself' }, ME);
    expect(a.isOpen).toBe(true);
    expect(a.canResolve).toBe(true);
    expect(a.canEscalate).toBe(true);
    expect(a.canAcknowledge).toBe(false);
    expect(a.escalatedToMe).toBe(true);
    expect(a.handoffLabel).toBe('Escalated to you');
  });

  it('names the colleague who holds an alert escalated to someone else', () => {
    const a = feedAlertActions({ status: 'escalated', escalated_to: 'x', escalated_to_name: 'Sarah Kim' }, ME);
    expect(a.escalatedToMe).toBe(false);
    expect(a.handoffLabel).toBe('Escalated to Sarah Kim');
    expect(a.canResolve).toBe(true);
  });

  it('falls back when the recipient name is missing', () => {
    expect(feedAlertActions({ status: 'escalated', escalated_to: 'x', escalated_to_name: null }, ME).handoffLabel)
      .toBe('Escalated to a colleague');
  });

  it('offers nothing on a resolved alert', () => {
    for (const status of ['resolved', 'auto_resolved'] as const) {
      const a = feedAlertActions({ status, escalated_to: ME }, ME);
      expect(a.isOpen).toBe(false);
      expect(a.canResolve || a.canEscalate || a.canAcknowledge).toBe(false);
    }
  });
});
