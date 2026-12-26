// =============================================================================
// COPE API — Native APNs (HTTP/2) & Expo Push Delivery Service (Wave 4.2)
//
// Guarantees:
//   1. Strict PHI-free neutral payload enforced via assertPhiSafePushPayload()
//   2. Native iOS APNs tokens receive `aps["mutable-content"] = 1` + neutral
//      `aps.alert` fallback so the iOS Notification Service Extension (NSE)
//      can enrich locally without ever putting PHI on the wire.
//   3. Respects `reminders_paused_until`, patient-local IANA quiet hours
//      (default 22:00–08:00), and avoids duplicating locally scheduled
//      check-in / medication reminders on native APNs devices.
// =============================================================================

import { createSign } from 'node:crypto';
import http2 from 'node:http2';
import { sql } from '@cope/db';
import { config } from '../config.js';
import { assertPhiSafePushPayload, type PhiSafePushPayload } from './pushPayloadPolicy.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Upper bound for one push attempt: a stalled provider must never hold a request open. */
export const PUSH_TIMEOUT_MS = 10_000;
const APNS_PROD_ORIGIN = 'https://api.push.apple.com';
const APNS_SANDBOX_ORIGIN = 'https://api.sandbox.push.apple.com';

export type PushTokenPlatform = 'apns' | 'expo' | 'unsupported';

export interface ClassifiedPushToken {
  platform: PushTokenPlatform;
  token: string;
}

export interface ApnsPayload {
  aps: {
    alert: {
      title: string;
      body: string;
    };
    sound: 'default';
    'mutable-content': 1;
  };
  [key: string]: unknown;
}

export interface PushDeliveryGuardContext {
  platform?: PushTokenPlatform;
  remindersPausedUntil?: string | Date | null;
  timezone?: string | null;
  quietHoursStart?: string; // HH:MM, default '22:00'
  quietHoursEnd?: string;   // HH:MM, default '08:00'
  /** Native iOS owns check-in & medication local schedules via UNCalendarNotificationTrigger. */
  clientManagesLocalSchedule?: boolean;
  now?: Date;
}

export type PushSuppressionReason =
  | 'reminders_paused'
  | 'quiet_hours'
  | 'local_schedule_owned';

export interface PushDeliveryGuardResult {
  allowed: boolean;
  reason: PushSuppressionReason | null;
}

export interface PushDeliveryResult {
  delivered: boolean;
  platform: PushTokenPlatform;
  suppressedReason?: PushSuppressionReason | 'unsupported_token' | 'apns_not_configured' | 'expo_not_configured';
  statusCode?: number;
  errorReason?: string;
}

export interface ApnsCredentials {
  keyId: string;
  teamId: string;
  bundleId: string;
  privateKey: string;
  useSandbox: boolean;
}

// Local-only reminder types that native iOS schedules via UNCalendarNotificationTrigger
const LOCAL_SCHEDULE_TYPES = new Set(['check_in_reminder', 'medication_reminder']);

const EXPO_TOKEN_REGEX = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;
const APNS_HEX_REGEX = /^(?:(?:apns|ios):)?([0-9a-fA-F]{64,200})$/;

export function classifyPushToken(rawToken: string): ClassifiedPushToken {
  const trimmed = rawToken.trim();
  if (EXPO_TOKEN_REGEX.test(trimmed)) {
    return { platform: 'expo', token: trimmed };
  }
  const apnsMatch = trimmed.match(APNS_HEX_REGEX);
  if (apnsMatch) {
    return { platform: 'apns', token: apnsMatch[1]!.toLowerCase() };
  }
  return { platform: 'unsupported', token: trimmed };
}

export function buildApnsPayload(payload: PhiSafePushPayload): ApnsPayload {
  assertPhiSafePushPayload(payload);
  return {
    aps: {
      alert: {
        title: payload.title,
        body: payload.body,
      },
      sound: 'default',
      'mutable-content': 1,
    },
    ...payload.data,
  };
}

function parseHhMmToMinutes(hhmm: string, fallbackMinutes: number): number {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return fallbackMinutes;
  return h * 60 + min;
}

