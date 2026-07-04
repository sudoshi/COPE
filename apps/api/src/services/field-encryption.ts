// =============================================================================
// COPE API — Field-level envelope encryption (Phase 1.1)
//
// Encrypts individual PHI fields (secure-message bodies) with a per-organisation
// Data Encryption Key (DEK), itself wrapped by a master key from the
// environment. node:crypto only — no external dependencies.
//
// Key hierarchy:
//   COPE_FIELD_ENCRYPTION_MASTER_KEY (env, base64, 32 bytes)
//     └─ wraps one DEK per organisation (data_encryption_keys.wrapped_key)
//          └─ encrypts field values (AES-256-GCM, AAD = organisation_id)
//
// Envelope format (compact, versioned, self-describing):
//   v1:<key_version>:<iv_b64>:<tag_b64>:<ciphertext_b64>
//
// Rotation: rotateOrgKey() stamps rotated_at on the active DEK row and inserts
// key_version + 1. Old rows are retained so historical envelopes (which carry
// their key_version) remain decryptable. New encryptions always use the active
// (un-rotated) version. See docs/security/FIELD-ENCRYPTION.md for the runbook.
//
// Dev/test fallback: when the master key env var is unset outside production,
// a deterministic key is derived from JWT_SECRET via HKDF and a loud warning
// is logged. Production with a missing key fails fast at startup (config.ts).
// =============================================================================

import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { sql } from '@cope/db';
import { config } from '../config.js';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const ENVELOPE_VERSION = 'v1';

/** Unwrapped DEKs are cached in-memory with a modest TTL. */
const DEK_CACHE_TTL_MS = 5 * 60_000;

// ---------------------------------------------------------------------------
// Master key
// ---------------------------------------------------------------------------

let masterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (masterKey) return masterKey;

  const raw = config.fieldEncryptionMasterKey;
  if (raw) {
    const buf = Buffer.from(raw, 'base64');
    if (buf.length !== KEY_BYTES) {
      throw new Error(
        `COPE_FIELD_ENCRYPTION_MASTER_KEY must be base64 of exactly ${KEY_BYTES} bytes ` +
          `(got ${buf.length}). Generate one with: openssl rand -base64 32`,
      );
    }
    masterKey = buf;
    return masterKey;
  }

  // config.ts already fails fast in production; this is a second line of defence.
  if (config.isProd) {
    throw new Error('COPE_FIELD_ENCRYPTION_MASTER_KEY is required in production');
  }

  console.warn(
    '[field-encryption] ⚠️  COPE_FIELD_ENCRYPTION_MASTER_KEY is not set — deriving a ' +
      'DEV-ONLY master key from JWT_SECRET via HKDF. Encrypted data is only as secret ' +
      'as JWT_SECRET. NEVER run production this way.',
  );
  masterKey = Buffer.from(
    hkdfSync('sha256', config.jwtSecret, 'cope-field-encryption', 'dek-master-key-v1', KEY_BYTES),
  );
  return masterKey;
}

// ---------------------------------------------------------------------------
// Low-level AES-256-GCM helpers (shared by DEK wrapping and field encryption)
// ---------------------------------------------------------------------------

function gcmEncrypt(key: Buffer, plaintext: Buffer, aad: string): { iv: Buffer; tag: Buffer; ct: Buffer } {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), ct };
}

function gcmDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer, aad: string): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

// ---------------------------------------------------------------------------
// GCM wire serialisation — the ONE place the `<iv_b64>:<tag_b64>:<ct_b64>`
// format lives. Used by BOTH layers: DEK wrapping stores it bare; field
// envelopes prepend the `v1:<key_version>:` prefix on top. The byte format is
// production data — never change it without a versioned migration.
// ---------------------------------------------------------------------------

interface GcmPayload {
  iv: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
}

// Standard base64 alphabet with optional padding. `*` (not `+`) because an
// empty plaintext legitimately produces an empty ciphertext segment.
const BASE64_SEGMENT = /^[A-Za-z0-9+/]*={0,2}$/;

