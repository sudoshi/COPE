// =============================================================================
// COPE API — First-Party, Zero-PHI Healthy Stickiness Metrics (Wave 0.5 / 6.3)
// POST /api/v1/metrics/stickiness/event    — record zero-PHI product event
// GET  /api/v1/metrics/stickiness/summary  — org-level aggregate summary
// =============================================================================

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '@cope/db';
import { RecordStickinessEventSchema } from '@cope/shared';
import { recordStickinessEventRouteSchema } from '../mobile-openapi-schemas.js';

const SummaryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(30),
});

export default async function stickinessMetricsRoutes(fastify: FastifyInstance): Promise<void> {
  const auth = { preHandler: [fastify.authenticate] };

  // ---------------------------------------------------------------------------
  // POST /api/v1/metrics/stickiness/event — patient-side zero-PHI event ingest
  // ---------------------------------------------------------------------------
  fastify.post('/event', { ...auth, schema: recordStickinessEventRouteSchema }, async (request, reply) => {
    if (request.user.role !== 'patient') {
      return reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Patient access only' },
      });
    }

    const body = RecordStickinessEventSchema.parse(request.body);

    await sql`
      INSERT INTO stickiness_telemetry_events (
        organisation_id, event_type, check_in_mode, duration_ms
      )
      VALUES (
        ${request.user.org_id},
        ${body.event_type},
        ${body.check_in_mode ?? null},
        ${body.duration_ms ?? null}
      )
    `;

    return reply.status(202).send({ success: true, data: { recorded: true } });
  });

  // ---------------------------------------------------------------------------
  // GET /api/v1/metrics/stickiness/summary — org-scoped zero-PHI aggregates
  // ---------------------------------------------------------------------------
  fastify.get('/summary', auth, async (request, reply) => {
    if (request.user.role !== 'clinician' && request.user.role !== 'admin') {
      return reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Clinician or admin access only' },
      });
    }

    const { days } = SummaryQuerySchema.parse(request.query);

    const [counts, medianRow] = await Promise.all([
      sql<{ event_type: string; check_in_mode: string | null; count: string }[]>`
        SELECT event_type, check_in_mode, COUNT(*) AS count
        FROM stickiness_telemetry_events
        WHERE organisation_id = ${request.user.org_id}
          AND occurred_date >= CURRENT_DATE - (${days} * INTERVAL '1 day')
        GROUP BY event_type, check_in_mode
      `,
      sql<{ median_quick_ms: number | null }[]>`
        SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duration_ms) AS median_quick_ms
        FROM stickiness_telemetry_events
        WHERE organisation_id = ${request.user.org_id}
          AND event_type = 'check_in_completed'
          AND check_in_mode = 'quick'
          AND duration_ms IS NOT NULL
          AND occurred_date >= CURRENT_DATE - (${days} * INTERVAL '1 day')
      `,
    ]);

    const tally = (eventType: string, mode?: string) =>
      counts
        .filter((r) => r.event_type === eventType && (mode === undefined || r.check_in_mode === mode))
        .reduce((sum, r) => sum + Number(r.count), 0);

    const quickCheckIns = tally('check_in_completed', 'quick');
    const fullCheckIns = tally('check_in_completed', 'full');
    const heavyDays = tally('heavy_day_completed') + tally('check_in_completed', 'heavy_day');

    return reply.send({
      success: true,
      data: {
        window_days: days,
        check_ins: {
          total: quickCheckIns + fullCheckIns + heavyDays,
          heavy_day: heavyDays,
          quick: quickCheckIns,
          full: fullCheckIns,
        },
        median_quick_log_ms:
          medianRow[0]?.median_quick_ms != null ? Math.round(medianRow[0].median_quick_ms) : null,
        bad_day_returns: tally('bad_day_returned'),
        pre_visit_shares: tally('pre_visit_shared'),
        micro_sanctuary_uses: tally('micro_sanctuary_used'),
        reminder_mutes: tally('reminder_muted'),
        reminder_auto_tapers: tally('reminder_auto_tapered'),
      },
    });
  });
}
