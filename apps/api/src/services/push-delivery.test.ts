import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import {
  buildApnsPayload,
  classifyPushToken,
  clearApnsJwtCache,
  createApnsProviderJwt,
  evaluatePushDeliveryGuard,
} from './push-delivery.js';
import {
  buildAssessmentRequestPushPayload,
  buildCheckInReminderPushPayload,
  buildSecureMessagePushPayload,
} from './pushPayloadPolicy.js';

describe('Wave 4.2 Native APNs Push Delivery & Anti-Fatigue Guard', () => {
  beforeEach(() => {
    clearApnsJwtCache();
  });

  it('classifies native APNs hex tokens (with or without apns: prefix) vs Expo tokens', () => {
    const hex64 = 'A1B2C3D4'.repeat(8);
    expect(classifyPushToken(hex64)).toEqual({
      platform: 'apns',
      token: hex64.toLowerCase(),
    });
    expect(classifyPushToken(`apns:${hex64}`)).toEqual({
      platform: 'apns',
      token: hex64.toLowerCase(),
    });
    expect(classifyPushToken('ExponentPushToken[abc123]')).toEqual({
      platform: 'expo',
      token: 'ExponentPushToken[abc123]',
    });
    expect(classifyPushToken('not-a-valid-token')).toEqual({
      platform: 'unsupported',
      token: 'not-a-valid-token',
    });
  });

  it('builds APNs payloads with aps.mutable-content=1, neutral aps.alert, and rejects PHI', () => {
    const apns = buildApnsPayload(buildSecureMessagePushPayload());
    expect(apns.aps['mutable-content']).toBe(1);
    expect(apns.aps.alert).toEqual({
      title: 'COPE',
      body: 'You have a new note waiting in COPE.',
    });
    expect(apns['type']).toBe('secure_message');
    expect(apns['destination']).toBe('care');

    expect(() =>
      buildApnsPayload({
        title: 'COPE',
        body: 'New depression check-in from Dr. Smith',
        data: { type: 'secure_message' },
      }),
    ).toThrow(/neutral, PHI-free/i);
  });

  it('signs valid ES256 APNs provider JWTs with kid, iss, and iat', () => {
    const { privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const jwt = createApnsProviderJwt('KEY1234567', 'TEAM987654', privateKey, 1_700_000_000);
    const parts = jwt.split('.');
    expect(parts).toHaveLength(3);
    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    expect(header).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(claims).toEqual({ iss: 'TEAM987654', iat: 1_700_000_000 });
  });

  it('enforces reminders_paused_until, patient-local quiet hours, and local-schedule dedupe', () => {
    const noonLa = new Date('2026-12-26T20:00:00Z'); // 12:00 America/Los_Angeles
    const midnightLa = new Date('2026-12-26T08:00:00Z'); // 00:00 America/Los_Angeles

    // 1. Paused suppresses push
    expect(
      evaluatePushDeliveryGuard(buildAssessmentRequestPushPayload().data['type'], {
        platform: 'apns',
        remindersPausedUntil: '2026-12-28T00:00:00Z',
        timezone: 'America/Los_Angeles',
        now: noonLa,
      }),
    ).toEqual({ allowed: false, reason: 'reminders_paused' });

    // 2. Quiet hours in patient-local TZ suppresses push
    expect(
      evaluatePushDeliveryGuard(buildSecureMessagePushPayload().data['type'], {
        platform: 'apns',
        timezone: 'America/Los_Angeles',
        now: midnightLa,
      }),
    ).toEqual({ allowed: false, reason: 'quiet_hours' });

    // 3. Native APNs suppresses duplicate server check-in reminders (owned by local UNCalendar)
    expect(
      evaluatePushDeliveryGuard(buildCheckInReminderPushPayload().data['type'], {
        platform: 'apns',
        timezone: 'America/Los_Angeles',
        now: noonLa,
      }),
    ).toEqual({ allowed: false, reason: 'local_schedule_owned' });

    // 4. Allowed outside quiet hours when not paused for clinician/assessment/message pushes
    expect(
      evaluatePushDeliveryGuard(buildSecureMessagePushPayload().data['type'], {
        platform: 'apns',
        timezone: 'America/Los_Angeles',
        now: noonLa,
      }),
    ).toEqual({ allowed: true, reason: null });
  });
});
