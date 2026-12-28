import { describe, expect, it, vi } from 'vitest';

vi.mock('@cope/db', () => ({ sql: Object.assign(vi.fn(), { unsafe: vi.fn() }) }));

const { toNumberOrNull } = await import('./cohortQueryEngine.js');

// Audit J-02: NUMERIC averages reached the browser as strings.
describe('toNumberOrNull', () => {
  it('converts the strings postgres.js returns for NUMERIC', () => {
    expect(toNumberOrNull('7.25')).toBe(7.25);
    expect(toNumberOrNull('14.00')).toBe(14);
  });

  it('passes numbers through and keeps zero', () => {
    expect(toNumberOrNull(3.5)).toBe(3.5);
    expect(toNumberOrNull(0)).toBe(0);
    expect(toNumberOrNull('0')).toBe(0);
  });

  it('returns null for missing or non-numeric values', () => {
    expect(toNumberOrNull(null)).toBeNull();
    expect(toNumberOrNull(undefined)).toBeNull();
    expect(toNumberOrNull('')).toBeNull();
    expect(toNumberOrNull('abc')).toBeNull();
  });
});
