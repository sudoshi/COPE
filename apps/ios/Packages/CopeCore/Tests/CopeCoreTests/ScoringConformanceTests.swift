import Foundation
import XCTest
@testable import CopeCore

final class ScoringConformanceTests: XCTestCase {
    private struct FixtureFile: Decodable {
        let scale: String
        let spec_version: Int
        let cases: [ValidCase]
        let invalid_cases: [InvalidCase]
    }

    private struct ValidCase: Decodable {
        let name: String
        let item_responses: [String: Double]
        let expected: ExpectedResult
    }

    private struct ExpectedResult: Decodable {
        let total: Int
        let band: String
        let flags: ScoreFlags
        let metadata: [String: Double]?
    }

    private struct InvalidCase: Decodable {
        let name: String
        let item_responses: [String: AnyCodableValue]
        let error: Bool
    }

    /// Decodes heterogeneous invalid fixture payloads (numbers, strings, nulls, booleans)
    /// so non-numeric invalid cases are exercised just like the TypeScript runner.
    private enum AnyCodableValue: Decodable {
        case number(Double)
        case invalid

        init(from decoder: Decoder) throws {
            let container = try decoder.singleValueContainer()
            if let num = try? container.decode(Double.self) {
                self = .number(num)
            } else {
                self = .invalid
            }
        }
    }

    private func fixturesDirectory() throws -> URL {
        // Walk up from .../apps/ios/Packages/CopeCore/Tests/CopeCoreTests/ScoringConformanceTests.swift
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        for _ in 0..<8 {
            let candidate = dir.appendingPathComponent("packages/shared/fixtures/scoring", isDirectory: true)
            if FileManager.default.fileExists(atPath: candidate.path) {
                return candidate
            }
            dir = dir.deletingLastPathComponent()
        }
        throw NSError(domain: "ScoringConformanceTests", code: 1, userInfo: [
            NSLocalizedDescriptionKey: "Could not locate packages/shared/fixtures/scoring from \(#filePath)"
        ])
    }

    func testAllSharedScoringConformanceFixturesPass100Percent() throws {
        let dir = try fixturesDirectory()
        let jsonFiles = try FileManager.default.contentsOfDirectory(
            at: dir,
            includingPropertiesForKeys: nil
        )
        .filter { $0.pathExtension == "json" }
        .sorted { $0.lastPathComponent < $1.lastPathComponent }

        XCTAssertFalse(jsonFiles.isEmpty, "Fixture corpus must not be empty")

        var coveredScales = Set<String>()
        var totalValidCases = 0
        var totalInvalidCases = 0

        for fileURL in jsonFiles {
            let data = try Data(contentsOf: fileURL)
            let fixture = try JSONDecoder().decode(FixtureFile.self, from: data)
            XCTAssertEqual(fixture.spec_version, 1, "Unexpected spec_version in \(fileURL.lastPathComponent)")
            coveredScales.insert(fixture.scale)

            for testCase in fixture.cases {
                totalValidCases += 1
                let result = try ClinicalScoring.scoreAssessment(
                    scale: fixture.scale,
                    itemResponses: testCase.item_responses
                )
                XCTAssertEqual(
                    result.total,
                    testCase.expected.total,
                    "[\(fixture.scale)/\(testCase.name)] total mismatch"
                )
                XCTAssertEqual(
                    result.band,
                    testCase.expected.band,
                    "[\(fixture.scale)/\(testCase.name)] band mismatch"
                )
                XCTAssertEqual(
                    result.flags,
                    testCase.expected.flags,
                    "[\(fixture.scale)/\(testCase.name)] flags mismatch"
                )
                XCTAssertEqual(
                    result.metadata,
                    testCase.expected.metadata,
                    "[\(fixture.scale)/\(testCase.name)] metadata mismatch"
                )
            }

            for invalidCase in fixture.invalid_cases {
                totalInvalidCases += 1
                var numeric: [String: Double] = [:]
                var hadNonNumeric = false
                for (k, v) in invalidCase.item_responses {
                    switch v {
                    case .number(let n): numeric[k] = n
                    case .invalid: hadNonNumeric = true
                    }
                }
                if hadNonNumeric {
                    // Non-numeric JSON value cannot decode to valid integer item response.
                    numeric["__non_numeric__"] = Double.nan
                }

                XCTAssertThrowsError(
                    try ClinicalScoring.scoreAssessment(scale: fixture.scale, itemResponses: numeric),
                    "[\(fixture.scale)/\(invalidCase.name)] expected ScoringError"
                ) { error in
                    XCTAssertTrue(
                        error is ScoringError,
                        "[\(fixture.scale)/\(invalidCase.name)] expected typed ScoringError, got \(error)"
                    )
                }
            }
        }

        // Assert corpus covers every AssessmentScale
        for scale in AssessmentScale.allCases {
            XCTAssertTrue(
                coveredScales.contains(scale.rawValue),
                "Missing conformance fixture for scale \(scale.rawValue)"
            )
        }
        XCTAssertGreaterThanOrEqual(totalValidCases, 60)
        XCTAssertGreaterThanOrEqual(totalInvalidCases, 20)
    }

