-- =============================================================================
-- Migration 028: repair double-encoded JSONB
--
-- JSON.stringify(x) bound straight to a jsonb parameter was encoded a second
-- time by postgres.js, storing '"{\"q9\":1}"' (a JSON string) instead of
-- {"q9":1}. Operators such as ->> return NULL on those rows. The application now
-- binds ::TEXT::JSONB; this unwraps the rows written before that.
--
-- Only strings that hold a JSON object or array are changed, and only their
-- encoding: the content is identical. Safe to run again.
--
-- Not touched:
--   audit_log       append-only and hash-chained; must never be rewritten
--   messages        append-only trigger; the API reads both forms
--   oidc_handshakes single-use rows that expire within minutes
-- =============================================================================

BEGIN;

DO $$
DECLARE
  target  RECORD;
  changed BIGINT;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('validated_assessments',    'item_responses'),
      ('clinical_alerts',          'rule_context'),
      ('patient_ai_insights',      'key_findings'),
      ('patient_ai_insights',      'structured_findings'),
      ('patients',                 'risk_score_factors'),
      ('patient_risk_history',     'factors'),
      ('crisis_safety_plans',      'social_distractions'),
      ('crisis_safety_plans',      'support_contacts'),
      ('crisis_safety_plans',      'version_history'),
      ('cohort_definitions',       'filters'),
      ('cohort_snapshots',         'risk_distribution'),
      ('research_exports',         'filters'),
      ('omop_export_runs',         'record_counts'),
      ('omop_export_runs',         'file_urls'),
      ('clinical_reports',         'parameters'),
      ('user_external_identities', 'claims')
    ) AS t(tbl, col)
  LOOP
    -- CASE guarantees the cast only runs on text that is valid JSON.
    EXECUTE format($q$
      UPDATE %1$I SET %2$I = (%2$I #>> '{}')::jsonb
      WHERE CASE
        WHEN jsonb_typeof(%2$I) <> 'string' THEN FALSE
        WHEN NOT pg_input_is_valid(%2$I #>> '{}', 'jsonb') THEN FALSE
        ELSE jsonb_typeof((%2$I #>> '{}')::jsonb) IN ('object', 'array')
      END
    $q$, target.tbl, target.col);
    GET DIAGNOSTICS changed = ROW_COUNT;
    RAISE NOTICE '028: %.% repaired % row(s)', target.tbl, target.col, changed;
  END LOOP;
END $$;

COMMIT;
