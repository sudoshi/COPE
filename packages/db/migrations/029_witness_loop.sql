-- A review is an explicit gesture on one shared revision. A request is current
-- until the matching assessment is submitted. A published focus belongs to the
-- patient regardless of whether they have chosen to share an agenda.
--
-- The API pool owns these tables and bypasses RLS. Reuse the same membership
-- predicate in the routes and policies. A clinician JWT or an admin role alone
-- is never evidence that the actor belongs to this patient's team.
CREATE OR REPLACE FUNCTION witness_care_team_member(
    target_patient UUID, target_org UUID, actor UUID
) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY INVOKER AS $$
    SELECT EXISTS (
        SELECT 1
        FROM care_team_members ctm
        JOIN patients p ON p.id = ctm.patient_id
        JOIN clinicians c ON c.id = ctm.clinician_id
        WHERE p.id = target_patient AND p.organisation_id = target_org AND p.is_active
          AND c.id = actor AND c.organisation_id = target_org AND c.is_active
          AND ctm.assigned_at <= NOW() AND ctm.unassigned_at IS NULL
    )
$$;

-- Keep this separate from the patient-editable row. A patient cannot create a
-- receipt and clinicians need no write access to private agenda contents.
CREATE TABLE IF NOT EXISTS pre_visit_agenda_reviews (
    agenda_id       UUID PRIMARY KEY REFERENCES pre_visit_agendas(id) ON DELETE CASCADE,
    revision        INTEGER NOT NULL CHECK (revision >= 1),
    acknowledged_by UUID NOT NULL REFERENCES clinicians(id) ON DELETE RESTRICT,
    acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION reset_pre_visit_agenda_review()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM pre_visit_agenda_reviews WHERE agenda_id = OLD.id;
    -- Direct edits must also invalidate a review in flight. The API already
    -- advances the revision, so this only fills in a missing increment.
    NEW.revision := GREATEST(OLD.revision + 1, NEW.revision);
    RETURN NEW;
END;
$$;

-- Also invalidate on edits made outside the API, including an unshare and a
-- subsequent re-share with unchanged contents. No historical receipt resurfaces.
DROP TRIGGER IF EXISTS reset_pre_visit_agenda_review ON pre_visit_agendas;
CREATE TRIGGER reset_pre_visit_agenda_review
    BEFORE UPDATE ON pre_visit_agendas
    FOR EACH ROW EXECUTE FUNCTION reset_pre_visit_agenda_review();

-- Each replacement gets a fresh UUID. A simultaneous submission can consume
-- only the request UUID visible when that submission started.
CREATE TABLE IF NOT EXISTS assessment_requests (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id          UUID NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    patient_id               UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    scale                    TEXT NOT NULL CHECK (scale IN (
                                 'PHQ-9', 'GAD-7', 'ASRM', 'ISI', 'C-SSRS', 'WHODAS', 'QIDS-SR'
                             )),
    requested_at             TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    requested_by             UUID NOT NULL REFERENCES clinicians(id) ON DELETE RESTRICT,
    clinician_note_encrypted TEXT CHECK (octet_length(clinician_note_encrypted) BETWEEN 1 AND 2048),
    UNIQUE (patient_id, scale)
);

CREATE TABLE IF NOT EXISTS pre_visit_takeaways (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id    UUID NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    patient_id         UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    clinician_id       UUID NOT NULL REFERENCES clinicians(id) ON DELETE RESTRICT,
    client_mutation_id UUID NOT NULL,
    text_encrypted     TEXT NOT NULL CHECK (octet_length(text_encrypted) BETWEEN 1 AND 2048),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (clinician_id, client_mutation_id)
);

CREATE INDEX IF NOT EXISTS idx_pre_visit_takeaways_current
    ON pre_visit_takeaways (patient_id, organisation_id, created_at DESC, id DESC);

-- Only the API owner writes encrypted content and fulfils assessment requests.
-- Other roles get read access limited to the patient or their current team.
ALTER TABLE pre_visit_agenda_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pre_visit_takeaways ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS read_agenda_review ON pre_visit_agenda_reviews;
CREATE POLICY read_agenda_review ON pre_visit_agenda_reviews FOR SELECT USING (
    EXISTS (
        SELECT 1 FROM pre_visit_agendas a
        WHERE a.id = pre_visit_agenda_reviews.agenda_id
          AND a.revision = pre_visit_agenda_reviews.revision
          AND a.shared_with_care_team
          AND (
              (current_setting('app.current_user_role', TRUE) = 'patient'
               AND a.patient_id = current_setting('app.current_user_id', TRUE)::UUID)
              OR (current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
                  AND witness_care_team_member(a.patient_id, a.organisation_id,
                                              current_setting('app.current_user_id', TRUE)::UUID))
          )
    )
);

-- Permit the reset trigger on patient-owned edits under a non-owner DB role.
DROP POLICY IF EXISTS reset_own_agenda_review ON pre_visit_agenda_reviews;
CREATE POLICY reset_own_agenda_review ON pre_visit_agenda_reviews FOR DELETE USING (
    current_setting('app.current_user_role', TRUE) = 'patient'
    AND EXISTS (
        SELECT 1 FROM pre_visit_agendas a
        WHERE a.id = pre_visit_agenda_reviews.agenda_id
          AND a.patient_id = current_setting('app.current_user_id', TRUE)::UUID
    )
);

DROP POLICY IF EXISTS read_assessment_request ON assessment_requests;
CREATE POLICY read_assessment_request ON assessment_requests FOR SELECT USING (
    (current_setting('app.current_user_role', TRUE) = 'patient'
     AND patient_id = current_setting('app.current_user_id', TRUE)::UUID)
    OR (current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
        AND witness_care_team_member(patient_id, organisation_id,
                                     current_setting('app.current_user_id', TRUE)::UUID))
);

DROP POLICY IF EXISTS read_pre_visit_takeaway ON pre_visit_takeaways;
CREATE POLICY read_pre_visit_takeaway ON pre_visit_takeaways FOR SELECT USING (
    (current_setting('app.current_user_role', TRUE) = 'patient'
     AND patient_id = current_setting('app.current_user_id', TRUE)::UUID)
    OR (current_setting('app.current_user_role', TRUE) IN ('clinician', 'admin')
        AND witness_care_team_member(patient_id, organisation_id,
                                     current_setting('app.current_user_id', TRUE)::UUID))
);
