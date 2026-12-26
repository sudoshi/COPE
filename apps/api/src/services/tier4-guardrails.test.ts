// =============================================================================
// COPE — Automated Tier 4 Anti-Feature & Zero-PHI Guardrail Suite (Lane E)
// Enforces ACUM-COPE-STICKINESS-001 / ACUM-COPE-DEV-002 product laws in CI:
//   1. Zero third-party ad, behavioral analytics, or tracking SDKs
//   2. Server push payload policy enforces neutral copy & allowlist-only metadata
//   3. Zero guilt-based / broken-streak / shame copy in patient-facing Swift UI
//   4. All 7 clinical assessment scales covered in shared scoring fixture corpus
// =============================================================================

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertPhiSafePushPayload,
  buildAssessmentRequestPushPayload,
  buildCheckInReminderPushPayload,
  buildClinicalAlertPushPayload,
  buildMedicationReminderPushPayload,
  buildSecureMessagePushPayload,
} from './pushPayloadPolicy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

const FORBIDDEN_TRACKING_SDKS = [
  'facebook',
  'fbsdk',
  'appsflyer',
  'adjust',
  'mixpanel',
  'amplitude',
  'segment',
  '@segment',
  'firebase-analytics',
  'firebaseanalytics',
  'braze',
  'clevertap',
  'onesignal',
  'hotjar',
  'fullstory',
  'heap',
  'posthog',
  'tiktok',
  'snapchat',
];

const FORBIDDEN_GUILT_PHRASES = [
  /\bbroke your streak\b/i,
  /\blost your streak\b/i,
  /\bstreak lost\b/i,
  /\bnon-adherent\b/i,
  /\byou failed to\b/i,
  /\bdon['’]t break your streak\b/i,
  /\bCRITICAL RISK ALERT TRIGGERED\b/i,
];

function collectSwiftFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSwiftFiles(fullPath));
    } else if (entry.name.endsWith('.swift')) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Tier 4 Anti-Feature & Zero-PHI Guardrails', () => {
  it('contains zero third-party ad or behavioral tracking SDKs across JS & iOS manifests', () => {
    const manifests = [
      'package.json',
      'apps/api/package.json',
      'apps/web/package.json',
      'apps/ios/project.yml',
      'apps/ios/Packages/CopeCore/Package.swift',
      'apps/ios/Packages/FeatureToday/Package.swift',
      'apps/ios/Packages/DesignSystem/Package.swift',
    ].filter((rel) => existsSync(path.join(ROOT, rel)));

    expect(manifests.length).toBeGreaterThanOrEqual(4);

    for (const rel of manifests) {
      const content = readFileSync(path.join(ROOT, rel), 'utf8').toLowerCase();
      for (const sdk of FORBIDDEN_TRACKING_SDKS) {
        expect(content, `Forbidden tracking/ad SDK "${sdk}" found in ${rel}`).not.toContain(sdk);
      }
    }
  });

  it('enforces neutral lock-screen copy and strict metadata allowlist on every push builder', () => {
    const builders = [
      buildAssessmentRequestPushPayload,
      buildClinicalAlertPushPayload,
      buildCheckInReminderPushPayload,
      buildMedicationReminderPushPayload,
      buildSecureMessagePushPayload,
    ];
    for (const build of builders) {
      const payload = build();
      expect(() => assertPhiSafePushPayload(payload)).not.toThrow();
    }
  });

  it('contains zero guilt-based or shame-inducing streak copy across patient-facing iOS sources', () => {
    const roots = [
      path.join(ROOT, 'apps/ios/Packages/FeatureToday/Sources'),
      path.join(ROOT, 'apps/ios/Packages/CopeCore/Sources'),
      path.join(ROOT, 'apps/ios/COPE/Sources'),
      path.join(ROOT, 'apps/ios/Extensions'),
    ];
    const swiftFiles = roots.flatMap(collectSwiftFiles);
    expect(swiftFiles.length).toBeGreaterThan(0);

    for (const fullPath of swiftFiles) {
      const source = readFileSync(fullPath, 'utf8');
      const rel = path.relative(ROOT, fullPath);
      for (const pattern of FORBIDDEN_GUILT_PHRASES) {
        expect(source, `Forbidden guilt/shame copy ${pattern} found in ${rel}`).not.toMatch(pattern);
      }
    }
  });

  it('keeps passive health ingestion strictly free of raw GPS or location coordinates', () => {
    const files = [
      'apps/api/src/routes/health-data/index.ts',
      'packages/db/migrations/009_passive_health.sql',
    ].filter((rel) => existsSync(path.join(ROOT, rel)));

    expect(files.length).toBe(2);
    for (const rel of files) {
      const content = readFileSync(path.join(ROOT, rel), 'utf8').toLowerCase();
      for (const forbidden of ['latitude', 'longitude', 'geofence', 'raw_gps']) {
        expect(content, `Forbidden location field "${forbidden}" found in ${rel}`).not.toContain(forbidden);
      }
    }
  });

  it('keeps stickiness telemetry migration structurally free of patient identifiers or free text', () => {
    const migrationPath = path.join(ROOT, 'packages/db/migrations/026_pre_visit_and_stickiness_metrics.sql');
    expect(existsSync(migrationPath)).toBe(true);
    const sqlText = readFileSync(migrationPath, 'utf8');
    const match = sqlText.match(/CREATE TABLE IF NOT EXISTS stickiness_telemetry_events\s*\(([\s\S]*?)\);/i);
    expect(match, 'stickiness_telemetry_events table definition missing').not.toBeNull();
    const tableBody = match![1]!.toLowerCase();
    for (const forbiddenCol of ['patient_id', 'user_id', 'email', 'notes', 'body']) {
      expect(tableBody, `Forbidden PHI column "${forbiddenCol}" in stickiness_telemetry_events`).not.toContain(
        forbiddenCol,
      );
    }
  });

  it('maintains shared JSON scoring conformance fixtures for all 7 core clinical scales', () => {
    const fixturesDir = path.join(ROOT, 'packages/shared/fixtures/scoring');
    const files = readdirSync(fixturesDir).filter((f) => f.endsWith('.json'));
    const scales = new Set(
      files.map((f) => (JSON.parse(readFileSync(path.join(fixturesDir, f), 'utf8')) as { scale: string }).scale),
    );

    for (const required of ['PHQ-9', 'GAD-7', 'ASRM', 'ISI', 'C-SSRS', 'WHODAS', 'QIDS-SR']) {
      expect(scales, `Missing scoring conformance fixture for ${required}`).toContain(required);
    }
  });
});
