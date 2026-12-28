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
