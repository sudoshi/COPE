import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('../services/api.js', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('../stores/auth.js', () => ({ useAuthStore: () => null }));

import { criticalAlertCountKey, fetchCriticalAlertCount } from './useCriticalAlertCount.js';

describe('critical alert count', () => {
  beforeEach(() => { get.mockReset(); });

  it('reads the server total of unacknowledged critical alerts', async () => {
    get.mockResolvedValue({ items: [], total: 3 });
    await expect(fetchCriticalAlertCount('token')).resolves.toBe(3);
    expect(get).toHaveBeenCalledWith('/alerts?status=new&severity=critical&limit=1', 'token');
  });

  it('accepts zero as a real answer', async () => {
    get.mockResolvedValue({ items: [], total: 0 });
    await expect(fetchCriticalAlertCount('token')).resolves.toBe(0);
  });

  it('fails rather than reporting zero when the response is not a count', async () => {
    for (const bad of [{}, { total: '3' }, { total: -1 }, { total: 1.5 }, null]) {
      get.mockResolvedValue(bad);
      await expect(fetchCriticalAlertCount('token')).rejects.toThrow('Invalid alert count');
    }
  });

  it('propagates a failed request', async () => {
    get.mockRejectedValue(new Error('offline'));
    await expect(fetchCriticalAlertCount('token')).rejects.toThrow('offline');
  });

  it('is keyed under the alert feeds so that alert actions and live events refresh it', () => {
    expect(criticalAlertCountKey('org', 'clin').slice(0, 3)).toEqual(['clinical-alerts', 'org', 'clin']);
  });
});
