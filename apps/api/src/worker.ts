// =============================================================================
// COPE API — Worker entrypoint
// Run separately from the HTTP server:
//   tsx src/worker.ts
//
// Starts:
//   1. Rules engine worker (BullMQ)
//   2. Nightly batch scheduler (BullMQ QueueScheduler pattern via repeat)
// =============================================================================

import { startRulesWorker, rulesQueue } from './workers/rules-engine.js';
import { startNightlyScheduler } from './workers/nightly-scheduler.js';
import { startReportWorker, reportQueue } from './workers/report-generator.js';
import { startAiInsightsWorker, aiInsightsQueue } from './workers/ai-insights-worker.js';
import { startResearchExportWorker, researchQueue } from './routes/research/index.js';
import { startOmopExportWorker, omopExportQueue } from './workers/omop-export-worker.js';
import { monitorQueueDlq, type MonitorableQueue } from './workers/queue-factory.js';
import { closeDb } from '@cope/db';
import { config } from './config.js';

console.info('[worker] Starting COPE worker process…');
console.info(`[worker] Redis: ${config.redisUrl}`);
console.info(
  `[worker] AI insights: ${config.aiInsightsEnabled ? `ENABLED (${config.aiProvider}/${config.aiProvider === 'ollama' ? config.ollamaModel : config.anthropicModel})` : 'disabled'}`,
);

// Start workers
const rulesWorker          = startRulesWorker();
const scheduler            = startNightlyScheduler();
const reportWorker         = startReportWorker();
const aiWorker             = startAiInsightsWorker();
const researchExportWorker = startResearchExportWorker();
const omopExportWorker     = startOmopExportWorker();

// DLQ monitoring — alert when a job exhausts its retries (Phase 1.4).
// Alerts are structured '[dlq] ...' log lines + optional OPS_ALERT_WEBHOOK_URL
// POST (PHI-free: queue name, job id, error class only).
const monitoredQueues: MonitorableQueue[] = [
  rulesQueue,
  reportQueue,
  aiInsightsQueue,
  researchQueue,
  omopExportQueue,
];
const dlqMonitors = monitoredQueues
  .map((queue) => monitorQueueDlq(queue))
  .filter((monitor): monitor is NonNullable<typeof monitor> => monitor !== null);
console.info(
  `[worker] DLQ monitoring active for queues: ${monitoredQueues.map((q) => q.name).join(', ')}` +
    ` (webhook: ${process.env['OPS_ALERT_WEBHOOK_URL'] ? 'configured' : 'not configured'})`,
);

// Graceful shutdown
const shutdown = async (signal: string): Promise<void> => {
  console.info(`[worker] ${signal} received — shutting down`);
  await Promise.all([
    rulesWorker.close(),
    scheduler.close(),
    reportWorker.close(),
    aiWorker.close(),
    researchExportWorker.close(),
    omopExportWorker.close(),
    rulesQueue.close(),
    reportQueue.close(),
    aiInsightsQueue.close(),
    researchQueue.close(),
    omopExportQueue.close(),
    ...dlqMonitors.map((monitor) => monitor.close()),
  ]);
  await closeDb();
  process.exit(0);
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  console.error('[worker] Uncaught exception:', err);
  void shutdown('uncaughtException');
});
process.on('unhandledRejection', (reason) => {
  console.error('[worker] Unhandled rejection:', reason);
  void shutdown('unhandledRejection');
});

console.info('[worker] Ready');