function getLocalMinutesOfDay(timezone: string | null | undefined, date: Date): number {
  const safeTz = timezone && timezone.trim().length > 0 ? timezone.trim() : 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return hour * 60 + minute;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

export function evaluatePushDeliveryGuard(
  payloadType: string | undefined,
  ctx: PushDeliveryGuardContext = {},
): PushDeliveryGuardResult {
  const now = ctx.now ?? new Date();

  // 1. Respect "Taking a breather" pause mode
  if (ctx.remindersPausedUntil != null) {
    const pausedUntil = new Date(ctx.remindersPausedUntil);
    if (!Number.isNaN(pausedUntil.getTime()) && pausedUntil.getTime() > now.getTime()) {
      return { allowed: false, reason: 'reminders_paused' };
    }
  }

  // 2. Avoid duplicating locally scheduled prompts on native APNs devices
  const clientOwnsLocal =
    ctx.clientManagesLocalSchedule ?? (ctx.platform === 'apns');
  if (clientOwnsLocal && payloadType && LOCAL_SCHEDULE_TYPES.has(payloadType)) {
    return { allowed: false, reason: 'local_schedule_owned' };
  }

  // 3. Respect patient-local quiet / blackout hours (default 22:00 - 08:00)
  const startMin = parseHhMmToMinutes(ctx.quietHoursStart ?? '22:00', 22 * 60);
  const endMin = parseHhMmToMinutes(ctx.quietHoursEnd ?? '08:00', 8 * 60);
  if (startMin !== endMin) {
    const localMin = getLocalMinutesOfDay(ctx.timezone, now);
    const inQuietHours =
      startMin > endMin
        ? localMin >= startMin || localMin < endMin // overnight wrap e.g. 22:00..08:00
        : localMin >= startMin && localMin < endMin;
    if (inQuietHours) {
      return { allowed: false, reason: 'quiet_hours' };
    }
  }

  return { allowed: true, reason: null };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

let cachedApnsJwt: { keyId: string; teamId: string; token: string; issuedAt: number } | null = null;

export function createApnsProviderJwt(
  keyId: string,
  teamId: string,
  privateKeyPem: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  // Reuse cached JWT up to 45 minutes (APNs accepts tokens for 60 minutes)
  if (
    cachedApnsJwt &&
    cachedApnsJwt.keyId === keyId &&
    cachedApnsJwt.teamId === teamId &&
    nowSeconds - cachedApnsJwt.issuedAt < 45 * 60
  ) {
    return cachedApnsJwt.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = base64UrlEncode(JSON.stringify({ iss: teamId, iat: nowSeconds }));
  const signingInput = `${header}.${claims}`;

  const signer = createSign('SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign({
    key: privateKeyPem,
    dsaEncoding: 'ieee-p1363',
  });

  const jwt = `${signingInput}.${base64UrlEncode(signature)}`;
  cachedApnsJwt = { keyId, teamId, token: jwt, issuedAt: nowSeconds };
  return jwt;
}

export function clearApnsJwtCache(): void {
  cachedApnsJwt = null;
}

export async function sendApnsPush(
  deviceToken: string,
  payload: PhiSafePushPayload,
  creds?: Partial<ApnsCredentials> & { origin?: string; timeoutMs?: number },
): Promise<PushDeliveryResult> {
  const apnsBody = buildApnsPayload(payload);
  const keyId = creds?.keyId ?? config.apnsKeyId;
  const teamId = creds?.teamId ?? config.apnsTeamId;
  const bundleId = creds?.bundleId ?? config.apnsBundleId;
  const privateKey = creds?.privateKey ?? config.apnsPrivateKey;
  const useSandbox = creds?.useSandbox ?? config.apnsUseSandbox;

  if (!keyId || !teamId || !bundleId || !privateKey) {
    return {
      delivered: false,
      platform: 'apns',
      suppressedReason: 'apns_not_configured',
    };
  }

  let jwt: string;
  try {
    jwt = createApnsProviderJwt(keyId, teamId, privateKey);
  } catch {
    // Malformed .p8 key. Never surface key material in the error.
    return { delivered: false, platform: 'apns', errorReason: 'APNS_SIGNING_FAILED' };
  }
  const origin = creds?.origin ?? (useSandbox ? APNS_SANDBOX_ORIGIN : APNS_PROD_ORIGIN);
  const bodyBuffer = Buffer.from(JSON.stringify(apnsBody), 'utf8');

  return new Promise<PushDeliveryResult>((resolvePromise) => {
    const client = http2.connect(origin);
    const timer = setTimeout(() => {
      resolve({ delivered: false, platform: 'apns', errorReason: 'APNS_TIMEOUT' });
      client.destroy();
    }, creds?.timeoutMs ?? PUSH_TIMEOUT_MS);
    const resolve = (result: PushDeliveryResult) => {
      clearTimeout(timer);
      resolvePromise(result);
    };
    client.on('error', (err) => {
      client.close();
      resolve({
        delivered: false,
        platform: 'apns',
        errorReason: err.message,
      });
    });

    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
      'content-length': String(bodyBuffer.length),
    });

    let statusCode = 0;
    const chunks: Buffer[] = [];

    req.on('response', (headers) => {
      statusCode = Number(headers[':status'] ?? 0);
    });
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', (err) => {
      client.close();
      resolve({
        delivered: false,
        platform: 'apns',
        errorReason: err.message,
      });
    });
    req.on('end', () => {
      client.close();
      if (statusCode >= 200 && statusCode < 300) {
        resolve({ delivered: true, platform: 'apns', statusCode });
        return;
      }
      let reason = `HTTP_${statusCode}`;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { reason?: string };
        if (parsed.reason) reason = parsed.reason;
      } catch {
        // ignore unparseable APNs error body
      }
      resolve({ delivered: false, platform: 'apns', statusCode, errorReason: reason });
    });

    req.end(bodyBuffer);
  });
}

