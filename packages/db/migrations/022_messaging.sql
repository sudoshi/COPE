-- =============================================================================
-- COPE — Migration 022: Secure messaging (Phase 2) + field-encryption keys (Phase 1.1)
--
-- Clinician↔patient secure messaging, encrypted from day one — message bodies
-- are NEVER stored in plaintext (plan mandate: "do not ship plaintext then
-- migrate"). Bodies live in messages.body_encrypted as a versioned AES-256-GCM
-- envelope string produced by apps/api/src/services/field-encryption.ts:
--
--     v1:<key_version>:<iv_b64>:<tag_b64>:<ciphertext_b64>
--
-- Key hierarchy (envelope encryption):
--     COPE_FIELD_ENCRYPTION_MASTER_KEY (env, 32 bytes)
--       └─ wraps one Data Encryption Key (DEK) per organisation, persisted in
--          data_encryption_keys.wrapped_key. Rotation inserts a new row with
--          key_version + 1 and stamps rotated_at on the old row; old versions
--          remain decryptable (the envelope carries its key_version).
--
-- Messages are APPEND-ONLY: body_encrypted is immutable and rows cannot be
-- deleted (enforced by trigger). Edits insert a superseding row that points at
-- the original via supersedes_message_id.
--
-- Guardrails encoded here:
--   * response_expectation_hours (default 72) is part of the schema — messaging
--     is not a crisis channel and every thread carries its response window.
--   * crisis_language_detected marks patient messages that tripped the
--     crisis-language screen (routing signal only — delivery is never blocked).
-- =============================================================================


-- =============================================================================
-- SECTION 1 — PER-ORGANISATION DATA ENCRYPTION KEYS
-- =============================================================================

CREATE TABLE data_encryption_keys (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     UUID        NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    -- Base64 envelope (iv:tag:ciphertext) of the 32-byte DEK, wrapped with the
    -- master key (AES-256-GCM, AAD = organisation_id). The raw DEK never
    -- touches disk.
    wrapped_key         TEXT        NOT NULL,
    key_version         INT         NOT NULL DEFAULT 1,
    algorithm           TEXT        NOT NULL DEFAULT 'aes-256-gcm',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- NULL = this is the active version used for new encryptions.
    rotated_at          TIMESTAMPTZ,
    UNIQUE (organisation_id, key_version)
);

-- Exactly one ACTIVE key per organisation; rotated rows are retained so
-- historical envelopes (which carry their key_version) stay decryptable.
CREATE UNIQUE INDEX idx_data_encryption_keys_active
    ON data_encryption_keys(organisation_id)
    WHERE rotated_at IS NULL;

COMMENT ON TABLE data_encryption_keys IS
    'Per-organisation data-encryption keys (DEKs) for field-level envelope encryption. '
    'wrapped_key is the DEK wrapped with COPE_FIELD_ENCRYPTION_MASTER_KEY (AES-256-GCM). '
    'Rotation: insert version+1, stamp rotated_at on the old row — never delete rows, old '
    'versions must remain decryptable. RLS grants org-scoped SELECT/INSERT to ALL app roles '
    'including patient: encrypt/decrypt runs server-side during patient requests (messaging '
    'POST + sync), so patient sessions must read (and lazily create) their own org''s key '
    'rows. Unwrapping needs the master key and never happens client-side. '
    'See docs/security/FIELD-ENCRYPTION.md.';


-- =============================================================================
-- SECTION 2 — MESSAGE THREADS
-- =============================================================================

CREATE TABLE message_threads (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     UUID        NOT NULL REFERENCES organisations(id),
    patient_id          UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    subject             TEXT        NOT NULL CHECK (char_length(subject) <= 200),
    status              TEXT        NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'closed', 'archived')),
    created_by_type     TEXT        NOT NULL
                            CHECK (created_by_type IN ('patient', 'clinician', 'system')),
    created_by_id       UUID,       -- NULL = system-initiated
    -- Guardrail: messaging is NOT a crisis channel. The care team's committed
    -- response window ships with every thread and is displayed on every surface.
    response_expectation_hours INT  NOT NULL DEFAULT 72,
    last_message_at     TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE message_threads IS
    'Secure-messaging threads between a patient and their care team. Visibility is '
    'care-team-scoped (OQ-009 journal-sharing model): patients see their own threads; '
    'clinicians see threads for care-team patients; org admins see all org threads. '
    'Subjects are stored in plaintext (searchable); bodies are encrypted in messages.';

CREATE INDEX idx_message_threads_patient ON message_threads(patient_id, last_message_at DESC);
CREATE INDEX idx_message_threads_org     ON message_threads(organisation_id, last_message_at DESC);

