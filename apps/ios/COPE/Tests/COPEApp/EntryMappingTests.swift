import Foundation
import XCTest
@testable import COPE

final class EntryMappingTests: XCTestCase {
    private func draft(
        sleep: Double? = nil,
        anxiety: Int? = nil,
        safety: Int? = nil,
        notes: String? = nil
    ) -> DailyEntryDraft {
        DailyEntryDraft(
            entryDate: "2026-12-25", moodScore: 7, sleepHours: sleep, anxietyScore: anxiety,
            stressScore: nil, suicidalIdeation: safety, notes: notes
        )
    }

    func testWirePayloadPreservesExplicitZeroAndUnicode() throws {
        let entry = draft(sleep: 0, anxiety: 1, safety: 0, notes: "Test 🌙")
        let data = try JSONEncoder().encode(entry.makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(fields as NSDictionary, [
            "entry_date": "2026-12-25", "mood_score": 7, "sleep_hours": 0,
            "anxiety_score": 1, "suicidal_ideation": 0, "notes": "Test 🌙"
        ] as NSDictionary)
        XCTAssertEqual(try JSONDecoder().decode(DailyEntryDraft.self, from: data), entry)
    }

    func testSkippedResponsesAreAbsent() throws {
        let data = try JSONEncoder().encode(draft().makeRequest())
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), ["entry_date", "mood_score"])
    }

    func testDraftValidationMatchesPersistedPrecisionAndServerLimits() throws {
        let note = String(repeating: "🌙", count: 500)
        XCTAssertNoThrow(try draft(sleep: 7.75, anxiety: 10, safety: 3, notes: note).makeRequest())
        XCTAssertThrowsError(try draft(notes: note + "x").makeRequest())
        XCTAssertThrowsError(try draft(anxiety: 0).makeRequest())
        XCTAssertThrowsError(try draft(safety: 4).makeRequest())
        XCTAssertThrowsError(try draft(sleep: 7.9).makeRequest())
    }

    func testLookupUsesDeviceCalendarDayEvenAcrossUTCYearBoundary() throws {
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2027-01-01T02:00:00Z"))
        let west = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let east = try XCTUnwrap(TimeZone(identifier: "Asia/Tokyo"))
        XCTAssertEqual(APIClient.entryLookupPath(at: now, timeZone: west), "/api/v1/daily-entries/date/2026-12-31")
        XCTAssertEqual(APIClient.entryLookupPath(at: now, timeZone: east), "/api/v1/daily-entries/today")
        XCTAssertEqual(APIClient.entryLookupPath(at: now.addingTimeInterval(-4 * 3600), timeZone: east),
                       "/api/v1/daily-entries/date/2027-01-01")
    }

    func testDateRedirectDetailDecodesAsDailySummary() throws {
        let data = Data(#"{"id":"demo","entry_date":"2026-12-25","mood":9,"submitted_at":"2026-12-26T01:10:00Z","sleep_hours":7,"triggers":[]}"#.utf8)
        let summary = try JSONDecoder().decode(DailyEntrySummary.self, from: data)
        XCTAssertEqual(summary.entryDate, "2026-12-25")
        XCTAssertEqual(summary.mood, 9)
        XCTAssertTrue(summary.isSubmitted)
    }
}
