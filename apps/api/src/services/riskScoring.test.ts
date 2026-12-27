import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  item9Rows: [] as { item9: string | null }[],
  assessment: null as number | null,
  daily: null as number | null,
}));

// Keep the ten rules independent. Only the safety and item 9 queries have data.
vi.mock('@cope/db', () => ({
  sql: vi.fn(async (strings: TemplateStringsArray) => {
    const query = strings.join('');
    if (query.includes("item_responses->>'q9'")) return db.item9Rows;
    const latest_date = new Date().toISOString();
    if (/scale\s*=\s*'C-SSRS'/.test(query)) return [{ max_score: db.assessment, latest_date }];
    if (query.includes('MAX(suicidal_ideation)')) return [{ max_si: db.daily, latest_date }];
    return [];
  }),
}));

import { computeRiskScore, displayRiskFactors } from './riskScoring.js';

beforeEach(() => {
  db.item9Rows = [];
  db.assessment = null;
  db.daily = null;
});

describe('safety factor provenance', () => {
  it.each([
    [null, null, 'none', 0, 'Answers may be missing'],
    [null, 1, 'daily', 10, '1 on a 0–3 scale'],
    [1, 2, 'daily', 10, '2 on a 0–3 scale'],
    [null, 3, 'daily', 25, '3 on a 0–3 scale'],
    [3, 3, 'both', 25, 'They measure different things'],
    [3, 2, 'assessment', 25, 'C-SSRS total'],
    [4, null, 'assessment', 35, 'C-SSRS total'],
  ] as const)('describes assessment %s and daily %s without inferring severity', async (assess, daily, source, points, copy) => {
    db.assessment = assess;
    db.daily = daily;
    const { factors } = await computeRiskScore('patient-1');
    const factor = factors.find(f => f.rule === 'CSSRS_GRADUATED')!;
    expect(factor).toMatchObject({
      contribution: points, weight: 35, fired: points > 0,
      value: { level: Math.max(assess ?? 0, daily ?? 0), source },
    });
    expect(factor.detail).toContain(copy);
    expect(factor.detail).not.toMatch(/level|method identified|passive ideation|intent\/plan|ago/i);
    if (source === 'daily') expect(factor.label + factor.detail).not.toContain('C-SSRS');
    expect(displayRiskFactors(factors)).toEqual(factors);
  });

  it('never repeats a diagnosis or invents the source in a legacy or malformed factor', () => {
    const other = { rule: 'OTHER', detail: 'unchanged' };
    const legacy = { rule: 'CSSRS_GRADUATED', detail: 'method identified', label: 'old', contribution: 25 };
    for (const value of [null, { level: 3 }, { source: 'daily', level: 6 }, { source: 'assessment', level: 'x' }]) {
      const result = displayRiskFactors([{ ...legacy, value }, other]);
      expect(result?.[0]).toMatchObject({
        label: 'Safety screening', detail: expect.stringContaining('does not identify the source'),
        contribution: 25, value,
      });
      expect(result?.[1]).toEqual(other);
    }
    expect(displayRiskFactors(null)).toBeNull();
  });
});

const item9 = async () =>
  (await computeRiskScore('patient-1')).factors.find((f) => f.rule === 'PHQ9_ITEM9_SI')!;

describe('computeRiskScore — PHQ-9 item 9', () => {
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
