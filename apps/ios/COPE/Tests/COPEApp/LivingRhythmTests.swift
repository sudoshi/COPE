import XCTest
@testable import COPE

final class LivingRhythmTests: XCTestCase {
    private let utc = TimeZone(secondsFromGMT: 0)!

    private func makeDate(_ y: Int, _ m: Int, _ d: Int, _ hour: Int = 12) -> Date {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = utc
        return cal.date(from: DateComponents(year: y, month: m, day: d, hour: hour))!
    }

    func testSnapshotDetectsReturningGapHighAnxietyLowMoodAndSleepDrop() throws {
        let now = makeDate(2026, 12, 26, 14)
        let rows: [PatientInsights.Row] = [
            .init(entry_date: "2026-12-18", mood: 6, sleep_minutes: 450, mania_score: 2, anxiety_score: 3, anhedonia_score: 2),
            .init(entry_date: "2026-12-20", mood: 6, sleep_minutes: 450, mania_score: 2, anxiety_score: 3, anhedonia_score: 2),
            .init(entry_date: "2026-12-22", mood: 3, sleep_minutes: 450, mania_score: 2, anxiety_score: 4, anhedonia_score: 3),
            .init(entry_date: "2026-12-26", mood: 4, sleep_minutes: 300, mania_score: 3, anxiety_score: 8, anhedonia_score: 7),
        ]
        let report = PatientInsights(
            period_days: 14,
            summary: .init(check_in_days: 4),
            mood_trend: rows,
            correlations: nil,
            ai_reflection_allowed: false
        )

        let snap = try XCTUnwrap(RhythmSnapshot(report: report, now: now, zone: utc, bipolar: false, lastCheckin: nil))
        XCTAssertEqual(snap.count, 4)
        XCTAssertTrue(snap.returning)       // Dec 22 -> Dec 26 = 4-day offset (3 whole days away)
        XCTAssertTrue(snap.afterLowMood)    // Dec 22 mood was 3
        XCTAssertTrue(snap.highAnxiety)     // Dec 26 anxiety_score = 8 >= 7
        XCTAssertTrue(snap.lowMood)         // Dec 26 anhedonia_score = 7 >= 7
        XCTAssertTrue(snap.protectSleep)    // median 450 - 300 = 150 >= 120 min drop
    }

    func testScheduleAutoTapersAfterFiveIgnoredNudgesAndRespectsPauseAndQuietHours() {
        let start = makeDate(2026, 12, 20, 8)
        var schedule = RhythmSchedule()
        schedule.options.daily = true
        schedule.options.morning = 9
        schedule.options.evening = 19
        schedule.options.quietStart = 22
        schedule.options.quietEnd = 8
        schedule.options.cap = 2

        // First plan produces at most 5 check-in nudges (finite cap until user interacts)
        let initial = schedule.next(now: start, zone: utc, split: true, pausedUntil: nil, complete: false, morningComplete: false)
        XCTAssertEqual(initial.count, 5)

        // All 5 pass without being opened -> auto-taper activates and stops further check-in nudges
        schedule.planned = initial
        let afterAllIgnored = makeDate(2026, 12, 24, 10)
        schedule.reconcile(now: afterAllIgnored, zone: utc, opened: [], complete: false, morningComplete: false, authorized: true)
        XCTAssertEqual(schedule.ignored, 5)
        XCTAssertTrue(schedule.tapered)
        let afterTaper = schedule.next(now: afterAllIgnored, zone: utc, split: true, pausedUntil: nil, complete: false, morningComplete: false)
        XCTAssertTrue(afterTaper.isEmpty)

        // Reset and verify active pause suppresses prompts during pause,
        // while still scheduling automatic resumption once pauseEnd passes
        schedule.ignored = 0
        schedule.tapered = false
        let pauseEnd = makeDate(2026, 12, 26, 12)
        let paused = schedule.next(now: afterAllIgnored, zone: utc, split: false, pausedUntil: pauseEnd, complete: false, morningComplete: false)
        XCTAssertFalse(paused.isEmpty)
        XCTAssertTrue(paused.allSatisfy { $0.date >= pauseEnd })

        // Verify completed today does not reschedule today's check-in reminder
        let todayStart = makeDate(2026, 12, 26, 8)
        let afterComplete = schedule.next(now: todayStart, zone: utc, split: false, pausedUntil: nil, complete: true, morningComplete: true)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = utc
        XCTAssertFalse(afterComplete.contains { cal.isDate($0.date, inSameDayAs: todayStart) })

        // Verify quiet hours validation rejects reminders inside 22:00-08:00
        var invalid = RhythmOptions()
        invalid.daily = true
        invalid.evening = 23
        XCTAssertNotNil(invalid.validation(split: false))
    }
}