    func testUnknownScaleThrowsTypedScoringError() {
        XCTAssertThrowsError(
            try ClinicalScoring.scoreAssessment(scale: "UNKNOWN-SCALE", itemResponses: ["q1": 1])
        ) { error in
            guard let scoringError = error as? ScoringError else {
                return XCTFail("Expected ScoringError")
            }
            XCTAssertEqual(scoringError.code, .unknownScale)
        }
    }

    func testReliableChangeAndSafetyHandoffRules() throws {
        let phqImprove = ReliableChange.evaluate(scale: .phq9, latestScore: 8, previousScore: 14)
        XCTAssertEqual(phqImprove.status, .improved)
        XCTAssertEqual(phqImprove.delta, -6)

        let phqRemission = ReliableChange.evaluate(scale: .phq9, latestScore: 3, previousScore: 10)
        XCTAssertEqual(phqRemission.status, .remission)

        let gadWorse = ReliableChange.evaluate(scale: .gad7, latestScore: 14, previousScore: 9)
        XCTAssertEqual(gadWorse.status, .notOnTrack)
        XCTAssertEqual(gadWorse.delta, 5)

        // Single low score with no prior history is 'stable' (never 'remission'),
        // and an unchanged severe PHQ-9 (27) is 'severe' (never 'stable').
        let singleLowGad = ReliableChange.evaluate(scale: .gad7, latestScore: 2, previousScore: nil)
        XCTAssertEqual(singleLowGad.status, .stable)
        let unchangedSeverePhq = ReliableChange.evaluate(scale: .phq9, latestScore: 27, previousScore: 27)
        XCTAssertEqual(unchangedSeverePhq.status, .severe)

        let phqItem9Positive = try ClinicalScoring.scoreAssessment(
            scale: .phq9,
            itemResponses: ["q1": 0, "q2": 0, "q3": 0, "q4": 0, "q5": 0, "q6": 0, "q7": 0, "q8": 0, "q9": 1]
        )
        XCTAssertTrue(ClinicalScoring.requiresSafetyHandoff(scale: .phq9, result: phqItem9Positive))

        let cssrsPositive = try ClinicalScoring.scoreAssessment(
            scale: .cssrs,
            itemResponses: ["q1": 1, "q2": 0, "q3": 0, "q4": 0]
        )
        XCTAssertTrue(ClinicalScoring.requiresSafetyHandoff(scale: .cssrs, result: cssrsPositive))
    }

