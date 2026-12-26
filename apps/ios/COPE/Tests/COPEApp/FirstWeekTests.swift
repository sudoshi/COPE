import XCTest
@testable import COPE

final class FirstWeekTests: XCTestCase {
    func testLocalCalendarAndDismissal() throws {
        let zone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let formatter = ISO8601DateFormatter()
        let start = try XCTUnwrap(formatter.date(from: "2026-03-08T04:59:00Z"))
        var week = FirstWeek(started: start)
        XCTAssertEqual(week.day(at: start, zone: zone), 1)
        XCTAssertEqual(week.day(at: start.addingTimeInterval(120), zone: zone), 2)
        week.dismissed.insert(2)
        XCTAssertNil(week.day(at: start.addingTimeInterval(120), zone: zone))
        XCTAssertEqual(week.day(at: start.addingTimeInterval(86400), zone: zone), 3)
        XCTAssertNil(week.day(at: start.addingTimeInterval(7 * 86400), zone: zone))
    }

    func testOnlyCurrentUnambiguousConsentPasses() {
        let now = Date()
        func record(_ granted: Bool, _ age: Double, revoked: Date? = nil, expires: Date? = nil) -> ConsentRecord {
            ConsentRecord(response: .init(id: UUID(), consentType: .termsOfService, granted: granted,
                grantedAt: now.addingTimeInterval(-age), expiresAt: expires, revokedAt: revoked))
        }
        let grant = record(true, 10)
        XCTAssertTrue(ConsentRecord.activeTypes([grant], now: now).contains(.termsOfService))
        for invalid in [record(false, 1), record(false, 10), record(true, 1, revoked: now),
                        record(true, 1, expires: now), record(true, -10)] {
            XCTAssertTrue(ConsentRecord.activeTypes([invalid, grant], now: now).isEmpty)
        }
    }
}
