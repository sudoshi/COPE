// =============================================================================
// COPE API — Cross-platform scoring conformance runner (TypeScript)
// Fixture-driven: every expectation lives in the JSON corpus at
// packages/shared/fixtures/scoring/ — the single source of truth shared with
// the Swift (XCTest) and Kotlin (JUnit) runners. No expected values are
// hardcoded here. Policy (plan §T1): a red conformance fixture is a
// patient-safety stop-ship.
// =============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ASSESSMENT_SCALE_VALUES,
  ScoringError,
  scoreAssessment,
  type ScoreFlags,
} from '@cope/shared';

interface FixtureCase {
  name: string;
  item_responses: Record<string, number>;
  expected: {
    total: number;
    band: string;
    flags?: ScoreFlags;
    metadata?: Record<string, number>;
  };
}

interface InvalidFixtureCase {
  name: string;
  item_responses: Record<string, number>;
  error: true;
}

interface FixtureFile {
  scale: string;
  spec_version: number;
  cases: FixtureCase[];
  invalid_cases?: InvalidFixtureCase[];
}

// Resolved from import.meta.url so the runner works from any cwd.
const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/shared/fixtures/scoring',
);

const fixtureFiles = readdirSync(FIXTURES_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort();

const fixtures: FixtureFile[] = fixtureFiles.map((name) => {
  const raw = readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
  return JSON.parse(raw) as FixtureFile;
});

describe('scoring conformance corpus', () => {
  it('found at least one fixture file', () => {
    expect(fixtureFiles.length).toBeGreaterThan(0);
  });

  it('covers every scale in ASSESSMENT_SCALE_VALUES', () => {
    const covered = new Set(fixtures.map((f) => f.scale));
    for (const scale of ASSESSMENT_SCALE_VALUES) {
      expect(covered, `missing fixture file for scale ${scale}`).toContain(scale);
    }
  });

  it('every fixture file declares valid and invalid cases', () => {
    for (const fixture of fixtures) {
      expect(fixture.spec_version, `${fixture.scale}: unknown spec_version`).toBe(1);
      expect(fixture.cases.length, `${fixture.scale}: no cases`).toBeGreaterThan(0);
      expect(
        fixture.invalid_cases?.length ?? 0,
        `${fixture.scale}: no invalid_cases`,
      ).toBeGreaterThan(0);
    }
  });
});

for (const fixture of fixtures) {
  describe(`${fixture.scale} conformance`, () => {
    it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, testCase) => {
      const result = scoreAssessment(fixture.scale, testCase.item_responses);
      expect(result.total).toBe(testCase.expected.total);
      expect(result.band).toBe(testCase.expected.band);
      expect(result.flags).toEqual(testCase.expected.flags ?? {});
      if (testCase.expected.metadata !== undefined) {
        expect(result.metadata).toEqual(testCase.expected.metadata);
      }
    });

    it.each((fixture.invalid_cases ?? []).map((c) => [c.name, c] as const))(
      'rejects %s',
      (_name, invalidCase) => {
        expect(() => scoreAssessment(fixture.scale, invalidCase.item_responses)).toThrowError(
          ScoringError,
        );
      },
    );
  });
}
