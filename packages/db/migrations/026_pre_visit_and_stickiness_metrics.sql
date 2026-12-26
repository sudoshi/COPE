-- =============================================================================
-- COPE — Migration 026: Pre-Visit Story & Zero-PHI Healthy Stickiness Metrics
-- Supports ACUM-COPE-DEV-002 (Wave 0.5 / Wave 3.1 / Wave 6.3):
--   1. pre_visit_agendas — patient-owned editable agenda with explicit
--      shared_with_care_team sovereignty and optimistic revisioning
--   2. stickiness_telemetry_events — structurally zero-PHI first-party
--      aggregate metrics (no patient_id, no free text, no scores, no IP)
-- =============================================================================

CREATE TABLE IF NOT EXISTS pre_visit_agendas (
    id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id       UUID        NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    patient_id            UUID        NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
    window_days           SMALLINT    NOT NULL DEFAULT 14 CHECK (window_days BETWEEN 7 AND 90),
    agenda_items          JSONB       NOT NULL DEFAULT '[]'::jsonb,
    shared_with_care_team BOOLEAN     NOT NULL DEFAULT FALSE,
    shared_at             TIMESTAMPTZ,
    revision              INTEGER     NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE pre_visit_agendas IS
    'Patient-owned Pre-Visit Story agenda. Clinicians may only read when shared_with_care_team = TRUE.';

CREATE INDEX IF NOT EXISTS idx_pre_visit_agendas_org_shared
    ON pre_visit_agendas(organisation_id, shared_with_care_team)
    WHERE shared_with_care_team = TRUE;

CREATE TABLE IF NOT EXISTS stickiness_telemetry_events (
    id              BIGSERIAL   PRIMARY KEY,
    organisation_id UUID        NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    event_type      TEXT        NOT NULL CHECK (event_type IN (
                        'check_in_completed',
                        'heavy_day_completed',
                        'bad_day_returned',
                        'pre_visit_shared',
                        'micro_sanctuary_used',
                        'reminder_muted',
                        'reminder_auto_tapered'
                    )),
    check_in_mode   TEXT        CHECK (check_in_mode IN ('heavy_day', 'quick', 'full')),
    duration_ms     INTEGER     CHECK (duration_ms >= 0 AND duration_ms <= 600000),
    occurred_date   DATE        NOT NULL DEFAULT CURRENT_DATE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE stickiness_telemetry_events IS
    'First-party zero-PHI healthy stickiness telemetry. Structurally omits patient_id, scores, notes, IP, and device identifiers.';

CREATE INDEX IF NOT EXISTS idx_stickiness_telemetry_org_date
    ON stickiness_telemetry_events(organisation_id, occurred_date DESC, event_type);

-- -----------------------------------------------------------------------------
-- Row-level security: defence in depth following 001 / 022. The API pool
-- connects as the table owner (bypasses RLS); routes enforce the same rules.
-- -----------------------------------------------------------------------------

ALTER TABLE pre_visit_agendas           ENABLE ROW LEVEL SECURITY;
ALTER TABLE stickiness_telemetry_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS patient_owns_pre_visit_agenda ON pre_visit_agendas;
CREATE POLICY patient_owns_pre_visit_agenda ON pre_visit_agendas
    FOR ALL TO PUBLIC
    USING (patient_id = current_setting('app.current_user_id', TRUE)::UUID);

DROP POLICY IF EXISTS care_team_reads_shared_agenda ON pre_visit_agendas;
CREATE POLICY care_team_reads_shared_agenda ON pre_visit_agendas
    FOR SELECT TO PUBLIC
    USING (
        shared_with_care_team = TRUE
        AND current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
        AND (
            EXISTS (
                SELECT 1 FROM care_team_members ctm
                WHERE ctm.patient_id = pre_visit_agendas.patient_id
                  AND ctm.clinician_id = current_setting('app.current_user_id', TRUE)::UUID
                  AND ctm.unassigned_at IS NULL
            )
            OR EXISTS (
                SELECT 1 FROM clinicians c
                WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
                  AND c.organisation_id = pre_visit_agendas.organisation_id
                  AND c.role = 'admin'
            )
        )
    );

DROP POLICY IF EXISTS patient_records_stickiness_event ON stickiness_telemetry_events;
CREATE POLICY patient_records_stickiness_event ON stickiness_telemetry_events
    FOR INSERT TO PUBLIC
    WITH CHECK (
        EXISTS (
            SELECT 1 FROM patients p
            WHERE p.id = current_setting('app.current_user_id', TRUE)::UUID
              AND p.organisation_id = stickiness_telemetry_events.organisation_id
        )
    );

DROP POLICY IF EXISTS org_clinicians_read_stickiness ON stickiness_telemetry_events;
CREATE POLICY org_clinicians_read_stickiness ON stickiness_telemetry_events
    FOR SELECT TO PUBLIC
    USING (
        EXISTS (
            SELECT 1 FROM clinicians c
            WHERE c.id = current_setting('app.current_user_id', TRUE)::UUID
              AND c.organisation_id = stickiness_telemetry_events.organisation_id
        )
    );
