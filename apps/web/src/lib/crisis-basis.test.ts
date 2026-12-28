import { describe, expect, it } from 'vitest';
import { summariseCrisisBasis, type CrisisBasis } from './crisis-basis.js';

const base: CrisisBasis = {
  status: 'crisis', last_si_date: '2026-10-01', last_si_level: 1, days_since_last_si: 88,
  open_critical_alerts: 0, acknowledged_critical_alerts: 0,
};

describe('summariseCrisisBasis', () => {
  it('states when ideation was last reported and how severe', () => {
    const s = summariseCrisisBasis(base);
    expect(s.ideation).toBe('Last check-in reporting suicidal ideation: 2026-10-01 (88 days ago), passing thoughts.');
    expect(s.alerts).toBe('No unresolved critical alerts.');
    expect(s.canEnd).toBe(true);
    expect(s.blockedReason).toBeNull();
  });

  it('says so when no check-in ever reported ideation', () => {
    const s = summariseCrisisBasis({ ...base, last_si_date: null, last_si_level: null, days_since_last_si: null });
    expect(s.ideation).toContain('No check-in on record reports suicidal ideation');
  });

  it('uses today and yesterday', () => {
    expect(summariseCrisisBasis({ ...base, days_since_last_si: 0, last_si_level: 3 }).ideation)
      .toContain('(today), thoughts with a plan');
    expect(summariseCrisisBasis({ ...base, days_since_last_si: 1 }).ideation).toContain('(yesterday)');
  });

  it('blocks ending Crisis while a critical alert is unacknowledged', () => {
    const s = summariseCrisisBasis({ ...base, open_critical_alerts: 1, acknowledged_critical_alerts: 2 });
    expect(s.canEnd).toBe(false);
    expect(s.alerts).toBe('1 critical alert not yet acknowledged, 2 acknowledged but unresolved.');
    expect(s.blockedReason).toContain('open critical alert');
  });

  it('allows ending Crisis when alerts are acknowledged but unresolved', () => {
    expect(summariseCrisisBasis({ ...base, acknowledged_critical_alerts: 3 }).canEnd).toBe(true);
  });
});