-- Trigger: auto-update updated_at on row modification
CREATE OR REPLACE FUNCTION update_message_thread_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_message_threads_updated_at
  BEFORE UPDATE ON message_threads
  FOR EACH ROW EXECUTE FUNCTION update_message_thread_updated_at();


-- =============================================================================
-- SECTION 3 — MESSAGES (append-only, bodies encrypted)
-- =============================================================================

CREATE TABLE messages (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id           UUID        NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
    sender_type         TEXT        NOT NULL
                            CHECK (sender_type IN ('patient', 'clinician', 'system')),
    sender_id           UUID,       -- NULL = system message
    message_type        TEXT        NOT NULL DEFAULT 'text'
                            CHECK (message_type IN (
                                'text',
                                'checkin_prompt',
                                'checkin_response',
                                'system'
                            )),
    -- Envelope ciphertext: v1:<key_version>:<iv_b64>:<tag_b64>:<ct_b64>.
    -- There is deliberately NO plaintext body column — see migration header.
    body_encrypted      TEXT        NOT NULL,
    structured_data     JSONB,      -- checkin_prompt / checkin_response payloads
    -- Client-generated idempotency key: offline replays must not duplicate.
    client_message_id   UUID,
    -- Append-only edit versioning: an "edit" inserts a new row pointing here.
    supersedes_message_id UUID      REFERENCES messages(id),
    -- Routing signal from the crisis-language screen (never blocks delivery).
    crisis_language_detected BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE messages IS
    'Secure messages. body_encrypted holds an AES-256-GCM envelope (AAD = organisation_id) '
    'keyed by the org DEK in data_encryption_keys — never plaintext. Rows are APPEND-ONLY: '
    'UPDATE of body_encrypted and DELETE are forbidden by trigger; edits insert a superseding '
    'row via supersedes_message_id. Record-erasure workflows must disable the trigger '
    'deliberately and leave an audit trail.';

-- Offline idempotency: one message per (thread, sender, client key).
CREATE UNIQUE INDEX idx_messages_client_idempotency
    ON messages(thread_id, sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;

CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);

-- Append-only enforcement: bodies are immutable, rows are undeletable.
CREATE OR REPLACE FUNCTION enforce_messages_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'messages are append-only: DELETE is forbidden — insert a superseding row instead';
  END IF;
  IF NEW.body_encrypted IS DISTINCT FROM OLD.body_encrypted THEN
    RAISE EXCEPTION 'messages are append-only: body_encrypted is immutable — insert a superseding row instead';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_messages_append_only
  BEFORE UPDATE OR DELETE ON messages
  FOR EACH ROW EXECUTE FUNCTION enforce_messages_append_only();


-- =============================================================================
-- SECTION 4 — READ RECEIPTS
-- =============================================================================

CREATE TABLE message_read_receipts (
    thread_id           UUID        NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
    reader_type         TEXT        NOT NULL
                            CHECK (reader_type IN ('patient', 'clinician', 'system')),
    reader_id           UUID        NOT NULL,
    last_read_message_id UUID       NOT NULL REFERENCES messages(id),
    read_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (thread_id, reader_type, reader_id)
);

COMMENT ON TABLE message_read_receipts IS
    'High-water-mark read receipts: one row per (thread, reader) recording the newest '
    'message that reader has seen. unread_count = messages after that point not sent '
    'by the reader.';


-- =============================================================================
-- SECTION 5 — PATIENT PUSH TOKENS (Phase 2.3)
-- Additive: patient_notification_preferences.push_token remains untouched.
-- This table supports multiple devices/platforms per patient.
-- =============================================================================

CREATE TABLE patient_push_tokens (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id          UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    platform            TEXT        NOT NULL CHECK (platform IN ('apns', 'fcm', 'expo')),
    token               TEXT        NOT NULL,
    device_id           TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at        TIMESTAMPTZ,
    UNIQUE (patient_id, platform, token)
);

COMMENT ON TABLE patient_push_tokens IS
    'Per-device push tokens for message notifications (Phase 2.3). Additive alongside '
    'patient_notification_preferences.push_token (single-token legacy field). Push payloads '
    'must never contain message content — see pushPayloadPolicy.ts.';

CREATE INDEX idx_patient_push_tokens_patient ON patient_push_tokens(patient_id);


-- =============================================================================
-- SECTION 6 — ROW-LEVEL SECURITY
-- Defence-in-depth following 001's conventions (app.current_user_id /
-- app.current_user_role). The API pool typically connects as the table owner
-- (bypasses RLS); these policies protect any non-owner connection.
-- =============================================================================

