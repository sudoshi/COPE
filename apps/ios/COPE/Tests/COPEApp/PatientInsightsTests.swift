import XCTest
@testable import COPE

final class PatientInsightsTests: XCTestCase {
    func testLocalWindowExcludesOldDaysAndRespectsEnergyGate() throws {
        let json = """
        {
          "period_days":14, "summary":{"check_in_days":6},
          "mood_trend":[
            {"entry_date":"2026-12-11","mood":9},
            {"entry_date":"2026-12-12","mood":4,"sleep_minutes":405,"mania_score":7},
            {"entry_date":"2026-12-13","mood":null,"sleep_minutes":null},
            {"entry_date":"2026-12-15","mood":6,"sleep_minutes":0},
            {"entry_date":"2026-12-24","mood":7},
            {"entry_date":"2026-12-25","mood":1}
          ]
        }
        """
        let data = try JSONDecoder().decode(PatientInsights.self, from: Data(json.utf8))
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-26T01:30:00Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let tracked = data.series(now: now, timezone: zone, bipolarEnabled: true)
        XCTAssertTrue(tracked.enoughHistory)
        XCTAssertFalse(tracked.complete)
        XCTAssertEqual(tracked.points.count, 5)
        XCTAssertEqual(tracked.points.first?.wired, 7)
        XCTAssertEqual(tracked.points.first?.hours, 6.75)
        XCTAssertEqual(tracked.points.compactMap(\.hours), [6.75, 0])
        XCTAssertEqual(tracked.points.compactMap(\.mood), [4, 6, 7, 1])
        let regular = data.series(now: now, timezone: zone, bipolarEnabled: false)
        XCTAssertTrue(regular.points.compactMap(\.wired).isEmpty)
        let utc = data.series(now: now, timezone: .gmt, bipolarEnabled: true)
        XCTAssertFalse(utc.enoughHistory)
    }

    func testNoDraftOrInventedValuesInChart() {
        let rows = (11...15).map { PatientInsights.Row(entry_date: "2026-12-\($0)", mood: nil, sleep_minutes: nil, mania_score: nil) }
        let now = Date(timeIntervalSince1970: 1_798_761_600) // 2027-01-01 UTC
        for count in [4, 5] {
            let data = PatientInsights(period_days: 30, summary: .init(check_in_days: count),
                                       mood_trend: rows, correlations: nil, ai_reflection_allowed: nil)
            let series = data.series(now: now, timezone: .gmt, bipolarEnabled: false)
            XCTAssertEqual(series.enoughHistory, count == 5)
            XCTAssertEqual(series.points.isEmpty, count == 4)
            XCTAssertFalse(series.hasMeasurements)
        }
    }

    func testOnlyExplainSupportedPairedPatterns() {
        func summary(_ count: Int, _ score: Double?) -> String? {
            PatientInsights.pattern(.init(coefficient: score, data_points: count), subject: "sleep", available: 10)
        }
        XCTAssertNil(summary(6, 0.9))
        XCTAssertNil(summary(11, 0.9))
        XCTAssertNil(summary(7, nil))
        XCTAssertNil(summary(7, 1.2))
        XCTAssertTrue(summary(7, -0.6)?.contains("lower") == true)
        XCTAssertTrue(summary(7, 0.6)?.contains("higher") == true)
        XCTAssertTrue(summary(7, 0.04)?.contains("no clear link") == true)
    }

    func testAIFailsClosedForMissingProofAndInvalidConsent() {
        let now = Date()
        func consent(_ granted: Bool, offset: Double = -60, revoked: Date? = nil, expires: Date? = nil) -> ConsentRecord {
            ConsentRecord(response: .init(id: UUID(), consentType: .aiInsights, granted: granted,
                                          grantedAt: now.addingTimeInterval(offset), expiresAt: expires, revokedAt: revoked))
        }
        XCTAssertFalse(PatientReflection.consentActive([], now: now))
        XCTAssertFalse(PatientReflection.consentActive([consent(true), consent(false, offset: -5)], now: now))
        XCTAssertFalse(PatientReflection.consentActive([consent(true, revoked: now)], now: now))
        XCTAssertFalse(PatientReflection.consentActive([consent(true, expires: now)], now: now))
        XCTAssertFalse(PatientReflection.consentActive([consent(true, offset: 60)], now: now))
        XCTAssertTrue(PatientReflection.consentActive([consent(true)], now: now))
        let summary = PatientReflection.Insight(insight_type: "weekly_summary", narrative: "Synthetic summary")
        XCTAssertNil(PatientReflection(ai_reflection_allowed: nil, latest_insight: summary).text)
        XCTAssertNil(PatientReflection(ai_reflection_allowed: false, latest_insight: summary).text)
        XCTAssertEqual(PatientReflection(ai_reflection_allowed: true, latest_insight: summary).text, "Synthetic summary")
        let risk = PatientReflection.Insight(insight_type: "risk_stratification", narrative: "Not for display")
        XCTAssertNil(PatientReflection(ai_reflection_allowed: true, latest_insight: risk).text)
    }
}
