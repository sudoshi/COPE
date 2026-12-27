import XCTest
@testable import COPE

final class PatientInsightsTests: XCTestCase {
    func testDayReviewKeepsQuietUnratedAndZeroDistinctAcrossDST() throws {
        let rows = [
            PatientInsights.Row(entry_date: "2026-03-06", mood: 5, sleep_minutes: 0, mania_score: 5, anxiety_score: 5),
            PatientInsights.Row(entry_date: "2026-03-08"),
            PatientInsights.Row(entry_date: "2026-03-09", sleep_minutes: 1),
            PatientInsights.Row(entry_date: "2026-03-10", anxiety_score: 3),
            PatientInsights.Row(entry_date: "2026-03-11", sleep_minutes: 615),
        ]
        let data = PatientInsights(period_days: 14, summary: .init(check_in_days: 5),
                                   mood_trend: rows, correlations: nil, ai_reflection_allowed: false)
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-12T01:00:00Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let series = data.series(now: now, timezone: zone, bipolarEnabled: true)
        XCTAssertEqual(series.measures, [.mood, .sleep, .anxiety, .wired])
        let latest = try XCTUnwrap(series.inspect(nil))
        XCTAssertEqual(PatientInsights.Measure.sleep.reading(latest.point), "10 h 15 min")
        XCTAssertNil(latest.later)
        let first = try XCTUnwrap(series.points.first)
        let blank = try XCTUnwrap(series.inspect(first.id.addingTimeInterval(86_400)))
        XCTAssertNil(blank.point)
        XCTAssertEqual(blank.earlier, first.id)
        let unrated = try XCTUnwrap(series.inspect(blank.later))
        XCTAssertNotNil(unrated.point)
        XCTAssertEqual(unrated.point?.hasAnyMeasurement, false)
        XCTAssertEqual(PatientInsights.Measure.sleep.reading(unrated.point), "—")
        XCTAssertEqual(PatientInsights.Measure.sleep.reading(series.inspect(unrated.earlier)?.point), "0 h")
        XCTAssertEqual(PatientInsights.Measure.sleep.reading(series.inspect(unrated.later)?.point), "1 min")
        XCTAssertEqual(series.inspect(series.interval.upperBound)?.date, latest.date)
        XCTAssertFalse(data.series(now: now, timezone: zone, bipolarEnabled: false).measures.contains(.wired))
    }

    func testAnxietyOnlyDaysRemainVisibleAndAmbiguousDataHasNoSelection() {
        let rows = (11...15).map { PatientInsights.Row(entry_date: "2026-12-\($0)", anxiety_score: 4) }
        let now = Date(timeIntervalSince1970: 1_798_761_600)
        func series(count: Int) -> PatientInsights.Series {
            PatientInsights(period_days: 30, summary: .init(check_in_days: count), mood_trend: rows,
                            correlations: nil, ai_reflection_allowed: nil)
                .series(now: now, timezone: .gmt, bipolarEnabled: false)
        }
        XCTAssertTrue(series(count: 5).hasMeasurements)
        XCTAssertEqual(series(count: 5).measures, [.anxiety])
        XCTAssertEqual(series(count: 5).snapshot.unratedDays, 0)
        XCTAssertEqual(series(count: 4).measures, [])
        XCTAssertNil(series(count: 4).inspect(nil))
    }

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

