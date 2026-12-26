import { describe, expect, it } from 'vitest';
import {
  assertPhiSafePushPayload,
  buildAssessmentRequestPushPayload,
  buildCheckInReminderPushPayload,
  buildClinicalAlertPushPayload,
  buildMedicationReminderPushPayload,
  buildSecureMessagePushPayload,
} from './pushPayloadPolicy.js';

describe('push payload policy (strict allowlist + neutral lock-screen copy)', () => {
  it('builds neutral PHI-free push payloads across every supported type', () => {
    const payloads = [
      buildAssessmentRequestPushPayload(),
      buildClinicalAlertPushPayload(),
      buildCheckInReminderPushPayload(),
      buildMedicationReminderPushPayload(),
      buildSecureMessagePushPayload(),
    ];

    for (const payload of payloads) {
      expect(payload.title).toBe('COPE');
      expect(() => assertPhiSafePushPayload(payload)).not.toThrow();
    }
  });

  it('rejects any unallowlisted data key (strict allowlist, not denylist)', () => {
    for (const key of ['patientId', 'scale', 'moodScore', 'messageBody', 'threadId', 'medicationName']) {
      expect(() =>
        assertPhiSafePushPayload({
          title: 'COPE',
          body: 'Open COPE.',
          data: { [key]: 'value' },
        }),
      ).toThrow(key);
    }
  });

  it('rejects clinical or PHI-revealing wording in lock-screen copy', () => {
    expect(() =>
      assertPhiSafePushPayload({
        title: 'COPE alert',
        body: 'Review your clinical alert now.',
        data: { type: 'clinical_alert' },
      }),
    ).toThrow('neutral');

    expect(() =>
      assertPhiSafePushPayload({
        title: 'COPE',
        body: 'Time to log your depression and anxiety mood.',
        data: { type: 'check_in_reminder' },
      }),
    ).toThrow('neutral');
  });

  it('rejects unknown push types', () => {
    expect(() =>
      assertPhiSafePushPayload({
        title: 'COPE',
        body: 'Open COPE.',
        data: { type: 'custom_phi_event' },
      }),
    ).toThrow('custom_phi_event');
  });
});
