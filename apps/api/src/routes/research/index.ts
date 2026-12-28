// =============================================================================
// COPE API — Research Export Routes
//
// IRB-approved de-identified data exports for clinical research.
// All data is de-identified via HIPAA Safe Harbour method before export.
//
// Endpoints (all require admin role):
//   POST  /research/exports              — request new export
//   GET   /research/exports/:id          — check export status / get download URL
//   GET   /research/cohorts              — list saved cohort definitions
//   POST  /research/cohorts              — create cohort definition
//   GET   /research/cohorts/:id/count    — count matching patients (preview)
//   GET   /research/omop-concepts        — search OMOP/SNOMED/ICD-10 concept codes
//
// De-identification method: HIPAA Safe Harbour (45 CFR §164.514(b))
// 18 PHI identifiers stripped:
//   Name, Geographic data < state, Dates < year, Phone, Fax, Email,
//   SSN, MRN, Plan benef., Account, Certificate/license, URL, IP, Device IDs,
//   Biometrics, Photo, Any other unique identifier.
// Dates: entry months are emitted from per-person SHIFTED dates (±182-day
// deterministic offset shared with the OMOP exporter — intervals preserved,
// calendar positions not real). Free-text fields (e.g. primary_concern) are
// excluded entirely: patient/clinician-authored text is a category-18 risk.
//
// Research exports are stored under STORAGE_DIR/research-exports/ on the local
// filesystem.  Download URLs are HMAC-signed with 48-hour expiry.
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import {
  UuidSchema, PaginationSchema, CreateResearchExportSchema, CreateCohortSchema,
  CohortQuerySchema, CohortCountSchema, CreateCohortSchemaV2, UpdateCohortSchemaV2,
  TriggerOmopExportSchema,
  type CohortFilterGroup,
} from '@cope/shared';
import { omopExportQueue, type OmopExportJobData } from '../../workers/omop-export-worker.js';
import { queryCohort, countCohort, captureCohortSnapshot } from '../../services/cohortQueryEngine.js';
import { pseudonymise, dateShiftDays } from '../../services/omopExporter.js';
import { connection } from '../../workers/rules-engine.js';
import { createQueue } from '../../workers/queue-factory.js';

// ---------------------------------------------------------------------------
// Research export queue (separate from report queue for isolation)
// ---------------------------------------------------------------------------

const RESEARCH_QUEUE_NAME = 'cope-research-exports';
export const researchQueue = createQueue<ResearchExportJobData>(RESEARCH_QUEUE_NAME, { connection });

export interface ResearchExportJobData {
  exportId: string;
  requestedBy: string;
  orgId: string;
  filters: Record<string, unknown>;
  format: string;
  includeFields: string[];
}

// ---------------------------------------------------------------------------
// Safe Harbour de-identification field list
// ---------------------------------------------------------------------------

// Kept as reference documentation for the de-identification contract even
// though the exporter currently selects allowed columns explicitly.
const _SAFE_HARBOUR_REMOVE = [
  'first_name', 'last_name', 'preferred_name', 'email', 'phone',
  'mrn', 'address_line1', 'address_line2', 'city', 'postal_code',
  'emergency_contact_name', 'emergency_contact_phone',
  'date_of_birth',   // strip exact DOB — use age_band instead
  'ip_address',
  'push_token',
] as const;

// Fields always included in de-identified NDJSON
const DEFAULT_INCLUDE_FIELDS = [
  'pseudonym_id',        // stable hash of patient_id — not reversible
  'age_band',            // '18-24', '25-34', etc. (not exact DOB)
  'gender',
  'state',               // US state only (no city/zip)
  'entry_date_month',    // YYYY-MM of the per-person SHIFTED date (not real calendar)
  'mood', 'coping', 'sleep_hours', 'sleep_quality', 'exercise_minutes',
  'anxiety_score', 'mania_score', 'anhedonia_score', 'suicidal_ideation',
  'risk_level',
  // primary_concern intentionally excluded (2026-07-04): free text is a
  // category-18 identifier risk — same policy as OMOP journal notes.
];

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

