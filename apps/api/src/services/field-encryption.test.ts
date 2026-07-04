// =============================================================================
// COPE API — Field-encryption service tests
// Pure-unit: '@cope/db' is replaced with a stateful in-memory stand-in for the
// data_encryption_keys table, so these tests need NO live Postgres.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Stateful @cope/db mock — a tiny fake data_encryption_keys table.
// The service issues three query shapes (SELECT / INSERT / UPDATE rotated_at);
// we dispatch on the SQL text of the tagged template.
// ---------------------------------------------------------------------------

interface FakeDekRow {
  organisation_id: string;
  wrapped_key: string;
  key_version: number;
  rotated_at: string | null;
}

const db = vi.hoisted(() => {
  const state = { rows: [] as FakeDekRow[], selectCount: 0 };

  const sqlFake = (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> => {
    const text = strings.join('?').replace(/\s+/g, ' ');

    if (text.includes('SELECT wrapped_key, key_version, rotated_at')) {
      state.selectCount += 1;
      const orgId = values[0] as string;
      const rows = state.rows
        .filter((r) => r.organisation_id === orgId)
        .sort((a, b) => a.key_version - b.key_version)
        .map((r) => ({ ...r }));
      return Promise.resolve(rows);
    }

    if (text.includes('INSERT INTO data_encryption_keys')) {
      const [orgId, wrappedKey, keyVersion] = values as [string, string, number];
      const exists = state.rows.some(
        (r) => r.organisation_id === orgId && r.key_version === Number(keyVersion),
      );
      if (!exists) {
        state.rows.push({
          organisation_id: orgId,
          wrapped_key: wrappedKey,
          key_version: Number(keyVersion),
          rotated_at: null,
        });
      }
      return Promise.resolve([]);
    }

    if (text.includes('UPDATE data_encryption_keys') && text.includes('rotated_at = NOW()')) {
      const orgId = values[0] as string;
      for (const row of state.rows) {
        if (row.organisation_id === orgId && row.rotated_at === null) {
          row.rotated_at = new Date().toISOString();
        }
      }
      return Promise.resolve([]);
    }

    throw new Error(`Unexpected SQL in field-encryption test: ${text}`);
  };

  return { state, sqlFake };
});

vi.mock('@cope/db', () => ({ sql: db.sqlFake }));

import {
  encryptField,
  decryptField,
  rotateOrgKey,
  clearFieldEncryptionCachesForTests,
} from './field-encryption.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

describe('field-encryption', () => {
  beforeEach(() => {
    db.state.rows.length = 0;
    db.state.selectCount = 0;
    clearFieldEncryptionCachesForTests();
  });

  it('round-trips a field value through the versioned envelope', async () => {
    const plaintext = 'I had a rough week but the new routine is helping.';
    const envelope = await encryptField(ORG_A, plaintext);

    expect(envelope.startsWith('v1:1:')).toBe(true);
    expect(envelope.split(':')).toHaveLength(5);
    expect(envelope).not.toContain(plaintext);

    await expect(decryptField(ORG_A, envelope)).resolves.toBe(plaintext);
    // A DEK row was provisioned on first use
    expect(db.state.rows).toHaveLength(1);
    expect(db.state.rows[0]!.key_version).toBe(1);
  });

  it('detects ciphertext tampering (flipped byte → throws)', async () => {
    const envelope = await encryptField(ORG_A, 'sensitive message body');
    const parts = envelope.split(':');
    const ct = Buffer.from(parts[4]!, 'base64');
    ct[0] = ct[0]! ^ 0xff; // flip a byte
    parts[4] = ct.toString('base64');
    const tampered = parts.join(':');

    await expect(decryptField(ORG_A, tampered)).rejects.toThrow();
  });

  it('rejects an envelope replayed into another org even with the same DEK (AAD)', async () => {
    const envelope = await encryptField(ORG_A, 'org-bound secret');

    // Adversarial setup: give ORG_B a copy of ORG_A's DEK row so the only
    // remaining defence is the AAD binding — the wrapped key itself is also
    // AAD-bound to the org, so unwrapping already fails, which is the point.
    const rowA = db.state.rows.find((r) => r.organisation_id === ORG_A)!;
    db.state.rows.push({ ...rowA, organisation_id: ORG_B });

    await expect(decryptField(ORG_B, envelope)).rejects.toThrow();
  });

  it('logs a loud dev-fallback warning when the master key env var is unset', async () => {
    // test-setup.ts leaves COPE_FIELD_ENCRYPTION_MASTER_KEY unset and
    // NODE_ENV=test, so the HKDF-from-JWT_SECRET fallback path is taken.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await encryptField(ORG_A, 'anything');

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('DEV-ONLY master key'));
    warnSpy.mockRestore();
  });

  it('rotation: new envelopes use v2, old v1 envelopes remain decryptable', async () => {
    const oldEnvelope = await encryptField(ORG_A, 'written before rotation');
    expect(oldEnvelope.startsWith('v1:1:')).toBe(true);

    const newVersion = await rotateOrgKey(ORG_A);
    expect(newVersion).toBe(2);

    const newEnvelope = await encryptField(ORG_A, 'written after rotation');
    expect(newEnvelope.startsWith('v1:2:')).toBe(true);

    await expect(decryptField(ORG_A, oldEnvelope)).resolves.toBe('written before rotation');
    await expect(decryptField(ORG_A, newEnvelope)).resolves.toBe('written after rotation');

    // Old row retained (stamped rotated), new active row inserted
    const rows = db.state.rows.filter((r) => r.organisation_id === ORG_A);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.key_version === 1)!.rotated_at).not.toBeNull();
    expect(rows.find((r) => r.key_version === 2)!.rotated_at).toBeNull();
  });

  it('pins the exact wire format: v1:<int>:<b64>:<b64>:<b64> (production data contract)', async () => {
    // Existing encrypted rows in production must keep decrypting — this shape
    // is the serialization contract shared by the field envelope and (minus
    // the v1:<version>: prefix) the wrapped-DEK column.
    const envelope = await encryptField(ORG_A, 'wire-format pinned message');
    expect(envelope).toMatch(
      /^v1:\d+:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/,
    );
    const [, version, ivB64, tagB64] = envelope.split(':') as [string, string, string, string];
    expect(Number(version)).toBe(1);
    expect(Buffer.from(ivB64, 'base64')).toHaveLength(12); // GCM IV
    expect(Buffer.from(tagB64, 'base64')).toHaveLength(16); // GCM auth tag

    const wrappedDek = db.state.rows[0]!.wrapped_key;
    expect(wrappedDek).toMatch(
      /^[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$/,
    );
  });

  it('rejects malformed envelopes', async () => {
    await expect(decryptField(ORG_A, 'not-an-envelope')).rejects.toThrow(/Malformed/);
    await expect(decryptField(ORG_A, 'v9:1:a:b:c')).rejects.toThrow(/Malformed/);
    // Right segment count but non-base64 payload segments
    await expect(decryptField(ORG_A, 'v1:1:%%%:$$$:@@@')).rejects.toThrow(/Malformed/);
  });

  it('coalesces concurrent DEK loads after cache expiry into ONE query (no stampede)', async () => {
    const envelope = await encryptField(ORG_A, 'stampede-prone message body');

    // Simulate cold start / TTL expiry: the DEK row survives, the cache does not.
    clearFieldEncryptionCachesForTests();
    db.state.selectCount = 0;

    const [a, b] = await Promise.all([
      decryptField(ORG_A, envelope),
      decryptField(ORG_A, envelope),
    ]);

    expect(a).toBe('stampede-prone message body');
    expect(b).toBe('stampede-prone message body');
    expect(db.state.selectCount).toBe(1);
  });
});
