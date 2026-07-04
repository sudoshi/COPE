-- =============================================================================
-- 023 — Append-only audit_log enforcement + tamper-evident hash chain
--
-- 001_initial declared audit_log "append-only" by comment only; nothing at the
-- database level actually stopped an UPDATE or DELETE. This migration adds:
--
--   1. REVOKE UPDATE/DELETE from PUBLIC. Note: the repo defines no dedicated
--      app role (the API connects as the DATABASE_URL user, which owns the
--      tables — the only role reference in migrations is a commented-out
--      cope_worker in 007). A table owner bypasses grants, so the REVOKE is
--      defence-in-depth for any future non-owner roles; the trigger below is
--      the enforcement that actually binds.
--   2. A BEFORE UPDATE OR DELETE trigger that raises unconditionally. Only a
--      superuser who first drops the trigger can mutate rows — and doing so
--      breaks the hash chain (3), which is the tamper-evidence.
--   3. A sha256 hash chain: every new row stores prev_hash (the row_hash of
--      the previous chained row) and row_hash (digest over its own identity
--      fields + prev_hash). Deleting or altering any chained row breaks
--      recomputation and/or linkage for its successors.
--
-- Chain head: a dedicated single-row table (audit_log_chain_head) holds the
-- current tip hash. The insert trigger reads it, hashes the new row, and
-- updates it — all inside the inserting transaction. Do NOT select the head
-- with ORDER BY id DESC: BIGSERIAL ids are assigned when the INSERT starts,
-- BEFORE the trigger's lock is acquired, so under concurrency id order can
-- differ from chain (commit) order and an id-ordered head lookup picks a
-- non-tip row — forking the chain and making the fork-verification query
-- below report tampering, permanently, on a table nobody can repair. The
-- head-row UPDATE serializes correctly regardless of id assignment order.
--
-- Concurrency: the trigger takes pg_advisory_xact_lock AND updates the single
-- head row. The head-row UPDATE alone would serialize concurrent inserts
-- (row-level lock, held to commit); the advisory lock is belt-and-braces and
-- makes the critical section explicit. Either way the tip is deterministic.
--
-- ⚠  THROUGHPUT: the chain serializes ALL audit inserts by design — only one
--    transaction at a time can hold the head. Keep the critical section tiny
--    and NEVER wrap audit inserts in long-running transactions: both the
--    advisory xact lock and the head-row lock are held until COMMIT, so a
--    slow transaction that has inserted an audit row blocks every other
--    audit insert until it finishes. Insert audit rows in short, dedicated
--    transactions (or autocommit).
--
-- Timestamp encoding: occurred_at is hashed as extract(epoch ...) rather than
-- ::text so verification does not depend on the session TimeZone / DateStyle.
--
-- Backfill: historical rows keep prev_hash/row_hash = NULL and the chain
-- starts forward from the first post-migration insert. Rewriting history
-- would require UPDATEs on a table we are declaring append-only, and a
-- big-bang backfill proves nothing about rows that predate the mechanism.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- digest()

-- ---------------------------------------------------------------------------
-- 1. Revoke mutation privileges (defence-in-depth; see header note on roles)
-- ---------------------------------------------------------------------------
REVOKE UPDATE, DELETE ON audit_log FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 2. Hard append-only enforcement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_log_block_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_log_append_only ON audit_log;
CREATE TRIGGER trg_audit_log_append_only
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_block_mutation();

-- ---------------------------------------------------------------------------
-- 3. Tamper-evident hash chain
-- ---------------------------------------------------------------------------
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS row_hash  TEXT;

-- Single-row chain-head pointer (see header). The CHECK + PRIMARY KEY on the
-- constant column guarantee at most one row ever exists. Tampering with this
-- row cannot silently rewrite history: a stale/foreign current_hash makes the
-- next insert either fork the chain (caught by verification (c)) or point at
-- a nonexistent row_hash (caught by verification (b)).
CREATE TABLE IF NOT EXISTS audit_log_chain_head (
    singleton    BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    current_hash TEXT
);

INSERT INTO audit_log_chain_head (singleton, current_hash)
VALUES (TRUE, NULL)
ON CONFLICT (singleton) DO NOTHING;

CREATE OR REPLACE FUNCTION audit_log_hash_chain() RETURNS TRIGGER AS $$
DECLARE
    last_hash TEXT;
