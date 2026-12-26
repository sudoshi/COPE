-- =============================================================================
-- COPE — Migration 025: Human-Centered Tracking Profile, Trust & Three-Gear Check-In
-- Supports ACUM-COPE-DEV-002 (Waves 0–1):
--   1. Patient tracking_profile columns on patients (care-plan bipolar flag is
--      server/clinician controlled; patient preferences carry optimistic revision)
--   2. patient_data_requests table for patient data export & App Store 5.1.1
--      account deletion status / purge tracking
--   3. Three-gear daily_entries columns (check_in_mode, energy_score,
--      feeling_codes, body_region_codes, body_all_over, revision,
--      last_client_mutation_id, last_submit_mutation_id)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Patient tracking_profile (adaptive condition branching & gentle rhythm)
-- ---------------------------------------------------------------------------
ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS bipolar_pole_care_plan    BOOLEAN     NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS bipolar_pole_opt_in       BOOLEAN     NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS check_in_mode_default     TEXT        NOT NULL DEFAULT 'quick'
        CHECK (check_in_mode_default IN ('quick', 'full')),
    ADD COLUMN IF NOT EXISTS am_pm_split_enabled       BOOLEAN     NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS reminders_paused_until    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS tracking_profile_revision INTEGER     NOT NULL DEFAULT 1
        CHECK (tracking_profile_revision >= 1);

COMMENT ON COLUMN patients.bipolar_pole_care_plan    IS 'Clinician/care-plan managed flag enabling dual-axis bipolar tracking. Never writable by patient PATCH /patients/me.';
COMMENT ON COLUMN patients.bipolar_pole_opt_in       IS 'Patient opt-in preference for dual-axis bipolar/energy regulation tracking.';
COMMENT ON COLUMN patients.check_in_mode_default     IS 'Default check-in gear for the patient (quick or full). Heavy Day is always accessible without changing default.';
COMMENT ON COLUMN patients.am_pm_split_enabled       IS 'Whether the patient opted into split AM (sleep) / PM (mood) check-in prompts.';
COMMENT ON COLUMN patients.reminders_paused_until    IS 'Optional pause / taking-a-breather timestamp; NULL means reminders are not paused.';
COMMENT ON COLUMN patients.tracking_profile_revision IS 'Monotonic optimistic concurrency revision for tracking_profile updates (409 on conflict).';

-- ---------------------------------------------------------------------------
-- 2. Patient data export & deletion requests (App Store 5.1.1 + transparency)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patient_data_requests (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id UUID        NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    patient_id      UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    request_type    TEXT        NOT NULL CHECK (request_type IN ('export', 'delete')),
    status          TEXT        NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'completed', 'cancelled', 'failed')),
    reason          TEXT,
    requested_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at    TIMESTAMPTZ,
    cancelled_at    TIMESTAMPTZ,
    purged_at       TIMESTAMPTZ,
    metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb
);

COMMENT ON TABLE patient_data_requests IS
    'Tracks patient-initiated portable data exports and App Store 5.1.1 account deletion/purge requests. Append-only HIPAA audit_log records are retained per regulation.';

CREATE INDEX IF NOT EXISTS idx_patient_data_requests_patient
    ON patient_data_requests(patient_id, request_type, requested_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_patient_data_requests_active_delete
    ON patient_data_requests(patient_id)
    WHERE request_type = 'delete' AND status IN ('pending', 'processing');

-- ---------------------------------------------------------------------------
-- 3. Three-Gear Check-In & Idempotent Revisioning on daily_entries
-- ---------------------------------------------------------------------------
ALTER TABLE daily_entries
    ADD COLUMN IF NOT EXISTS check_in_mode           TEXT    NOT NULL DEFAULT 'quick'
        CHECK (check_in_mode IN ('heavy_day', 'quick', 'full')),
    ADD COLUMN IF NOT EXISTS energy_score            SMALLINT CHECK (energy_score BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS feeling_codes           TEXT[]  NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN IF NOT EXISTS body_region_codes       TEXT[]  NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN IF NOT EXISTS body_all_over           BOOLEAN,
    ADD COLUMN IF NOT EXISTS revision                INTEGER NOT NULL DEFAULT 1
        CHECK (revision >= 1),
    ADD COLUMN IF NOT EXISTS last_client_mutation_id UUID,
    ADD COLUMN IF NOT EXISTS last_submit_mutation_id UUID;

COMMENT ON COLUMN daily_entries.check_in_mode           IS 'Check-in gear used: heavy_day (no scores required), quick, or full.';
COMMENT ON COLUMN daily_entries.energy_score            IS 'Daily energy level (1-10). NULL = not assessed.';
COMMENT ON COLUMN daily_entries.feeling_codes           IS 'Stable snake_case feeling identifiers selected by the patient.';
COMMENT ON COLUMN daily_entries.body_region_codes       IS 'Stable snake_case somatic body region identifiers (head, chest, stomach, arms, legs).';
COMMENT ON COLUMN daily_entries.body_all_over           IS 'Whether patient indicated somatic tension/feelings all over.';
COMMENT ON COLUMN daily_entries.revision                IS 'Monotonic optimistic concurrency revision for daily entry updates (409 on base_revision mismatch).';
COMMENT ON COLUMN daily_entries.last_client_mutation_id IS 'Most recent client UUID mutation id for idempotent save replay after lost ACK.';
COMMENT ON COLUMN daily_entries.last_submit_mutation_id IS 'Most recent client UUID mutation id for idempotent submit replay after lost ACK.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_entries_patient_save_mutation
    ON daily_entries(patient_id, last_client_mutation_id)
    WHERE last_client_mutation_id IS NOT NULL;
