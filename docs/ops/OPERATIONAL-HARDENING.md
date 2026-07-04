# Operational Hardening Runbook

Phase 0.2 / 1.2 / 1.4 mechanisms: what they do, how to configure them, and how
to verify them. Applies to `apps/api` and the worker process (`npm run
dev:worker` / `start:worker`).

## Correlation IDs

Every HTTP request gets a request id:

- If the client sends `x-request-id` and it matches `[A-Za-z0-9._-]{1,128}`,
  that value is reused (end-to-end tracing through upstream proxies).
  Anything else — too long, unsafe characters — is discarded and a fresh UUID
  is minted (log-forging defence).
- The id is echoed back on every response as the `x-request-id` header and
  appears in API logs as Fastify's `reqId`.
- Any BullMQ job enqueued **while serving that request** is stamped with
  `correlationId` on its job data automatically (AsyncLocalStorage →
  `createQueue()` wrapper in `apps/api/src/workers/queue-factory.ts`). Callers
  may also pass an explicit `correlationId`; it is never overwritten.
- Workers log the correlation id on job completion and failure:
  `[queue] completed queue=… job=… correlationId=…`.

To trace an incident: take the `x-request-id` from the client/API log, grep
API logs for `reqId`, then worker logs for `correlationId=`.

## DLQ monitoring & alerts

The worker process attaches a `QueueEvents` monitor to every queue
(`cope-rules`, `cope-reports`, `cope-ai-insights`, `cope-research-exports`,
`cope-omop-exports`) — see the startup line
`[worker] DLQ monitoring active for queues: …`.

Semantics on a job failure:

- **Retry pending** (`attemptsMade < attempts`): logged as
  `[queue] retry pending …` at warn level. No alert.
- **Dead-lettered** (`attemptsMade >= attempts`, where a missing `attempts`
  option means one attempt; also any failed job that can no longer be fetched
  because `removeOnFail` pruned it): logged as
  `[dlq] queue=<name> job=<id> reason=<…> correlationId=<…>`, counted in an
  in-process counter (`getDlqStats()` export), and — if
  **`OPS_ALERT_WEBHOOK_URL`** is set — POSTed as JSON to that URL
  (fire-and-forget, 5s timeout).

Webhook payload is **PHI-free by construction** — it never includes `job.data`:

```json
{
  "event": "job_dead_lettered",
  "queue": "cope-rules",
  "jobId": "nightly:…",
  "errorClass": "TypeError",
  "correlationId": "…| null",
  "occurredAt": "ISO-8601"
}
```

On a `[dlq]` alert: find the job in Redis (BullMQ failed set) or re-run the
originating flow; use the correlation id to find the API request that
enqueued it.

## Report TTL cleanup

Nightly (02:00 America/New_York tick in
`apps/api/src/workers/nightly-scheduler.ts`, Step 7):

1. **TTL delete** — `clinical_reports` rows older than **`REPORT_TTL_DAYS`**
   (env, default **90**) that have a stored file (`file_url` set) are deleted,
   file first, row second — so a failed file removal is retried the next
   night. Signed download links die with the file.
2. **Orphan sweep** — files in the `reports` storage bucket
   (`STORAGE_DIR/reports/**`) with no matching `clinical_reports` row are
   removed. Only UUID-named `.pdf`/`.xml` files older than 24 h are touched
   (grace window for in-flight generations).

Logs counts only (`[nightly] Report TTL cleanup …`); ids only, no PHI.

## Audit log: append-only + hash chain

Migration `packages/db/migrations/023_audit_append_only.sql`:

- `UPDATE`/`DELETE` on `audit_log` raise `audit_log is append-only`
  (trigger `trg_audit_log_append_only`); privileges are also revoked from
  `PUBLIC`. There is no dedicated app DB role today — the API connects as the
  table owner — so the trigger is the binding control.
- Every insert is chained: `row_hash = sha256(prev_hash|'genesis' + id +
  action + resource_type + epoch(occurred_at))`, serialized by an advisory
  lock. Rows inserted before migration 023 keep NULL hashes; the chain starts
  forward from the first post-023 insert.

**Verification** (quarterly, and after any suspected compromise) — run the
three queries in the header of migration 023; all must return zero rows:

1. Content integrity: recompute each `row_hash` from the row's own fields.
2. Linkage: every `prev_hash` must exist as some row's `row_hash`
   (a hit = a chained row was deleted).
3. No forks: no `prev_hash` value appears twice.

A verification failure is a **reportable security event** — the audit trail
has been altered by someone able to drop/disable triggers (superuser).

## Coverage ratchet

- `apps/api` CI (`test-api` job) runs `npm run test:coverage` — vitest v8
  coverage with thresholds in `apps/api/vitest.config.ts`. A PR that drops
  below the floor fails CI. The lcov report is uploaded as the
  `api-coverage-lcov` artifact.
- **Ratchet policy (plan T1):** thresholds are a measured floor, not a target.
  Each merge window, re-measure (`npm run test:coverage --workspace=apps/api`)
  and raise the floors to just under the new measurement (round down to a
  multiple of 5). **Never lower them.**

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPS_ALERT_WEBHOOK_URL` | unset (disabled) | POST target for dead-letter alerts |
| `REPORT_TTL_DAYS` | `90` | Age at which generated reports (rows + files) are purged |

## Deployment pipeline (2026-07-04)

Deployment is **pull-based** — the production LAN host is unreachable from
GitHub-hosted runners, so nothing SSHes in:

1. Merge/push to `main` → CI runs (typecheck, lint, tests + coverage gate,
   build; migrations validated against a fresh Postgres 17).
2. The server's `cope-auto-deploy` systemd daemon (`scripts/auto-deploy.sh`)
   polls `origin/main` every 60 s: fast-forward pull → `npm ci` when
   `package-lock.json` changed (full install — the build needs
   devDependencies) → **database migrations** (idempotent; failure aborts the
   deploy and keeps old code serving) → `npm run build` → restart
   `cope-api` + `cope-worker`. Build or migration failure = fail-safe: the
   previous build keeps serving.
3. The `Deploy` GitHub workflow no longer deploys; it polls
   `https://cope.acumenus.net/health` after CI and turns the commit red if
   production hasn't converged healthy within 20 minutes.

Operational notes:

- Emergency working-tree deploy without a commit: `touch /tmp/.cope-force-deploy`.
- Required production env (in `.env.production`, read by the systemd units):
  `COPE_FIELD_ENCRYPTION_MASTER_KEY` (base64, 32 bytes — the API fails fast
  without it; see `docs/security/FIELD-ENCRYPTION.md`).
- Known footgun: stale compiled `*.js` artifacts inside `packages/*/src/` on
  the server break the Vite build with "X is not exported by …/index.js"
  (Rollup resolves the stray file instead of the `.ts` source). Clean with
  `find packages/*/src \( -name '*.js' -o -name '*.js.map' -o -name '*.d.ts' \) -delete`.
  This bit the 2026-07-03 deploy.
- Mobile OTA (EAS) publishing is currently disabled — no `EXPO_TOKEN` secret
  is configured; re-add an `eas-update` job when OTA releases resume.