    func testSparseSnapshotHonorsHeavyDaysWithoutInventingZeros() throws {
        let rows = [
            PatientInsights.Row(entry_date: "2026-12-20", mood: nil, sleep_minutes: nil, mania_score: nil, anxiety_score: nil),
            PatientInsights.Row(entry_date: "2026-12-23", mood: 4, sleep_minutes: 405, mania_score: 6, anxiety_score: 7),
            PatientInsights.Row(entry_date: "2026-12-25", mood: 7, sleep_minutes: nil, mania_score: 6, anxiety_score: 3)
        ]
        let report = PatientInsights(
            period_days: 14,
            summary: .init(check_in_days: 3),
            mood_trend: rows,
            correlations: nil,
            ai_reflection_allowed: false
        )
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-25T18:00:00Z"))
        let series = report.series(now: now, timezone: .gmt, bipolarEnabled: true)

        XCTAssertFalse(series.enoughHistory)
        XCTAssertTrue(series.consistent)
        XCTAssertEqual(series.checkIns, 3)

        let snap = series.snapshot
        XCTAssertEqual(snap.remainingForChart, 2)
        XCTAssertEqual(snap.unratedDays, 1)
        XCTAssertEqual(snap.moodRange, 4...7)
        XCTAssertEqual(snap.moodDays, 2)
        XCTAssertEqual(snap.latestMood, 7)
        XCTAssertEqual(snap.sleepNights, 1)
        XCTAssertEqual(snap.averageSleepHours, 6.75)
        XCTAssertEqual(snap.wiredRange, 6...6)
        XCTAssertEqual(snap.anxietyRange, 3...7)
        XCTAssertEqual(snap.pairedSleepMoodDays, 1)
        XCTAssertEqual(snap.remainingForSleepPattern, 6)

        let posix = Locale(identifier: "en_US_POSIX")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatScoreRange(4...7), "4–7/10")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatScoreRange(6...6), "6/10")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatHours(6.75, locale: posix), "6h 45m")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatHours(7.0, locale: posix), "7h")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatHours(1.0 / 60, locale: posix), "1 min")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatHours(1.0 / 600, locale: posix), "<1 min")
        XCTAssertEqual(PatientInsights.WindowSnapshot.formatHours(0, locale: posix), "0h")

        let recent = series.recentPoints(limit: 2)
        XCTAssertEqual(recent.count, 2)
        XCTAssertEqual(recent.first?.mood, 7)
        XCTAssertEqual(recent.last?.mood, 4)
    }

    func testDaySlotsDistinguishQuietUnratedAndMeasuredAndClearOnMismatch() throws {
        let rows = [
            PatientInsights.Row(entry_date: "2026-12-12", mood: nil, sleep_minutes: nil),
            PatientInsights.Row(entry_date: "2026-12-25", mood: 6, sleep_minutes: 450)
        ]
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-25T15:00:00Z"))
        let valid = PatientInsights(
            period_days: 14,
            summary: .init(check_in_days: 2),
            mood_trend: rows,
            correlations: nil,
            ai_reflection_allowed: nil
        ).series(now: now, timezone: .gmt, bipolarEnabled: false)

        XCTAssertEqual(valid.daySlots.count, 14)
        XCTAssertEqual(valid.daySlots.first?.presence, .presentUnrated)
        XCTAssertEqual(valid.daySlots.last?.presence, .measured)
        XCTAssertEqual(valid.daySlots.filter { $0.presence == .quiet }.count, 12)

        let mismatched = PatientInsights(
            period_days: 14,
            summary: .init(check_in_days: 1),
            mood_trend: rows,
            correlations: nil,
            ai_reflection_allowed: nil
        ).series(now: now, timezone: .gmt, bipolarEnabled: false)

        XCTAssertFalse(mismatched.consistent)
        XCTAssertTrue(mismatched.points.isEmpty)
        XCTAssertTrue(mismatched.daySlots.isEmpty)
    }

    func testCivilDayFormattingAndOutOfRangeRejection() throws {
        let rows = [
            PatientInsights.Row(
                entry_date: "2026-12-25",
                mood: 11,
                sleep_minutes: 1500,
                mania_score: 0,
                anxiety_score: 0
            )
        ]
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-25T12:00:00Z"))
        let series = PatientInsights(
            period_days: 14,
            summary: .init(check_in_days: 1),
            mood_trend: rows,
            correlations: nil,
            ai_reflection_allowed: nil
        ).series(now: now, timezone: .gmt, bipolarEnabled: true)

        let point = try XCTUnwrap(series.points.first)
        XCTAssertNil(point.mood)
        XCTAssertNil(point.hours)
        XCTAssertNil(point.wired)
        XCTAssertNil(point.anxiety)
        XCTAssertFalse(point.hasAnyMeasurement)

        let us = Locale(identifier: "en_US")
        let windowText = PatientInsights.windowRangeLabel(series.interval, locale: us)
        XCTAssertTrue(windowText.contains("Dec 12"), windowText)
        XCTAssertTrue(windowText.contains("Dec 25"), windowText)
        XCTAssertFalse(windowText.contains("Dec 26"), windowText)

        let dayText = PatientInsights.civilDayLabel(point.id, locale: us)
        XCTAssertTrue(dayText.contains("Dec 25"), dayText)
    }
}
