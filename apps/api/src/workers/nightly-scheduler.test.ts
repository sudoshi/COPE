import { describe, expect, it, vi } from 'vitest';

const sql = vi.hoisted(() => vi.fn(() => Promise.resolve([] as unknown[])));
vi.mock('@cope/db', () => ({ sql }));
vi.mock('./rules-engine.js', () => ({ connection: {}, rulesQueue: { add: vi.fn() } }));
vi.mock('./ai-insights-worker.js', () => ({ aiInsightsQueue: { add: vi.fn() } }));
vi.mock('./omop-export-worker.js', () => ({ omopExportQueue: { add: vi.fn() } }));

import { fetchMonitoredPatients } from './nightly-scheduler.js';

describe('fetchMonitoredPatients', () => {
  it('monitors patients in crisis as well as active patients', async () => {
    await fetchMonitoredPatients();
    const [strings] = sql.mock.calls[0] as unknown as [TemplateStringsArray];
    expect(strings.join('')).toContain("p.status IN ('active', 'crisis')");
  });
});
