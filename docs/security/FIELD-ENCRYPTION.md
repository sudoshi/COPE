# Field-Level Encryption (Phase 1.1)

Envelope encryption for individual PHI fields, introduced with secure messaging
(migration `022_messaging.sql`). Message bodies are encrypted **from day one**
— there has never been a plaintext `messages.body` column, per the development
plan's "do not ship plaintext then migrate" mandate.

Implementation: `apps/api/src/services/field-encryption.ts` (node:crypto only,
no external KMS dependency in v1).

## Scheme

- **Cipher:** AES-256-GCM (authenticated encryption) for both key wrapping and
  field encryption.
- **AAD:** the `organisation_id` (UUID string, UTF-8) is bound as additional
  authenticated data at BOTH layers. A ciphertext copied between organisations
  fails authentication even if key material were ever shared.
- **IV:** 12 random bytes per encryption, never reused (fresh `randomBytes`
  per call).

### Envelope format

Stored in `messages.body_encrypted` as a compact, versioned, self-describing
string:

```
v1:<key_version>:<iv_b64>:<tag_b64>:<ciphertext_b64>
```

- `v1` — envelope format version (crypto-agility: a future `v2` can change
  cipher/layout without touching existing rows).
- `<key_version>` — which DEK version of the org encrypted this value.

Wrapped DEKs in `data_encryption_keys.wrapped_key` use the same GCM layout
without the version prefix: `<iv_b64>:<tag_b64>:<ciphertext_b64>`.

## Key hierarchy

```
COPE_FIELD_ENCRYPTION_MASTER_KEY            (env var, base64, exactly 32 bytes)
  │  never persisted; held in process memory only
  │
  └── wraps ──► per-organisation DEK        (data_encryption_keys.wrapped_key,
        │        32 random bytes,            AES-256-GCM, AAD = organisation_id,
        │        one ACTIVE row per org,     UNIQUE(org, key_version); partial
        │        rotated rows retained)      unique index enforces one active)
        │
        └── encrypts ──► field values       (messages.body_encrypted,
                          AES-256-GCM,       AAD = organisation_id,
                          envelope carries   key_version for decrypt routing)
```

- DEKs are generated lazily on an organisation's first encryption
  (`INSERT ... ON CONFLICT DO NOTHING` makes concurrent first-writers safe).
- Unwrapped DEKs are cached in process memory with a 5-minute TTL; a cache miss
  on an unknown `key_version` (e.g. rotation performed by another node) forces
  a DB re-read before failing.

### Master key sourcing

| Environment | Behaviour |
|---|---|
| `NODE_ENV=production` | `COPE_FIELD_ENCRYPTION_MASTER_KEY` is **required** — `config.ts` throws at startup if missing (fail fast, no silent fallback). |
| dev / test | If unset, a deterministic key is derived from `JWT_SECRET` via HKDF-SHA256 (salt `cope-field-encryption`, info `dek-master-key-v1`) and a loud warning is logged. Never acceptable in production. |

Generate a production key with:

```bash
openssl rand -base64 32
```

## Key rotation runbook

Rotation model: **rotate the DEK forward; old versions stay decryptable.**
The envelope's `key_version` routes every decrypt to the right key, so
rotation requires **no data migration** and no downtime.

1. **Rotate an organisation's DEK** (e.g. suspected exposure, scheduled
   rotation). From an API-context Node REPL / admin script:

   ```ts
   import { rotateOrgKey } from './services/field-encryption.js';
   await rotateOrgKey(orgId); // returns the new key_version
   ```

   Effect: the active row gets `rotated_at = NOW()`, a new row is inserted at
   `key_version + 1`, the in-process cache is invalidated. New writes use the
   new version immediately; existing envelopes keep decrypting under their
   recorded version. Other API nodes pick up the new version on cache expiry
   (≤ 5 min) or on first sight of an unknown version.

2. **Rotate the MASTER key** (env var compromise). This requires re-wrapping
   every DEK (not the field data): for each `data_encryption_keys` row, unwrap
   `wrapped_key` with the old master key and re-wrap with the new one, then
   deploy the new `COPE_FIELD_ENCRYPTION_MASTER_KEY` with the updated rows in
   the same maintenance window. Field ciphertexts are untouched — only the
   ~1-row-per-org key table is rewritten. (No script ships for this yet;
   treat as a supervised operation.)

3. **Never delete** `data_encryption_keys` rows. A deleted rotated row makes
   every envelope written under that version permanently undecryptable.
   Deliberate crypto-shredding of an org's data is the only reason to remove
   rows, and must go through compliance.

## Explicit trade-off: no server-side search over encrypted fields (decided)

Plan Phase 1.1 requires this be decided explicitly rather than discovered
later:

**Encrypted message bodies are NOT server-searchable — search scope is reduced
by design.** PostgreSQL full-text search, `LIKE`, trigram indexes, and the
global `/search` routes cannot see message plaintext, and no plaintext shadow
column, FTS vector, or reversible index may ever be added for them (any of
those would silently reintroduce plaintext at rest and defeat the scheme).

Consequences and accepted mitigations:

- Thread **subjects are deliberately stored in plaintext** and are the
  server-searchable surface for messaging (subjects must therefore be treated
  as low-sensitivity by UX copy: patients are prompted with neutral subject
  suggestions, never symptom details).
- Client-side search over decrypted messages (e.g. within the mobile app's
  local WatermelonDB copy of the patient's own threads) remains possible and
  is the sanctioned path for body search.
- Crisis-language screening runs on plaintext **before encryption** on every
  patient-authored write path (REST + offline sync), so the safety pipeline is
  unaffected by the loss of at-rest searchability.

## Threat model notes

- Protects against: database dumps/backups exposure, direct SQL access without
  the master key, cross-org ciphertext replay (AAD), silent ciphertext
  tampering (GCM tag), accidental plaintext logging of the `body_encrypted`
  column.
- Does NOT protect against: a compromised API process (it holds unwrapped DEKs
  in memory by necessity), or a compromised host that can read the env var.
  E2EE (client-held keys) is a future phase and is deliberately out of scope —
  clinicians must be able to read patient messages server-side for safety
  workflows.
- RLS: `data_encryption_keys` has no patient-facing policy; unwrapping happens
  exclusively inside the API service.

## Test coverage

`apps/api/src/services/field-encryption.test.ts` (no live Postgres required):
round-trip, tamper detection (bit-flip → auth failure), cross-org AAD
rejection, dev-fallback warning path, rotation (old versions decryptable, new
writes on the new version), malformed-envelope rejection.