export default async function researchRoutes(fastify: FastifyInstance): Promise<void> {
  // Research routes require admin role
  const adminOnly     = { preHandler: [fastify.requireRole(['admin'])] };
  // ── POST /research/exports ───────────────────────────────────────────────
  fastify.post('/', adminOnly, async (request, reply) => {
    const body = CreateResearchExportSchema.parse(request.body);

    const includeFields = body.include_fields ?? DEFAULT_INCLUDE_FIELDS;

    // Count estimate before creating job
    const [countRow] = await sql<{ count: string }[]>`
      SELECT COUNT(DISTINCT p.id)::TEXT AS count
      FROM patients p
      WHERE p.organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID
        AND (${body.filters.active_only !== false} = FALSE OR p.status = 'active')
        ${body.filters.risk_levels
          ? sql`AND p.risk_level = ANY(${body.filters.risk_levels as string[]})`
          : sql``}
    `;

    const [row] = await sql<{ id: string }[]>`
      INSERT INTO research_exports (
        requested_by, organisation_id, cohort_id,
        filters, format, include_fields, status
      ) VALUES (
        ${(request.user as { sub: string; org_id: string }).sub}::UUID,
        ${(request.user as { sub: string; org_id: string }).org_id}::UUID,
        ${body.cohort_id ?? null},
        ${JSON.stringify(body.filters)}::TEXT::JSONB,
        ${body.format},
        ${includeFields}::TEXT[],
        'pending'
      )
      RETURNING id
    `;

    if (!row) {
      return reply.status(500).send({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to create export record' } });
    }

    const jobData: ResearchExportJobData = {
      exportId:      row.id,
      requestedBy:   (request.user as { sub: string; org_id: string }).sub,
      orgId:         (request.user as { sub: string; org_id: string }).org_id,
      filters:       body.filters as Record<string, unknown>,
      format:        body.format,
      includeFields,
    };

    await researchQueue.add('export', jobData, {
      jobId:    `research-${row.id}`, // no colon: BullMQ refuses a two-part custom id
      attempts: 2,
      backoff: { type: 'fixed', delay: 10000 },
    });

    return reply.status(202).send({
      success: true,
      data: {
        id:             row.id,
        status:         'pending',
        estimated_rows: Number(countRow?.count ?? 0),
        message:        'Export queued. Poll GET /research/exports/:id for status.',
        deidentification_method: 'safe_harbour_18',
        warning:        'This export contains de-identified patient data. Handle per your IRB protocol.',
      },
    });
  });

  // ── GET /research/exports/:id ────────────────────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/:id',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);

      const [row] = await sql`
        SELECT re.id, re.status, re.format, re.record_count,
               re.file_url, re.file_size_bytes, re.expires_at,
               re.error_message, re.deidentification_method, re.deidentified_at,
               re.created_at, re.completed_at,
               c.first_name || ' ' || c.last_name AS requested_by_name
        FROM research_exports re
        JOIN clinicians c ON c.id = re.requested_by
        WHERE re.id = ${id}::UUID
          AND re.organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID
        LIMIT 1
      `;

      if (!row) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Export not found' } });
      }

      return reply.send({ success: true, data: row });
    },
  );

  // ── GET /research/cohorts ─────────────────────────────────────────────────
  fastify.get('/', adminOnly, async (request, reply) => {
    const { page, limit } = PaginationSchema.parse(request.query);
    const offset = (page - 1) * limit;

    const [rows, countRow] = await Promise.all([
      sql`
        SELECT cd.id, cd.name, cd.description, cd.filters,
               cd.filter_version, cd.is_pinned, cd.color,
               cd.last_count, cd.last_run_at, cd.created_at,
               c.first_name || ' ' || c.last_name AS created_by_name
        FROM cohort_definitions cd
        JOIN clinicians c ON c.id = cd.created_by
        WHERE cd.organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID
        ORDER BY cd.created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ count: string }[]>`
        SELECT COUNT(*)::TEXT AS count
        FROM cohort_definitions
        WHERE organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID
      `,
    ]);

    return reply.send({
      success: true,
      data: {
        items: rows,
        total: Number(countRow[0]?.count ?? 0),
        page,
        limit,
        has_next: offset + rows.length < Number(countRow[0]?.count ?? 0),
      },
    });
  });

  // ── POST /research/cohorts ────────────────────────────────────────────────
  fastify.post('/cohorts', adminOnly, async (request, reply) => {
    const body = CreateCohortSchema.parse(request.body);

    const [row] = await sql<{ id: string }[]>`
      INSERT INTO cohort_definitions (name, description, created_by, organisation_id, filters)
      VALUES (
        ${body.name},
        ${body.description ?? null},
        ${(request.user as { sub: string; org_id: string }).sub}::UUID,
        ${(request.user as { sub: string; org_id: string }).org_id}::UUID,
        ${JSON.stringify(body.filters)}::TEXT::JSONB
      )
      RETURNING id
    `;

    return reply.status(201).send({ success: true, data: { id: row!.id } });
  });

  // ── GET /research/cohorts/:id/count ──────────────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/cohorts/:id/count',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);

      const [cohort] = await sql<{ filters: Record<string, unknown> }[]>`
        SELECT filters FROM cohort_definitions
        WHERE id = ${id}::UUID AND organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID LIMIT 1
      `;

      if (!cohort) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Cohort not found' } });
      }

      const f = cohort.filters as Record<string, unknown>;
      const activeOnly = f['active_only'] !== false;
      const riskLevels = (f['risk_levels'] as string[] | undefined) ?? null;

      const [row] = await sql<{ count: string }[]>`
        SELECT COUNT(DISTINCT p.id)::TEXT AS count
        FROM patients p
        WHERE p.organisation_id = ${(request.user as { sub: string; org_id: string }).org_id}::UUID
          AND p.is_active = TRUE
          ${activeOnly ? sql`AND p.status = 'active'` : sql``}
          ${riskLevels ? sql`AND p.risk_level = ANY(${riskLevels})` : sql``}
      `;

      // Update last_count on cohort
      await sql`
        UPDATE cohort_definitions
        SET last_count = ${Number(row?.count ?? 0)}, last_run_at = NOW()
        WHERE id = ${id}::UUID
      `;

      return reply.send({ success: true, data: { count: Number(row?.count ?? 0) } });
    },
  );

  // ── POST /research/cohorts/query ─────────────────────────────────────────
  // Execute v2 filter DSL → return matching patients + aggregates
  fastify.post('/cohorts/query', adminOnly, async (request, reply) => {
    const body = CohortQuerySchema.parse(request.body);
    const orgId = (request.user as { sub: string; org_id: string }).org_id;

    const result = await queryCohort({
      orgId,
      filters: body.filters,
      limit: body.limit,
      offset: body.offset,
      sortBy: body.sort_by,
      sortDir: body.sort_dir,
    });

    return reply.send({ success: true, data: result });
  });

  // ── POST /research/cohorts/count ───────────────────────────────────────────
  // Live count from v2 filter group (no pagination)
  fastify.post('/cohorts/count', adminOnly, async (request, reply) => {
    const body = CohortCountSchema.parse(request.body);
    const orgId = (request.user as { sub: string; org_id: string }).org_id;
    const count = await countCohort(orgId, body.filters);
    return reply.send({ success: true, data: { count } });
  });

  // ── POST /research/cohorts/v2 ──────────────────────────────────────────────
  // Create a v2 cohort definition (structured filter DSL)
  fastify.post('/cohorts/v2', adminOnly, async (request, reply) => {
    const body = CreateCohortSchemaV2.parse(request.body);
    const user = request.user as { sub: string; org_id: string };

    const [row] = await sql<{ id: string }[]>`
      INSERT INTO cohort_definitions (name, description, created_by, organisation_id, filters, filter_version, color)
      VALUES (
        ${body.name},
        ${body.description ?? null},
        ${user.sub}::UUID,
        ${user.org_id}::UUID,
        ${sql`${JSON.stringify(body.filters)}::TEXT::JSONB`},
        2,
        ${body.color}
      )
      RETURNING id
    `;

    return reply.status(201).send({ success: true, data: { id: row!.id } });
  });

  // ── PUT /research/cohorts/:id ──────────────────────────────────────────────
  // Update a cohort definition
  fastify.put<{ Params: { id: string } }>(
    '/cohorts/:id',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);
      const body = UpdateCohortSchemaV2.parse(request.body);
      const orgId = (request.user as { sub: string; org_id: string }).org_id;

      // Verify cohort exists and belongs to org
      const [existing] = await sql<{ id: string }[]>`
        SELECT id FROM cohort_definitions
        WHERE id = ${id}::UUID AND organisation_id = ${orgId}::UUID
        LIMIT 1
      `;
      if (!existing) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Cohort not found' } });
      }

      await sql`
        UPDATE cohort_definitions SET
          name = COALESCE(${body.name ?? null}, name),
          description = COALESCE(${body.description ?? null}, description),
          filters = COALESCE(${body.filters ? sql`${JSON.stringify(body.filters)}::TEXT::JSONB` : null}, filters),
          color = COALESCE(${body.color ?? null}, color),
          is_pinned = COALESCE(${body.is_pinned ?? null}, is_pinned),
          filter_version = CASE WHEN ${body.filters !== undefined} THEN 2 ELSE filter_version END,
          updated_at = NOW()
        WHERE id = ${id}::UUID
      `;

      return reply.send({ success: true, data: { id } });
    },
  );

  // ── DELETE /research/cohorts/:id ───────────────────────────────────────────
  fastify.delete<{ Params: { id: string } }>(
    '/cohorts/:id',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);
      const orgId = (request.user as { sub: string; org_id: string }).org_id;

      const [deleted] = await sql<{ id: string }[]>`
        DELETE FROM cohort_definitions
        WHERE id = ${id}::UUID AND organisation_id = ${orgId}::UUID
        RETURNING id
      `;

      if (!deleted) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Cohort not found' } });
      }

      return reply.send({ success: true, data: { id: deleted.id } });
    },
  );

  // ── GET /research/cohorts/:id/stats ────────────────────────────────────────
  // Current aggregates + historical snapshots
  fastify.get<{ Params: { id: string } }>(
    '/cohorts/:id/stats',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);
      const orgId = (request.user as { sub: string; org_id: string }).org_id;

      const [cohort] = await sql<{ filters: CohortFilterGroup; filter_version: number }[]>`
        SELECT filters, filter_version FROM cohort_definitions
        WHERE id = ${id}::UUID AND organisation_id = ${orgId}::UUID
        LIMIT 1
      `;

      if (!cohort) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Cohort not found' } });
      }

      // Only v2 cohorts support stats via query engine
      if (cohort.filter_version < 2) {
        return reply.status(400).send({
          success: false,
          error: { code: 'UNSUPPORTED', message: 'Stats only available for v2 cohorts. Re-save with the new filter builder.' },
        });
      }

      const currentResult = await queryCohort({ orgId, filters: cohort.filters, limit: 0, offset: 0 });

      const snapshots = await sql`
        SELECT computed_at, patient_count,
               avg_mood::FLOAT8 AS avg_mood, avg_phq9::FLOAT8 AS avg_phq9,
               avg_gad7::FLOAT8 AS avg_gad7, risk_distribution,
               med_adherence_pct::FLOAT8 AS med_adherence_pct,
               avg_tracking_streak::FLOAT8 AS avg_tracking_streak
        FROM cohort_snapshots
        WHERE cohort_id = ${id}::UUID
        ORDER BY computed_at DESC
        LIMIT 30
      `;

      // Compute deltas if snapshots exist
      let trends = null;
      if (snapshots.length >= 2) {
        const latest = snapshots[0]!;
        const earliest = snapshots[snapshots.length - 1]!;
        trends = {
          patient_count_change: (latest.patient_count as number) - (earliest.patient_count as number),
          avg_phq9_change: latest.avg_phq9 != null && earliest.avg_phq9 != null
            ? Number(latest.avg_phq9) - Number(earliest.avg_phq9) : null,
          avg_mood_change: latest.avg_mood != null && earliest.avg_mood != null
            ? Number(latest.avg_mood) - Number(earliest.avg_mood) : null,
        };
      }

      return reply.send({
        success: true,
        data: { current: currentResult.aggregates, snapshots, trends },
      });
    },
  );

  // ── POST /research/cohorts/:id/snapshot ────────────────────────────────────
  // Trigger a point-in-time snapshot capture
  fastify.post<{ Params: { id: string } }>(
    '/cohorts/:id/snapshot',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);
      const orgId = (request.user as { sub: string; org_id: string }).org_id;

      const [cohort] = await sql<{ filters: CohortFilterGroup; filter_version: number }[]>`
        SELECT filters, filter_version FROM cohort_definitions
        WHERE id = ${id}::UUID AND organisation_id = ${orgId}::UUID
        LIMIT 1
      `;

      if (!cohort) {
        return reply.status(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Cohort not found' } });
      }

      if (cohort.filter_version < 2) {
        return reply.status(400).send({
          success: false,
          error: { code: 'UNSUPPORTED', message: 'Snapshots only available for v2 cohorts.' },
        });
      }

      await captureCohortSnapshot(id, orgId, cohort.filters);

      return reply.send({ success: true, data: { message: 'Snapshot captured' } });
    },
  );

  // ── POST /research/mv/refresh ──────────────────────────────────────────────
  // Admin-only: manually refresh the materialized view
  fastify.post('/mv/refresh', adminOnly, async (_request, reply) => {
    await sql`REFRESH MATERIALIZED VIEW CONCURRENTLY mv_patient_cohort_stats`;
    return reply.send({ success: true, data: { message: 'Materialized view refreshed' } });
  });

  // ── GET /research/omop-concepts ───────────────────────────────────────────
  // Search OMOP/SNOMED/ICD-10 concept codes for building cohort filters.
  fastify.get<{ Querystring: { search?: string; vocabulary?: string; limit?: string } }>(
    '/omop-concepts',
    adminOnly,
    async (request, reply) => {
      const { search, vocabulary } = request.query;
      const limit = Math.min(50, Math.max(1, Number(request.query.limit ?? 20)));

      if (!search || search.trim().length < 2) {
        return reply.status(400).send({
          success: false,
          error: { code: 'BAD_REQUEST', message: 'search query must be at least 2 characters' },
        });
      }

      const searchTerm = `%${search.trim().toLowerCase()}%`;

      const rows = await sql`
        WITH concepts AS (
          SELECT
            code,
            'ICD10CM'::TEXT AS vocabulary_id,
            description AS preferred_label,
            ARRAY[]::TEXT[] AS synonyms
          FROM icd10_codes
          WHERE is_active = TRUE

          UNION ALL

          SELECT
            rxnorm_code AS code,
            'RXNORM'::TEXT AS vocabulary_id,
            COALESCE(rxnorm_display, generic_name) AS preferred_label,
            COALESCE(brand_names, ARRAY[]::TEXT[]) AS synonyms
          FROM medications_catalogue
          WHERE is_active = TRUE AND rxnorm_code IS NOT NULL

          UNION ALL

          SELECT
            snomed_code AS code,
            'SNOMEDCT'::TEXT AS vocabulary_id,
            COALESCE(snomed_display, name) AS preferred_label,
            ARRAY[]::TEXT[] AS synonyms
          FROM symptom_catalogue
          WHERE is_active = TRUE AND snomed_code IS NOT NULL

          UNION ALL

          SELECT
            snomed_code AS code,
            'SNOMEDCT'::TEXT AS vocabulary_id,
            COALESCE(snomed_display, name) AS preferred_label,
            ARRAY[]::TEXT[] AS synonyms
          FROM trigger_catalogue
          WHERE is_active = TRUE AND snomed_code IS NOT NULL
        )
        SELECT code, vocabulary_id, preferred_label, synonyms
        FROM concepts
        WHERE (LOWER(preferred_label) LIKE ${searchTerm}
               OR LOWER(code) LIKE ${searchTerm})
          ${vocabulary ? sql`AND vocabulary_id = ${vocabulary.toUpperCase()}` : sql``}
        ORDER BY preferred_label ASC
        LIMIT ${limit}
      `;

      return reply.send({ success: true, data: { items: rows, total: rows.length } });
    },
  );

  // ── POST /research/omop/export ──────────────────────────────────────────
  // Trigger a manual OMOP CDM export
  fastify.post('/omop/export', adminOnly, async (request, reply) => {
    const body = TriggerOmopExportSchema.parse(request.body);

    const [row] = await sql<{ id: string }[]>`
      INSERT INTO omop_export_runs (triggered_by, output_mode, full_refresh)
      VALUES ('manual', ${body.output_mode}, ${body.full_refresh})
      RETURNING id
    `;

    if (!row) {
      return reply.status(500).send({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to create OMOP export record' },
      });
    }

    const jobData: OmopExportJobData = {
      exportRunId: row.id,
      triggeredBy: 'manual',
      outputMode:  body.output_mode,
      fullRefresh: body.full_refresh,
    };

    await omopExportQueue.add('omop-export', jobData, {
      jobId:    `omop:manual:${row.id}`,
      attempts: 2,
      backoff:  { type: 'fixed', delay: 15000 },
    });

    return reply.status(202).send({
      success: true,
      data: {
        id:      row.id,
        status:  'pending',
        message: 'OMOP CDM export queued. Poll GET /research/omop/exports/:id for status.',
      },
    });
  });

  // ── GET /research/omop/exports/:id ──────────────────────────────────────
  // Check OMOP export status + get download URLs
  fastify.get<{ Params: { id: string } }>(
    '/omop/exports/:id',
    adminOnly,
    async (request, reply) => {
      const { id } = z.object({ id: UuidSchema }).parse(request.params);

      const [row] = await sql`
        SELECT id, status, triggered_by, output_mode, full_refresh,
               record_counts, file_urls, error_message,
               started_at, completed_at, created_at
        FROM omop_export_runs
        WHERE id = ${id}::UUID
        LIMIT 1
      `;

      if (!row) {
        return reply.status(404).send({
          success: false,
          error: { code: 'NOT_FOUND', message: 'OMOP export not found' },
        });
      }

      return reply.send({ success: true, data: row });
    },
  );

  // ── GET /research/omop/hwm ──────────────────────────────────────────────
  // Returns the omop_export_hwm singleton row (high-water marks)
  fastify.get('/omop/hwm', adminOnly, async (_request, reply) => {
    const [row] = await sql`
      SELECT patients_hwm, daily_entries_hwm, validated_assessments_hwm,
             patient_medications_hwm, patient_diagnoses_hwm,
             appointments_hwm, passive_health_hwm, journal_entries_hwm,
             updated_at
      FROM omop_export_hwm
      WHERE id = 1
      LIMIT 1
    `;

    if (!row) {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'HWM row not found — run migration 016' },
      });
    }

    return reply.send({ success: true, data: row });
  });

  // ── POST /research/omop/hwm/reset ────────────────────────────────────────
  // Resets all HWM timestamps to epoch → forces full re-export on next run
  fastify.post('/omop/hwm/reset', adminOnly, async (_request, reply) => {
    await sql`
      UPDATE omop_export_hwm SET
        patients_hwm              = '1970-01-01T00:00:00Z',
        daily_entries_hwm         = '1970-01-01T00:00:00Z',
        validated_assessments_hwm = '1970-01-01T00:00:00Z',
        patient_medications_hwm   = '1970-01-01T00:00:00Z',
        patient_diagnoses_hwm     = '1970-01-01T00:00:00Z',
        appointments_hwm          = '1970-01-01T00:00:00Z',
        passive_health_hwm        = '1970-01-01T00:00:00Z',
        journal_entries_hwm       = '1970-01-01T00:00:00Z',
        updated_at                = NOW()
      WHERE id = 1
    `;

    return reply.send({
      success: true,
      data: { message: 'All watermarks reset to epoch. Next export will be a full refresh.' },
    });
  });

  // ── GET /research/omop/exports ──────────────────────────────────────────
  // Paginated list of recent OMOP exports
  fastify.get('/omop/exports', adminOnly, async (request, reply) => {
    const { page, limit } = PaginationSchema.parse(request.query);
    const offset = (page - 1) * limit;

    const [rows, countRow] = await Promise.all([
      sql`
        SELECT id, status, triggered_by, output_mode, full_refresh,
               record_counts, file_urls, error_message,
               started_at, completed_at, created_at
        FROM omop_export_runs
        ORDER BY created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      sql<{ count: string }[]>`
        SELECT COUNT(*)::TEXT AS count FROM omop_export_runs
      `,
    ]);

    return reply.send({
      success: true,
      data: {
        items: rows,
        total: Number(countRow[0]?.count ?? 0),
        page,
        limit,
        has_next: offset + rows.length < Number(countRow[0]?.count ?? 0),
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Research export BullMQ worker (runs in-process; extracted for clarity)
// Registered in apps/api/src/worker.ts via startResearchExportWorker()
// ---------------------------------------------------------------------------

import { Worker, type Job } from 'bullmq';
import { createSignedUrl, saveObject } from '../../services/storage.js';

const STORAGE_BUCKET   = 'research-exports';
const SIGNED_URL_EXPIRY = 48 * 3600; // 48 hours

function ageBand(dob: string): string {
  const age = Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000);
  if (age < 18) return '<18';
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  if (age < 65) return '55-64';
  return '65+';
}

// pseudonymise + dateShiftDays are shared with the OMOP exporter so a patient
// carries the same pseudonym and the same date-shift offset across both
// de-identified export families.

/** YYYY-MM of the per-person shifted entry date (Safe Harbor category 3). */
function shiftedMonth(patientId: string, isoDate: string): string {
  const shifted = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + dateShiftDays(patientId));
  return shifted.toISOString().slice(0, 7);
}

/**
 * Pure de-identification mapper for one export row. Exported for tests:
 * output must contain no raw id, DOB, exact dates, or free text.
 */
export function deidentifyResearchRow(r: PatientExportRow) {
  return {
    pseudonym_id:      pseudonymise(r.id),
    age_band:          ageBand(r.date_of_birth),
    gender:            r.gender,
    state:             r.state,
    entry_date_month:  shiftedMonth(r.id, r.entry_date),
    mood:              r.mood,
    coping:            r.coping,
    sleep_hours:       r.sleep_hours,
    sleep_quality:     r.sleep_quality,
    exercise_minutes:  r.exercise_minutes,
    anxiety_score:     r.anxiety_score,
    mania_score:       r.mania_score,
    anhedonia_score:   r.anhedonia_score,
    suicidal_ideation: r.suicidal_ideation,
    risk_level:        r.risk_level,
  };
}

export interface PatientExportRow {
  id: string;
  date_of_birth: string;
  gender: string | null;
  state: string | null;
  risk_level: string | null;
  entry_date: string;
  mood: number | null;
  coping: number | null;
  sleep_hours: number | null;
  sleep_quality: number | null;
  exercise_minutes: number | null;
  anxiety_score: number | null;
  mania_score: number | null;
  anhedonia_score: number | null;
  suicidal_ideation: number | null;
}

async function processResearchExport(job: Job<ResearchExportJobData>): Promise<void> {
  const { exportId, orgId, filters, format } = job.data;

  await sql`UPDATE research_exports SET status = 'processing' WHERE id = ${exportId}`;

  const f = filters as Record<string, unknown>;
  const activeOnly = f['active_only'] !== false;
  const riskLevels = (f['risk_levels'] as string[] | undefined) ?? null;
  const periodStart = (f['period_start'] as string | undefined) ?? new Date(Date.now() - 365 * 86400_000).toISOString().split('T')[0]!;
  const periodEnd   = (f['period_end']   as string | undefined) ?? new Date().toISOString().split('T')[0]!;

  try {
    const rows = await sql<PatientExportRow[]>`
      SELECT
        p.id, p.date_of_birth, p.gender, NULL::TEXT AS state,
        p.risk_level,
        de.entry_date,
        de.mood, de.coping,
        ROUND(sl.total_minutes::NUMERIC / 60, 2)::FLOAT8 AS sleep_hours,
        sl.quality AS sleep_quality,
        el.duration_minutes AS exercise_minutes,
        de.anxiety_score, de.mania_score,
        de.anhedonia_score, de.suicidal_ideation
      FROM patients p
      JOIN daily_entries de ON de.patient_id = p.id
        AND de.entry_date >= ${periodStart}::DATE
        AND de.entry_date <= ${periodEnd}::DATE
        AND de.submitted_at IS NOT NULL
      LEFT JOIN sleep_logs sl ON sl.daily_entry_id = de.id
      LEFT JOIN exercise_logs el ON el.daily_entry_id = de.id
      WHERE p.organisation_id = ${orgId}::UUID
        AND p.is_active = TRUE
        ${activeOnly ? sql`AND p.status = 'active'` : sql``}
        ${riskLevels ? sql`AND p.risk_level = ANY(${riskLevels})` : sql``}
      ORDER BY de.entry_date ASC
    `;

    // De-identify: pseudonym + age band, shifted month, no free text.
    const deidentified = rows.map(deidentifyResearchRow);

    let fileBuffer: Buffer;
    let fileExt: string;

    if (format === 'csv') {
      const headers = Object.keys(deidentified[0] ?? {}).join(',');
      const csvRows = deidentified.map((r) => Object.values(r).map((v) => v === null ? '' : String(v)).join(','));
      fileBuffer = Buffer.from([headers, ...csvRows].join('\n'), 'utf8');
      fileExt = 'csv';
    } else {
      // Default: NDJSON (newline-delimited JSON)
      fileBuffer = Buffer.from(deidentified.map((r) => JSON.stringify(r)).join('\n'), 'utf8');
      fileExt = 'ndjson';
    }

    // Save to local storage and create a signed download URL
    const objectPath = `${orgId}/${exportId}.${fileExt}`;
    await saveObject(STORAGE_BUCKET, objectPath, fileBuffer);
    const signedUrl = createSignedUrl(STORAGE_BUCKET, objectPath, SIGNED_URL_EXPIRY);
    const expiresAt = new Date(Date.now() + SIGNED_URL_EXPIRY * 1000).toISOString();

    await sql`
      UPDATE research_exports SET
        status                  = 'completed',
        record_count            = ${deidentified.length},
        file_url                = ${signedUrl},
        file_size_bytes         = ${fileBuffer.byteLength},
        expires_at              = ${expiresAt},
        deidentified_at         = NOW(),
        completed_at            = NOW()
      WHERE id = ${exportId}
    `;

    console.info(`[research-export] Done — export ${exportId} (${deidentified.length} rows, ${fileBuffer.byteLength} bytes)`);
  } catch (err) {
    console.error(`[research-export] Failed — export ${exportId}:`, err);
    await sql`
      UPDATE research_exports SET
        status        = 'failed',
        error_message = ${err instanceof Error ? err.message : String(err)}
      WHERE id = ${exportId}
    `;
    throw err;
  }
}

export function startResearchExportWorker(): Worker<ResearchExportJobData> {
  const worker = new Worker<ResearchExportJobData>(RESEARCH_QUEUE_NAME, processResearchExport, {
    connection,
    concurrency: 1,   // de-identification is CPU-bound; run one at a time
  });

  worker.on('completed', (job) => {
    console.info(`[research-export] Job ${job.id} completed`);
  });
  worker.on('failed', (job, err) => {
    console.error(`[research-export] Job ${job?.id} failed:`, err.message);
  });

  console.info('[research-export] Worker started');
  return worker;
}