/** Serialises GCM parts to `<iv_b64>:<tag_b64>:<ct_b64>`. */
function encodeGcm({ iv, tag, ciphertext }: GcmPayload): string {
  return `${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/** Parses `<iv_b64>:<tag_b64>:<ct_b64>`; throws on segment-count or base64 violations. */
function decodeGcm(encoded: string): GcmPayload {
  const parts = encoded.split(':');
  if (parts.length !== 3) {
    throw new Error(`Malformed GCM payload: expected 3 segments, got ${parts.length}`);
  }
  const [ivB64, tagB64, ctB64] = parts as [string, string, string];
  for (const segment of parts) {
    if (!BASE64_SEGMENT.test(segment)) {
      throw new Error('Malformed GCM payload: segment is not valid base64');
    }
  }
  return {
    iv: Buffer.from(ivB64, 'base64'),
    tag: Buffer.from(tagB64, 'base64'),
    ciphertext: Buffer.from(ctB64, 'base64'),
  };
}

/** Wraps a raw DEK with the master key. Format: <iv_b64>:<tag_b64>:<ct_b64>. */
function wrapDek(dek: Buffer, orgId: string): string {
  const { iv, tag, ct } = gcmEncrypt(getMasterKey(), dek, orgId);
  return encodeGcm({ iv, tag, ciphertext: ct });
}

function unwrapDek(wrapped: string, orgId: string): Buffer {
  const { iv, tag, ciphertext } = decodeGcm(wrapped);
  return gcmDecrypt(getMasterKey(), iv, tag, ciphertext, orgId);
}

// ---------------------------------------------------------------------------
// Per-organisation DEK loading / caching
// ---------------------------------------------------------------------------

interface DekRow {
  wrapped_key: string;
  key_version: number;
  rotated_at: string | Date | null;
}

interface OrgKeySet {
  /** Unwrapped DEKs by version — old versions stay decryptable after rotation. */
  keysByVersion: Map<number, Buffer>;
  /** Version used for new encryptions (the un-rotated row). */
  activeVersion: number;
  expiresAt: number;
}

const dekCache = new Map<string, OrgKeySet>();

/**
 * In-flight load memo: on cold start / TTL expiry, N concurrent decrypts
 * (e.g. a page of 50 messages in Promise.all) would otherwise each fire an
 * identical DEK SELECT + unwrap. Concurrent callers await the same promise;
 * the entry is cleared on settle so a failed load is retried next call.
 */
const pendingLoads = new Map<string, Promise<OrgKeySet>>();

function loadOrgKeys(orgId: string): Promise<OrgKeySet> {
  const cached = dekCache.get(orgId);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached);

  const pending = pendingLoads.get(orgId);
  if (pending) return pending;

  const load = loadOrgKeysUncached(orgId).finally(() => {
    pendingLoads.delete(orgId);
  });
  pendingLoads.set(orgId, load);
  return load;
}

async function loadOrgKeysUncached(orgId: string): Promise<OrgKeySet> {
  let rows = await sql<DekRow[]>`
    SELECT wrapped_key, key_version, rotated_at
    FROM data_encryption_keys
    WHERE organisation_id = ${orgId}::UUID
    ORDER BY key_version
  `;

  if (rows.length === 0) {
    // First use for this org: generate + persist a DEK. ON CONFLICT DO NOTHING
    // keeps concurrent first-writers safe — losers re-read the winner's row.
    const dek = randomBytes(KEY_BYTES);
    const initialVersion = 1;
    await sql`
      INSERT INTO data_encryption_keys (organisation_id, wrapped_key, key_version)
      VALUES (${orgId}::UUID, ${wrapDek(dek, orgId)}, ${initialVersion})
      ON CONFLICT (organisation_id, key_version) DO NOTHING
    `;
    rows = await sql<DekRow[]>`
      SELECT wrapped_key, key_version, rotated_at
      FROM data_encryption_keys
      WHERE organisation_id = ${orgId}::UUID
      ORDER BY key_version
    `;
    if (rows.length === 0) throw new Error(`Failed to provision DEK for org ${orgId}`);
  }

  const keysByVersion = new Map<number, Buffer>();
  let activeVersion = 0;
  for (const row of rows) {
    keysByVersion.set(row.key_version, unwrapDek(row.wrapped_key, orgId));
    if (row.rotated_at === null) activeVersion = row.key_version;
  }
  // Defensive: if every row is stamped rotated (should be impossible under the
  // partial unique index), fall back to the newest version.
  if (activeVersion === 0) activeVersion = Math.max(...keysByVersion.keys());

  const keySet: OrgKeySet = { keysByVersion, activeVersion, expiresAt: Date.now() + DEK_CACHE_TTL_MS };
  dekCache.set(orgId, keySet);
  return keySet;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Encrypts a field value under the organisation's active DEK.
 * Returns the compact envelope: v1:<key_version>:<iv_b64>:<tag_b64>:<ct_b64>.
 * AAD = orgId, so an envelope cannot be replayed into another organisation
 * even if DEKs were ever shared.
 */
export async function encryptField(orgId: string, plaintext: string): Promise<string> {
  const keySet = await loadOrgKeys(orgId);
  const key = keySet.keysByVersion.get(keySet.activeVersion);
  if (!key) throw new Error(`Active DEK v${keySet.activeVersion} missing for org ${orgId}`);

  const { iv, tag, ct } = gcmEncrypt(key, Buffer.from(plaintext, 'utf8'), orgId);
  return `${ENVELOPE_VERSION}:${keySet.activeVersion}:${encodeGcm({ iv, tag, ciphertext: ct })}`;
}

/**
 * Decrypts an envelope produced by encryptField(). Throws on tampering
 * (GCM auth failure), wrong organisation (AAD mismatch), or unknown key version.
 */
export async function decryptField(orgId: string, envelope: string): Promise<string> {
  const parts = envelope.split(':');
  if (parts.length !== 5 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error('Malformed field-encryption envelope');
  }
  const versionStr = parts[1]!;
  const keyVersion = parseInt(versionStr, 10);
  if (!Number.isInteger(keyVersion) || keyVersion < 1) {
    throw new Error('Malformed field-encryption envelope: bad key version');
  }
  const { iv, tag, ciphertext } = decodeGcm(parts.slice(2).join(':'));

  let keySet = await loadOrgKeys(orgId);
  let key = keySet.keysByVersion.get(keyVersion);
  if (!key) {
    // Version not in cache (e.g. rotation happened on another node) — refresh.
    dekCache.delete(orgId);
    keySet = await loadOrgKeys(orgId);
    key = keySet.keysByVersion.get(keyVersion);
  }
  if (!key) throw new Error(`Unknown DEK version ${keyVersion} for org ${orgId}`);

  return gcmDecrypt(key, iv, tag, ciphertext, orgId).toString('utf8');
}

/**
 * Rotates the organisation's DEK: stamps rotated_at on the active row and
 * inserts key_version + 1. Old versions remain decryptable; new encryptions
 * pick up the new version immediately (cache invalidated).
 * Operational runbook: docs/security/FIELD-ENCRYPTION.md.
 */
export async function rotateOrgKey(orgId: string): Promise<number> {
  const keySet = await loadOrgKeys(orgId);
  const newVersion = Math.max(...keySet.keysByVersion.keys()) + 1;
  const dek = randomBytes(KEY_BYTES);

  await sql`
    UPDATE data_encryption_keys
    SET rotated_at = NOW()
    WHERE organisation_id = ${orgId}::UUID AND rotated_at IS NULL
  `;
  await sql`
    INSERT INTO data_encryption_keys (organisation_id, wrapped_key, key_version)
    VALUES (${orgId}::UUID, ${wrapDek(dek, orgId)}, ${newVersion})
    ON CONFLICT (organisation_id, key_version) DO NOTHING
  `;

  dekCache.delete(orgId);
  return newVersion;
}

/**
 * Test-only: clears the in-memory DEK cache and the memoized master key so
 * suites can exercise cold-start paths (e.g. the dev-fallback warning).
 */
export function clearFieldEncryptionCachesForTests(): void {
  dekCache.clear();
  pendingLoads.clear();
  masterKey = null;
}
