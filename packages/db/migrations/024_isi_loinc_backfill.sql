-- =============================================================================
-- COPE — Migration 024: Backfill invalid ISI LOINC code to NULL
-- The ISI (Insomnia Severity Index) was stamped with loinc_code '89794-0',
-- which was verified INVALID on 2026-07-03: loinc.org states verbatim "The
-- specified code 89794-0 does not exist", and no alternative ISI LOINC code
-- was found by any search method (the ISI is a copyrighted instrument with no
-- evidence it has ever been issued LOINC codes) — see
-- docs/compliance/VERIFICATION-LOG.md.
--
-- The shared constants (SCALE_LOINC_MAP.ISI) and the seeder were already
-- corrected to NULL, but existing validated_assessments rows still carry the
-- bogus code, and GET /assessments/:id/fhir emits the STORED value into FHIR
-- Observation resources. This backfill clears it; NULL is the documented
-- "no LOINC code exists for this instrument" state.
-- =============================================================================

UPDATE validated_assessments SET loinc_code = NULL WHERE loinc_code = '89794-0';
