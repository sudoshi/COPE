// What a patient's Crisis status currently rests on, in words a clinician can
// act on. The numbers come from GET /patients/:id/crisis-basis.

export interface CrisisBasis {
  status: string;
  last_si_date: string | null;
  last_si_level: number | null;
  days_since_last_si: number | null;
  open_critical_alerts: number;
  acknowledged_critical_alerts: number;
}

const SI_LABEL: Record<number, string> = {
  1: 'passing thoughts',
  2: 'frequent thoughts',
  3: 'thoughts with a plan',
};

function daysAgo(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

export interface CrisisBasisSummary {
  /** One line on the most recent suicidal-ideation report. */
  ideation: string;
  /** One line on critical alerts. */
  alerts: string;
  /** Ending Crisis is refused while a critical alert is unacknowledged. */
  canEnd: boolean;
  blockedReason: string | null;
}

export function summariseCrisisBasis(basis: CrisisBasis): CrisisBasisSummary {
  const ideation = basis.last_si_date && basis.days_since_last_si !== null
    ? `Last check-in reporting suicidal ideation: ${basis.last_si_date} (${daysAgo(basis.days_since_last_si)}), ${SI_LABEL[basis.last_si_level ?? 0] ?? 'level not recorded'}.`
    : 'No check-in on record reports suicidal ideation. Crisis was set by a clinician or another source.';

  const open = basis.open_critical_alerts;
  const acked = basis.acknowledged_critical_alerts;
  const alerts = open === 0 && acked === 0
    ? 'No unresolved critical alerts.'
    : `${open} critical alert${open === 1 ? '' : 's'} not yet acknowledged, ${acked} acknowledged but unresolved.`;

  return {
    ideation,
    alerts,
    canEnd: open === 0,
    blockedReason: open === 0
      ? null
      : `Acknowledge the ${open === 1 ? 'open critical alert' : `${open} open critical alerts`} on the Alerts tab before ending Crisis status.`,
  };
}

export const MIN_END_CRISIS_REASON = 10;
