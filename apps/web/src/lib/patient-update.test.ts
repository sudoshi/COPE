import { describe, expect, it } from 'vitest';
import { mergeRecordUpdate } from './patient-update.js';

const chart = {
  id: 'p1',
  first_name: 'Maya',
  last_name: 'Lin',
  mrn: 'REF-0004',
  date_of_birth: '1988-03-14',
  status: 'active',
  risk_level: 'moderate',
};

describe('mergeRecordUpdate', () => {
  it('keeps every field the server did not return', () => {
    const merged = mergeRecordUpdate(chart, { id: 'p1', status: 'crisis', risk_level: 'high' });
    expect(merged).toEqual({ ...chart, status: 'crisis', risk_level: 'high' });
    expect(merged.mrn).toBe('REF-0004');
    expect(merged.date_of_birth).toBe('1988-03-14');
  });

  it('ignores undefined values rather than erasing the field', () => {
    // JSON from the server is not bound by the compile-time type.
    const fromServer = { status: 'crisis', mrn: undefined } as unknown as Partial<typeof chart>;
    const merged = mergeRecordUpdate(chart, fromServer);
    expect(merged.mrn).toBe('REF-0004');
  });

  it('lets the server clear a field with an explicit null', () => {
    const record: { id: string; note: string | null } = { id: 'p1', note: 'x' };
    expect(mergeRecordUpdate(record, { note: null }).note).toBeNull();
  });

  it('does not mutate the record on screen', () => {
    const before = { ...chart };
    mergeRecordUpdate(chart, { status: 'crisis' });
    expect(chart).toEqual(before);
  });
});
