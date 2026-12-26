import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ item9Rows: [] as { item9: string | null }[] }));

// Only the PHQ-9 item 9 query returns data; every other rule sees no rows, as
// for a newly enrolled patient.
vi.mock('@cope/db', () => ({
  sql: vi.fn((strings: TemplateStringsArray) =>
    Promise.resolve(strings.join('').includes("item_responses->>'q9'") ? db.item9Rows : []),
  ),
}));

import { computeRiskScore } from './riskScoring.js';

const item9 = async () =>
  (await computeRiskScore('patient-1')).factors.find((f) => f.rule === 'PHQ9_ITEM9_SI')!;

describe('computeRiskScore — PHQ-9 item 9', () => {
  beforeEach(() => {
    db.item9Rows = [];
  });

  it('still scores a patient with no recent PHQ-9', async () => {
    const result = await computeRiskScore('patient-1');
    expect(result.factors).toHaveLength(10);
    expect(Number.isFinite(result.score)).toBe(true);
  });

  it.each([[[]], [[{ item9: null }]]])('reports a missing answer as missing (%j)', async (rows) => {
    db.item9Rows = rows;
    expect(await item9()).toMatchObject({
      contribution: 0,
      value: { item9: null },
      detail: 'No PHQ-9 item 9 answer in the last 90 days',
    });
  });

  it.each([['0', 0], ['1', 3], ['2', 5], ['3', 8]])('answer %s contributes %i', async (answer, points) => {
    db.item9Rows = [{ item9: answer }];
    expect(await item9()).toMatchObject({ contribution: points, value: { item9: Number(answer) } });
  });
});
