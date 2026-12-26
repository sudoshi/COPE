// =============================================================================
// COPE API — signed download URL tests
// The HMAC signature IS the authorization for exported patient files.
// =============================================================================

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { config } from '../config.js';
import {
  contentTypeFor,
  createSignedUrl,
  objectExists,
  openObjectStream,
  resolveObjectPath,
  saveObject,
  verifySignedRequest,
} from './storage.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cope-storage-'));
  vi.spyOn(config, 'storageDir', 'get').mockReturnValue(dir);
});
afterAll(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

function signed(path: string, ttl: number) {
  const url = new URL(createSignedUrl('reports', path, ttl), 'http://localhost');
  return { exp: url.searchParams.get('exp')!, sig: url.searchParams.get('sig')! };
}

describe('storage', () => {
  it('accepts a signature only for the exact file, bucket and expiry it was issued for', () => {
    const { exp, sig } = signed('org/a.pdf', 60);
    expect(verifySignedRequest('reports', 'org/a.pdf', exp, sig)).toBe(true);
    expect(verifySignedRequest('reports', 'org/b.pdf', exp, sig)).toBe(false);
    expect(verifySignedRequest('exports', 'org/a.pdf', exp, sig)).toBe(false);
    expect(verifySignedRequest('reports', 'org/a.pdf', String(Number(exp) + 1), sig)).toBe(false);
    expect(verifySignedRequest('reports', 'org/a.pdf', exp, '')).toBe(false);
    expect(verifySignedRequest('reports', 'org/a.pdf', 'soon', sig)).toBe(false);
  });

  it('rejects an expired link', () => {
    const { exp, sig } = signed('org/a.pdf', -5);
    expect(verifySignedRequest('reports', 'org/a.pdf', exp, sig)).toBe(false);
  });

  it('refuses paths that escape the storage root', () => {
    expect(() => resolveObjectPath('reports', '../../etc/passwd')).toThrow(/escapes/);
    expect(() => resolveObjectPath('../reports', 'a.pdf')).toThrow(/bucket/);
    expect(() => createSignedUrl('reports', '../../etc/passwd', 60)).toThrow(/escapes/);
  });

  it('round-trips a stored file', async () => {
    expect(objectExists('reports', 'org/a.csv')).toBe(false);
    await saveObject('reports', 'org/a.csv', Buffer.from('x,y'));
    expect(objectExists('reports', 'org/a.csv')).toBe(true);
    expect(await text(openObjectStream('reports', 'org/a.csv'))).toBe('x,y');
    expect(contentTypeFor('org/a.csv')).toBe('text/csv');
    expect(contentTypeFor('org/a.bin')).toBe('application/octet-stream');
  });
});