export async function sendPatientPushNotification(
  rawToken: string,
  payload: PhiSafePushPayload,
  guardCtx: Omit<PushDeliveryGuardContext, 'platform'> = {},
): Promise<PushDeliveryResult> {
  // Always validate neutral copy + strict allowlist before routing
  assertPhiSafePushPayload(payload);

  const classified = classifyPushToken(rawToken);
  if (classified.platform === 'unsupported') {
    return {
      delivered: false,
      platform: 'unsupported',
      suppressedReason: 'unsupported_token',
    };
  }

  const guard = evaluatePushDeliveryGuard(payload.data['type'], {
    ...guardCtx,
    platform: classified.platform,
  });
  if (!guard.allowed && guard.reason) {
    return {
      delivered: false,
      platform: classified.platform,
      suppressedReason: guard.reason,
    };
  }

  if (classified.platform === 'apns') {
    return sendApnsPush(classified.token, payload);
  }

  // Legacy Expo Push fallback for ExponentPushToken[...] devices
  if (!config.expoPushAccessToken) {
    return {
      delivered: false,
      platform: 'expo',
      suppressedReason: 'expo_not_configured',
    };
  }

  let res: Response;
  try {
    res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.expoPushAccessToken}`,
      },
      body: JSON.stringify([
        {
          to: classified.token,
          title: payload.title,
          body: payload.body,
          data: payload.data,
          sound: 'default',
          priority: 'high',
          mutableContent: true,
          channelId: 'assessments',
        },
      ]),
    });
  } catch {
    return { delivered: false, platform: 'expo', errorReason: 'EXPO_UNREACHABLE' };
  }

  return res.ok
    ? { delivered: true, platform: 'expo', statusCode: res.status }
    : { delivered: false, platform: 'expo', statusCode: res.status, errorReason: `EXPO_HTTP_${res.status}` };
}

export interface PatientPushDispatchSummary {
  hadTokens: boolean;
  delivered: boolean;
  suppressedReason: string | null;
  results: PushDeliveryResult[];
}

/**
 * Shared patient push dispatcher used by clinician assessment requests and
 * clinician-authored secure messages. Loads all registered APNs/Expo tokens
 * plus the patient's IANA timezone and `reminders_paused_until` pause state,
 * then routes through the PHI-free APNs/Expo pipeline.
 */
export async function dispatchPushToPatient(
  patientId: string,
  payload: PhiSafePushPayload,
): Promise<PatientPushDispatchSummary> {
  assertPhiSafePushPayload(payload);

  const [[prefs], [patient], tokenRows] = await Promise.all([
    sql<{ push_token: string | null }[]>`
      SELECT push_token FROM patient_notification_preferences
      WHERE patient_id = ${patientId} LIMIT 1
    `,
    sql<{ timezone: string | null; reminders_paused_until: string | Date | null }[]>`
      SELECT timezone, reminders_paused_until
      FROM patients
      WHERE id = ${patientId} LIMIT 1
    `,
    sql<{ platform: string; token: string }[]>`
      SELECT platform, token
      FROM patient_push_tokens
      WHERE patient_id = ${patientId}
      ORDER BY last_seen_at DESC NULLS LAST, created_at DESC
      LIMIT 5
    `,
  ]);

  const candidateTokens: string[] = [];
  for (const row of tokenRows) {
    candidateTokens.push(row.platform === 'apns' ? `apns:${row.token}` : row.token);
  }
  if (prefs?.push_token && !candidateTokens.some((t) => t.endsWith(prefs.push_token!))) {
    candidateTokens.push(prefs.push_token);
  }

  if (candidateTokens.length === 0) {
    return { hadTokens: false, delivered: false, suppressedReason: null, results: [] };
  }

  const results = await Promise.all(
    candidateTokens.map((tok) =>
      sendPatientPushNotification(tok, payload, {
        timezone: patient?.timezone ?? null,
        remindersPausedUntil: patient?.reminders_paused_until ?? null,
      }),
    ),
  );

  const delivered = results.some((r) => r.delivered);
  const suppressedReason = delivered
    ? null
    : (results.find((r) => r.suppressedReason)?.suppressedReason ?? null);

  return { hadTokens: true, delivered, suppressedReason, results };
}
