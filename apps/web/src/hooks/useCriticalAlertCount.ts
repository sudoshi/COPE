// =============================================================================
// COPE — Unacknowledged critical alert count
//
// The navigation badge shows what the server says is outstanding. It is never
// incremented or cleared locally: opening the alerts page does not acknowledge
// anything, so it must not make the badge disappear.
// =============================================================================

import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api.js';
import { useAuthStore } from '../stores/auth.js';

export function criticalAlertCountKey(org: string | null, clinician: string | null): readonly unknown[] {
  // Shares the 'clinical-alerts' prefix so that any alert action or live event
  // that invalidates the alert feeds refreshes the badge too.
  return ['clinical-alerts', org, clinician, 'critical-count'];
}

/** Server total of unacknowledged critical alerts; throws rather than guessing. */
export async function fetchCriticalAlertCount(token: string | null): Promise<number> {
  const result = await api.get<{ total: number }>(
    '/alerts?status=new&severity=critical&limit=1', token ?? undefined,
  );
  if (!Number.isInteger(result?.total) || result.total < 0) throw new Error('Invalid alert count');
  return result.total;
}

export function useCriticalAlertCount(token: string | null): {
  count: number | undefined;
  unavailable: boolean;
} {
  const clinician = useAuthStore((s) => s.clinicianId);
  const org = useAuthStore((s) => s.orgId);
  const query = useQuery({
    queryKey: criticalAlertCountKey(org, clinician),
    enabled: !!token,
    staleTime: 0,
    retry: false,
    refetchInterval: 60_000,
    queryFn: () => fetchCriticalAlertCount(token),
  });
  return { count: query.isError ? undefined : query.data, unavailable: query.isError };
}
