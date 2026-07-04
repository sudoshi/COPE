// =============================================================================
// COPE API — Refresh token service tests
// First-party rotating refresh tokens (protected auth surface — tests only,
// see .claude/rules/auth-system.md). Verifies: opaque tokens stored as sha256
// hashes only, rotation revokes the presented token, and RFC 6819 reuse
// detection revokes the whole session line for the user.
//
// No live Postgres: '@cope/db' is mocked with a stateful in-memory
// refresh_tokens table driven by the SQL text the service actually emits.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

const db = vi.hoisted(() => {
  interface TokenRow {
    id: string;
    user_id: string;
    user_role: string;
    org_id: string | null;
    token_hash: string;
    revoked: boolean;
    expired: boolean;
    replaced_by: string | null;
  }

  const state = {
    tokens: new Map<string, TokenRow>(), // keyed by token_hash
    calls: [] as { text: string; values: unknown[] }[],
    nextId: 1,
  };

  const reset = (): void => {
    state.tokens.clear();
    state.calls.length = 0;
    state.nextId = 1;
  };

  function dispatch(text: string, values: unknown[]): Record<string, unknown>[] {
    if (text.startsWith('INSERT INTO refresh_tokens')) {
      const [userId, role, orgId, tokenHash] = values as [string, string, string | null, string];
      state.tokens.set(tokenHash, {
        id: `token-row-${state.nextId++}`,
        user_id: userId,
        user_role: role,
        org_id: orgId,
        token_hash: tokenHash,
        revoked: false,
        expired: false,
        replaced_by: null,
      });
      return [];
    }
    if (text.startsWith('SELECT') && text.includes('FROM refresh_tokens WHERE token_hash = $')) {
      const row = state.tokens.get(values[0] as string);
      if (!row) return [];
      return [{
        id: row.id,
        user_id: row.user_id,
        user_role: row.user_role,
        org_id: row.org_id,
        expired: row.expired,
        revoked: row.revoked,
      }];
    }
    if (text.startsWith('UPDATE refresh_tokens') && text.includes('replaced_by')) {
      // values: [hash of the replacement token, id of the rotated-out row]
      const [newHash, rotatedId] = values as [string, string];
      const replacement = state.tokens.get(newHash);
      for (const row of state.tokens.values()) {
        if (row.id === rotatedId) {
          row.revoked = true;
          row.replaced_by = replacement?.id ?? null;
        }
      }
      return [];
    }
    if (text.startsWith('UPDATE refresh_tokens') && text.includes('WHERE user_id = $')) {
      const userId = values[0] as string;
      for (const row of state.tokens.values()) {
        if (row.user_id === userId && !row.revoked) row.revoked = true;
      }
      return [];
    }
    return [];
  }

  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> => {
      const text = strings.raw.join('$').replace(/\s+/g, ' ').trim();
      state.calls.push({ text, values });
      return Promise.resolve(dispatch(text, values));
    },
    { json: (v: unknown): unknown => v },
  );

  return { sql, state, reset };
});
vi.mock('@cope/db', () => ({ sql: db.sql }));

import { config } from '../config.js';
import {
  hashToken,
  parseDurationSeconds,
  issueRefreshToken,
  rotateRefreshToken,
  revokeAllForUser,
} from './refresh-tokens.js';

const USER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER_USER_ID = '9b2fbb47-3c11-4d24-9d3b-6f1e8a7c5d21';
const ORG_ID = 'f46cc7e7-163a-4291-acc3-148044a5b232';
const OWNER = { userId: USER_ID, role: 'clinician' as const, orgId: ORG_ID };

const revocationCalls = () =>
  db.state.calls.filter(
    (c) => c.text.startsWith('UPDATE refresh_tokens') && c.text.includes('WHERE user_id = $'),
  );

describe('hashToken', () => {
  it('produces a 64-char hex sha256 digest', () => {
    const hash = hashToken('some-raw-token');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash('sha256').update('some-raw-token').digest('hex'));
  });

  it('is deterministic and input-sensitive', () => {
    expect(hashToken('a')).toBe(hashToken('a'));
    expect(hashToken('a')).not.toBe(hashToken('b'));
  });
});

describe('parseDurationSeconds', () => {
  it.each([
    ['30s', 30],
    ['15m', 900],
    ['2h', 7200],
    ['7d', 604800],
    [' 7d ', 604800],
  ])('parses %s → %d seconds', (input, expected) => {
    expect(parseDurationSeconds(input)).toBe(expected);
  });

  it.each(['7w', 'abc', '15', 'm', ''])('rejects unsupported format %j', (input) => {
    expect(() => parseDurationSeconds(input)).toThrow('Unsupported duration format');
  });
});

