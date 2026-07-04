// =============================================================================
// COPE API — Request / correlation ID tests
// Incoming x-request-id values are only honoured when short and log-safe;
// anything else gets a fresh UUID (header injection / log forging defence).
// =============================================================================

import { describe, it, expect } from 'vitest';
import { resolveRequestId, correlationStorage, getCorrelationId } from './request-id.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('resolveRequestId', () => {
  it('honours a well-formed incoming x-request-id', () => {
    expect(resolveRequestId('trace-1.2_ABC')).toBe('trace-1.2_ABC');
  });

  it('accepts ids up to 128 characters', () => {
    const id = 'a'.repeat(128);
    expect(resolveRequestId(id)).toBe(id);
  });

  it('takes the first value of a repeated header', () => {
    expect(resolveRequestId(['first-id', 'second-id'])).toBe('first-id');
  });

  it('mints a UUID when the header is missing', () => {
    expect(resolveRequestId(undefined)).toMatch(UUID_RE);
  });

  it('rejects over-long ids', () => {
    expect(resolveRequestId('a'.repeat(129))).toMatch(UUID_RE);
  });

  it('rejects empty and unsafe values (whitespace, newlines, non-ASCII)', () => {
    for (const bad of ['', 'has space', 'new\nline', 'crlf\r\ninjection', 'ünïcode', 'semi;colon']) {
      const resolved = resolveRequestId(bad);
      expect(resolved).not.toBe(bad);
      expect(resolved).toMatch(UUID_RE);
    }
  });

  it('generates distinct ids per call', () => {
    expect(resolveRequestId(undefined)).not.toBe(resolveRequestId(undefined));
  });
});

describe('correlationStorage', () => {
  it('exposes the id inside its async scope and nothing outside it', async () => {
    expect(getCorrelationId()).toBeUndefined();

    await correlationStorage.run('req-1', async () => {
      expect(getCorrelationId()).toBe('req-1');
      await Promise.resolve(); // survives await boundaries
      expect(getCorrelationId()).toBe('req-1');
    });

    expect(getCorrelationId()).toBeUndefined();
  });

  it('keeps concurrent contexts isolated', async () => {
    const seen: string[] = [];
    await Promise.all([
      correlationStorage.run('req-a', async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        seen.push(getCorrelationId()!);
      }),
      correlationStorage.run('req-b', async () => {
        seen.push(getCorrelationId()!);
      }),
    ]);
    expect(seen.sort()).toEqual(['req-a', 'req-b']);
  });
});