ALTER TABLE data_encryption_keys  ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_threads       ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages              ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_read_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_push_tokens   ENABLE ROW LEVEL SECURITY;

-- data_encryption_keys: org-scoped SELECT + INSERT for EVERY authenticated app
-- role — patients included. encryptField()/decryptField() run server-side
-- DURING PATIENT requests (POST /messages, /sync push encrypt; /sync pull and
-- GET /messages decrypt the patient's own message bodies), and encryptField
-- lazily INSERTs an org's first DEK row. A clinician/admin-only policy would
-- silently break patient messaging the day the API pool connects as a
-- non-owner role. Wrapped keys are still useless without the master key:
-- unwrapping happens exclusively inside the API process and raw DEKs are
-- never returned to any client. UPDATE (rotation: stamping rotated_at) stays
-- admin-only.
CREATE POLICY deks_org_select ON data_encryption_keys
    FOR SELECT TO PUBLIC
    USING (
        (
            current_setting('app.current_user_role', TRUE) = 'patient'
            AND EXISTS (
                SELECT 1 FROM patients p
                WHERE p.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND p.organisation_id = data_encryption_keys.organisation_id
            )
        )
        OR (
            current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
            AND EXISTS (
                SELECT 1 FROM clinicians c
                WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND c.organisation_id = data_encryption_keys.organisation_id
            )
        )
    );

CREATE POLICY deks_org_insert ON data_encryption_keys
    FOR INSERT TO PUBLIC
    WITH CHECK (
        (
            current_setting('app.current_user_role', TRUE) = 'patient'
            AND EXISTS (
                SELECT 1 FROM patients p
                WHERE p.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND p.organisation_id = data_encryption_keys.organisation_id
            )
        )
        OR (
            current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
            AND EXISTS (
                SELECT 1 FROM clinicians c
                WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND c.organisation_id = data_encryption_keys.organisation_id
            )
        )
    );

-- Rotation (UPDATE stamps rotated_at on the old row) is an admin operation.
CREATE POLICY deks_admin_rotate ON data_encryption_keys
    FOR UPDATE TO PUBLIC
    USING (
        current_setting('app.current_user_role', TRUE) = 'admin'
        OR EXISTS (
            SELECT 1 FROM clinicians c
            WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
              AND c.organisation_id = data_encryption_keys.organisation_id
              AND c.role = 'admin'
        )
    );

-- Threads: patient owns their rows.
CREATE POLICY patient_owns_threads ON message_threads
    FOR ALL TO PUBLIC
    USING (patient_id = current_setting('app.current_user_id', TRUE)::UUID);

-- Threads: care-team clinicians (OQ-009) and org admins.
CREATE POLICY care_team_reads_threads ON message_threads
    FOR ALL TO PUBLIC
    USING (
        current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
        AND (
            EXISTS (
                SELECT 1 FROM care_team_members ctm
                WHERE ctm.patient_id = message_threads.patient_id
                  AND ctm.clinician_id = current_setting('app.current_user_id', TRUE)::UUID
                  AND ctm.unassigned_at IS NULL
            )
            OR EXISTS (
                SELECT 1 FROM clinicians c
                WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND c.organisation_id = message_threads.organisation_id
                  AND c.role = 'admin'
            )
        )
    );

-- Messages / receipts: visible iff the parent thread is visible (the thread
-- policies above are applied to the subquery automatically).
CREATE POLICY thread_scoped_messages ON messages
    FOR ALL TO PUBLIC
    USING (
        EXISTS (
            SELECT 1 FROM message_threads t
            WHERE t.id = messages.thread_id
        )
    );

CREATE POLICY thread_scoped_receipts ON message_read_receipts
    FOR ALL TO PUBLIC
    USING (
        EXISTS (
            SELECT 1 FROM message_threads t
            WHERE t.id = message_read_receipts.thread_id
        )
    );

-- Push tokens: patient owns their rows; care team / org admins may read.
CREATE POLICY patient_owns_push_tokens ON patient_push_tokens
    FOR ALL TO PUBLIC
    USING (patient_id = current_setting('app.current_user_id', TRUE)::UUID);

CREATE POLICY care_team_reads_push_tokens ON patient_push_tokens
    FOR SELECT TO PUBLIC
    USING (
        current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
        AND EXISTS (
            SELECT 1 FROM care_team_members ctm
            WHERE ctm.patient_id = patient_push_tokens.patient_id
              AND ctm.clinician_id = current_setting('app.current_user_id', TRUE)::UUID
              AND ctm.unassigned_at IS NULL
        )
    );