describe('issueRefreshToken', () => {
  beforeEach(() => db.reset());

  it('returns an opaque 256-bit base64url token and stores only its sha256 hash', async () => {
    const raw = await issueRefreshToken(OWNER);

    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes base64url, unpadded

    const insert = db.state.calls.find((c) => c.text.startsWith('INSERT INTO refresh_tokens'));
    expect(insert).toBeDefined();
    expect(insert!.values[0]).toBe(USER_ID);
    expect(insert!.values[1]).toBe('clinician');
    expect(insert!.values[2]).toBe(ORG_ID);
    expect(insert!.values[3]).toBe(hashToken(raw));
    expect(insert!.values[4]).toBe(parseDurationSeconds(config.jwtRefreshExpiry));

    // The raw token must never travel to the database in any statement.
    for (const call of db.state.calls) {
      expect(call.values).not.toContain(raw);
    }
  });

  it('issues a unique token per call', async () => {
    const a = await issueRefreshToken(OWNER);
    const b = await issueRefreshToken(OWNER);
    expect(a).not.toBe(b);
    expect(db.state.tokens.size).toBe(2);
  });
});

describe('rotateRefreshToken', () => {
  beforeEach(() => db.reset());

  it('rotates a valid token: returns owner + new token, revokes the old row', async () => {
    const oldRaw = await issueRefreshToken(OWNER);

    const rotated = await rotateRefreshToken(oldRaw);
    expect(rotated).not.toBeNull();
    expect(rotated!.owner).toEqual({ userId: USER_ID, role: 'clinician', orgId: ORG_ID });
    expect(rotated!.newToken).not.toBe(oldRaw);

    const oldRow = db.state.tokens.get(hashToken(oldRaw))!;
    const newRow = db.state.tokens.get(hashToken(rotated!.newToken))!;
    expect(oldRow.revoked).toBe(true);
    expect(oldRow.replaced_by).toBe(newRow.id); // rotation chain link
    expect(newRow.revoked).toBe(false);
  });

  it('detects reuse of a rotated token and revokes every session for the user (RFC 6819)', async () => {
    const oldRaw = await issueRefreshToken(OWNER);
    const rotated = await rotateRefreshToken(oldRaw);
    const unrelatedRaw = await issueRefreshToken(OWNER); // second live session, same user

    // Replay the already-rotated token — treated as theft.
    const replay = await rotateRefreshToken(oldRaw);
    expect(replay).toBeNull();

    // The revoke-all UPDATE must have fired for this user.
    const revocations = revocationCalls();
    expect(revocations.length).toBeGreaterThanOrEqual(1);
    expect(revocations.at(-1)!.values[0]).toBe(USER_ID);

    // Every token in the family/chain is now dead, including the newest ones.
    expect(db.state.tokens.get(hashToken(rotated!.newToken))!.revoked).toBe(true);
    expect(db.state.tokens.get(hashToken(unrelatedRaw))!.revoked).toBe(true);

    // And the revoked replacement can no longer be rotated either.
    expect(await rotateRefreshToken(rotated!.newToken)).toBeNull();
  });

  it('returns null for an unknown token without revoking anything', async () => {
    await issueRefreshToken(OWNER);
    const before = revocationCalls().length;

    expect(await rotateRefreshToken('completely-unknown-token')).toBeNull();
    expect(revocationCalls().length).toBe(before);
  });

  it('returns null for an expired token without treating it as theft', async () => {
    const raw = await issueRefreshToken(OWNER);
    db.state.tokens.get(hashToken(raw))!.expired = true;

    expect(await rotateRefreshToken(raw)).toBeNull();
    expect(revocationCalls().length).toBe(0);
    // Expired ≠ reused: the row is not revoked and no new token was minted.
    expect(db.state.tokens.get(hashToken(raw))!.revoked).toBe(false);
    expect(db.state.tokens.size).toBe(1);
  });
});

describe('revokeAllForUser', () => {
  beforeEach(() => db.reset());

  it("revokes only the target user's live tokens", async () => {
    const mine = await issueRefreshToken(OWNER);
    const theirs = await issueRefreshToken({ userId: OTHER_USER_ID, role: 'patient', orgId: ORG_ID });

    await revokeAllForUser(USER_ID);

    expect(db.state.tokens.get(hashToken(mine))!.revoked).toBe(true);
    expect(db.state.tokens.get(hashToken(theirs))!.revoked).toBe(false);
  });
});
