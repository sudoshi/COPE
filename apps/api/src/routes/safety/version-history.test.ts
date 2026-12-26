import { describe, it, expect } from 'vitest';
import { restoreVersionHistory } from './version-history.js';

const v = (version: number) => ({ version, updated_by: 'c', note: 'a "quoted" é' });
/** What the old code stored after each update: a spread string, re-encoded. */
const oldUpdate = (stored: Iterable<unknown>, version: number) =>
  JSON.stringify([...stored, v(version)]);

describe('restoreVersionHistory', () => {
  it('returns clean history unchanged', () => {
    expect(restoreVersionHistory([])).toEqual([]);
    expect(restoreVersionHistory([v(1), v(2)])).toEqual([v(1), v(2)]);
    expect(restoreVersionHistory(null)).toEqual([]);
  });

  it('recovers every entry after repeated double-encoded updates', () => {
    const first = oldUpdate([], 1);
    const second = oldUpdate(first, 2);
    const third = oldUpdate(second, 3);
    expect(restoreVersionHistory(first)).toEqual([v(1)]);
    expect(restoreVersionHistory(second)).toEqual([v(1), v(2)]);
    expect(restoreVersionHistory(third)).toEqual([v(1), v(2), v(3)]);
  });

  it('keeps unreadable history instead of dropping it', () => {
    expect(restoreVersionHistory('not json')).toEqual(['not json']);
  });
});