    func testPassiveHealthSilentDenialNeverProducesZeroHoursAndDerivesRhythm() {
        // Silent HealthKit read denial returns nil or 0 seconds -> MUST NOT prefill 0 hours slept
        XCTAssertNil(PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: nil))
        XCTAssertNil(PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: 0))
        XCTAssertEqual(PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: 7.4 * 3600), 7.5)

        let summary = PassiveHealthRhythm.deriveRhythm(from: [
            .init(snapshotDate: "2026-12-22", sleepHours: 7.5, stepCount: 6000),
            .init(snapshotDate: "2026-12-23", sleepHours: 7.5, stepCount: 6200),
            .init(snapshotDate: "2026-12-24", sleepHours: 7.5, stepCount: 5800),
            .init(snapshotDate: "2026-12-25", sleepHours: 5.5, stepCount: 4000),
        ])
        XCTAssertEqual(summary.sevenDaySleepDeltaHours, -2.0)
        XCTAssertNotNil(summary.sleepRegularityScore)
        XCTAssertNotNil(summary.activityVariancePct)

        // Midnight-crossing sleep (23:00 -> 07:00) + overlapping Watch/iPhone sample must NEVER double-count
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(secondsFromGMT: 0)!
        let day1Start = cal.date(from: DateComponents(year: 2026, month: 12, day: 25, hour: 0))!
        let day2Start = cal.date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 0))!
        let day3Start = cal.date(from: DateComponents(year: 2026, month: 12, day: 27, hour: 0))!
        let sleepStart = cal.date(from: DateComponents(year: 2026, month: 12, day: 25, hour: 23))!
        let sleepEnd = cal.date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 7))!
        let overlapStart = cal.date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 1))!
        let overlapEnd = cal.date(from: DateComponents(year: 2026, month: 12, day: 26, hour: 5))!
        let intervals = [
            SleepInterval(start: sleepStart, end: sleepEnd),
            SleepInterval(start: overlapStart, end: overlapEnd),
        ]

        let day1Secs = PassiveHealthRhythm.clippedMergedAsleepSeconds(
            intervals: intervals, windowStart: day1Start, windowEnd: day2Start
        )
        let day2Secs = PassiveHealthRhythm.clippedMergedAsleepSeconds(
            intervals: intervals, windowStart: day2Start, windowEnd: day3Start
        )
        XCTAssertEqual(PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: day1Secs), 1.0)
        XCTAssertEqual(PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: day2Secs), 7.0)
    }

    func testAllSevenInstrumentsHaveMatchingCatalogItemCounts() {
        for scale in AssessmentScale.allCases {
            let def = AssessmentCatalog.definition(for: scale)
            XCTAssertEqual(def.scale, scale)
            let zeroResponses = Dictionary(uniqueKeysWithValues: def.items.map { ($0.key, 0) })
            XCTAssertNoThrow(
                try ClinicalScoring.scoreAssessment(scale: scale, itemResponses: zeroResponses),
                "Catalog item keys for \(scale.rawValue) must score cleanly"
            )
        }
    }

    func testCatalogPatientTitlesUseHumanLanguageWithoutAcronymsAndPreserveAttributions() {
        let forbiddenTokens = ["PHQ-9", "PHQ9", "GAD-7", "GAD7", "ASRM", "ISI", "C-SSRS", "CSSRS", "WHODAS", "QIDS-SR", "QIDS"]
        for scale in AssessmentScale.allCases {
            let def = AssessmentCatalog.definition(for: scale)
            XCTAssertFalse(def.patientTitle.isEmpty)
            XCTAssertEqual(def.patientTitle, AssessmentCatalog.patientTitle(for: scale.rawValue))
            XCTAssertEqual(def.patientTitle, AssessmentCatalog.patientTitle(for: scale.rawValue.lowercased()))
            for token in forbiddenTokens {
                XCTAssertFalse(
                    def.patientTitle.uppercased().contains(token),
                    "Patient title '\(def.patientTitle)' must not expose acronym \(token)"
                )
            }
            XCTAssertFalse(def.attribution.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        XCTAssertTrue(AssessmentCatalog.definition(for: .whodas).attribution.contains("World Health Organization"))
        XCTAssertTrue(AssessmentCatalog.definition(for: .cssrs).attribution.contains("Columbia-Suicide Severity Rating Scale"))
    }
}
