export interface AlertActionState {
  acknowledged_at: string | null;
  auto_resolved: boolean;
}

export interface AlertActions {
  canAcknowledge: boolean;
  canResolve: boolean;
  /** Shown beside the buttons, or alone when no action is left. */
  stateLabel: 'Resolved' | 'Acknowledged' | null;
}

/**
 * Which actions a chart alert offers. Acknowledging is the first step, not
 * the last: an acknowledged alert stays open until someone resolves it, so
 * Resolve must remain available. Only a resolved alert has nothing left to do.
 */
export function alertActions(alert: AlertActionState): AlertActions {
  if (alert.auto_resolved) {
    return { canAcknowledge: false, canResolve: false, stateLabel: 'Resolved' };
  }
  const acknowledged = alert.acknowledged_at !== null;
  return {
    canAcknowledge: !acknowledged,
    canResolve: true,
    stateLabel: acknowledged ? 'Acknowledged' : null,
  };
}

export type FeedAlertStatus = 'new' | 'acknowledged' | 'resolved' | 'auto_resolved' | 'escalated';

export interface FeedAlertState {
  status: FeedAlertStatus;
  escalated_to?: string | null;
  escalated_to_name?: string | null;
}

export interface FeedAlertActions {
  /** Still needs someone to act. An escalated alert is open until resolved. */
  isOpen: boolean;
  canAcknowledge: boolean;
  canResolve: boolean;
  canEscalate: boolean;
  /** The alert was handed to the person looking at it. */
  escalatedToMe: boolean;
  /** "Escalated to you" / "Escalated to Dr Kim" / null. */
  handoffLabel: string | null;
}

/**
 * Actions on an alert in the Alerts feed. Escalating used to end the alert's
 * life in the UI: no actions for anyone, the recipient included (audit E-01).
 * An escalated alert now stays open, can be resolved or passed on again, and
 * says who holds it.
 */
export function feedAlertActions(alert: FeedAlertState, myClinicianId: string | null): FeedAlertActions {
  const isOpen = alert.status === 'new' || alert.status === 'acknowledged' || alert.status === 'escalated';
  const escalated = alert.status === 'escalated' && !!alert.escalated_to;
  const escalatedToMe = escalated && !!myClinicianId && alert.escalated_to === myClinicianId;
  const handoffLabel = !escalated
    ? null
    : escalatedToMe
      ? 'Escalated to you'
      : `Escalated to ${alert.escalated_to_name?.trim() || 'a colleague'}`;
  return {
    isOpen,
    canAcknowledge: alert.status === 'new',
    canResolve: isOpen,
    canEscalate: isOpen,
    escalatedToMe,
    handoffLabel,
  };
}
