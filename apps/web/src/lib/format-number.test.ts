import { describe, expect, it } from 'vitest';
import { formatNumber } from './format-number.js';

describe('formatNumber', () => {
  it('formats a number', () => {
    expect(formatNumber(7.25)).toBe('7.3');
    expect(formatNumber(12, 0)).toBe('12');
  });

  // Audit J-02: averages arrive as text and `.toFixed` on a string throws.
  it('formats a numeric string from the database', () => {
    expect(formatNumber('7.25')).toBe('7.3');
    expect(formatNumber('14.00', 0)).toBe('14');
  });

  it('shows the placeholder for missing or unusable values', () => {
    expect(formatNumber(null)).toBe('--');
    expect(formatNumber(undefined)).toBe('--');
    expect(formatNumber('')).toBe('--');
    expect(formatNumber('n/a')).toBe('--');
    expect(formatNumber(Number.NaN)).toBe('--');
  });

  it('keeps a real zero', () => {
    expect(formatNumber(0)).toBe('0.0');
    expect(formatNumber('0')).toBe('0.0');
  });
});
