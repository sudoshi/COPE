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
