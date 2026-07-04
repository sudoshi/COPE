// =============================================================================
// COPE API — Request / correlation ID helpers
// genReqId (app.ts) honours an incoming x-request-id header so upstream
// proxies and clients can trace a request end-to-end; otherwise a UUID is
// minted. The active request id is mirrored into an AsyncLocalStorage so
// background job enqueues (workers/queue-factory.ts) can stamp jobs with the
// request that caused them.
// =============================================================================

import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

// Accept client-supplied ids only when they are short and log/header safe.
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Resolve the request id for an incoming request: reuse a well-formed
 * x-request-id header value, otherwise mint a UUID.
 */
export function resolveRequestId(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value === 'string' && REQUEST_ID_RE.test(value)) return value;
  return randomUUID();
}

/** Holds the current request id for the duration of its async context. */
export const correlationStorage = new AsyncLocalStorage<string>();

/** The request id of the HTTP request driving the current async context. */
export function getCorrelationId(): string | undefined {
  return correlationStorage.getStore();
}