BEGIN
    -- Serialize the read-hash-update critical section. The FOR UPDATE row
    -- lock on the head row already serializes concurrent inserters (each
    -- blocks until the previous transaction commits, then re-reads the
    -- committed tip under READ COMMITTED); the advisory lock is deliberate
    -- belt-and-braces. Both are held until COMMIT — keep transactions short.
    PERFORM pg_advisory_xact_lock(hashtext('audit_log_hash_chain'));

    SELECT current_hash INTO last_hash
    FROM audit_log_chain_head
    WHERE singleton
    FOR UPDATE;

    NEW.prev_hash := last_hash;
    NEW.row_hash  := encode(
        digest(
            COALESCE(last_hash, 'genesis')
                || NEW.id::TEXT
                || NEW.action
                || COALESCE(NEW.resource_type, '')
                || EXTRACT(EPOCH FROM NEW.occurred_at)::TEXT,
            'sha256'
        ),
        'hex'
    );

    UPDATE audit_log_chain_head
    SET current_hash = NEW.row_hash
    WHERE singleton;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_log_hash_chain ON audit_log;
CREATE TRIGGER trg_audit_log_hash_chain
    BEFORE INSERT ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_hash_chain();

-- ---------------------------------------------------------------------------
-- Verification procedure (run all of these; every query must return zero rows
-- except (e), which must return exactly the count of chained rows).
--
-- (a) Content integrity — recompute each chained row's hash from its own
--     stored fields; any mismatch means the row was altered after insert:
--
--     SELECT id FROM audit_log
--     WHERE row_hash IS NOT NULL
--       AND row_hash <> encode(digest(
--             COALESCE(prev_hash, 'genesis') || id::TEXT || action
--               || COALESCE(resource_type, '')
--               || EXTRACT(EPOCH FROM occurred_at)::TEXT,
--             'sha256'), 'hex');
--
-- (b) Linkage — every prev_hash must point at an existing row_hash; a hit
--     here means a chained row was deleted out from under its successor:
--
--     SELECT a.id FROM audit_log a
--     WHERE a.prev_hash IS NOT NULL
--       AND NOT EXISTS (SELECT 1 FROM audit_log b WHERE b.row_hash = a.prev_hash);
--
-- (c) No forks — each chain link may be extended exactly once:
--
--     SELECT prev_hash FROM audit_log
--     WHERE prev_hash IS NOT NULL
--     GROUP BY prev_hash HAVING COUNT(*) > 1;
--
-- (d) Head consistency — the stored head must be the unique tip (the one
--     chained row no other row's prev_hash references):
--
--     SELECT h.current_hash FROM audit_log_chain_head h
--     WHERE EXISTS (SELECT 1 FROM audit_log WHERE row_hash IS NOT NULL)
--       AND h.current_hash IS DISTINCT FROM (
--             SELECT a.row_hash FROM audit_log a
--             WHERE a.row_hash IS NOT NULL
--               AND NOT EXISTS (SELECT 1 FROM audit_log b
--                               WHERE b.prev_hash = a.row_hash));
--
-- (e) Full walk — follow prev_hash linkage backwards from the head; the walk
--     must reach every chained row (count equals the chained-row count, and
--     the terminal row is the genesis row with prev_hash IS NULL):
--
--     WITH RECURSIVE chain AS (
--       SELECT a.id, a.prev_hash, a.row_hash
--       FROM audit_log a
--       JOIN audit_log_chain_head h ON h.current_hash = a.row_hash
--       UNION ALL
--       SELECT p.id, p.prev_hash, p.row_hash
--       FROM audit_log p
--       JOIN chain c ON c.prev_hash = p.row_hash
--     )
--     SELECT (SELECT COUNT(*) FROM chain) AS walked,
--            (SELECT COUNT(*) FROM audit_log WHERE row_hash IS NOT NULL) AS chained;
--     -- walked must equal chained
--
-- Additionally, exactly one chained row (the genesis row) should have
-- row_hash IS NOT NULL AND prev_hash IS NULL.
-- ---------------------------------------------------------------------------

COMMENT ON TABLE audit_log IS
    'Append-only HIPAA audit trail. UPDATE/DELETE blocked by trigger '
    'trg_audit_log_append_only; rows are sha256 hash-chained (prev_hash/row_hash) '
    'with the tip tracked in audit_log_chain_head — see migration 023 for the '
    'verification queries. Chain inserts are serialized by design: keep audit '
    'inserts in short transactions. Partition by occurred_at monthly at scale.';

COMMENT ON TABLE audit_log_chain_head IS
    'Single-row pointer to the audit_log hash-chain tip. Read+updated under '
    'pg_advisory_xact_lock by trg_audit_log_hash_chain so the tip is '
    'deterministic under concurrency (never derived from id order — BIGSERIAL '
    'ids are assigned before the lock and do not reflect chain order).';

COMMENT ON COLUMN audit_log.prev_hash IS
    'row_hash of the previously chained row (NULL for pre-023 rows and the genesis row).';

COMMENT ON COLUMN audit_log.row_hash IS
    'sha256 over prev_hash (or ''genesis'') || id || action || resource_type || '
    'epoch(occurred_at), hex-encoded. NULL only on rows inserted before migration 023.';

COMMIT;
