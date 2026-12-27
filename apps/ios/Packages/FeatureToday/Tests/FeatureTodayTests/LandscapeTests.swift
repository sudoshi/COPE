import XCTest
@testable import FeatureToday

final class LandscapeTests: XCTestCase {
    func testLocalAppearancesAreUniqueAndPackaged() throws {
        let urls = try Landscape.bundled.flatMap { item in
            try [true, false].map { dark in
                let url = try XCTUnwrap(item.file(dark: dark))
                XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
                return url
            }
        }
        XCTAssertEqual(urls.count, 10)
        XCTAssertEqual(Set(urls).count, urls.count)
    }

    func testTheSameSceneLastsOvernightAndChangesOnReturnInNewTimeBlock() throws {
        let zone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        for count in 5...17 {
            let scenes = makeScenes(count)
            func scene(day: Int = 31, hour: Int, pin: String? = nil) throws -> Landscape {
                let date = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: day, hour: hour)))
                return Landscape.selection(in: scenes, pinned: pin, at: date, zone: zone)
            }
            XCTAssertEqual(try scene(hour: 22), try scene(day: 32, hour: 5))
            XCTAssertNotEqual(try scene(hour: 22), try scene(day: 32, hour: 6))
            XCTAssertEqual(try scene(hour: 6), try scene(hour: 13))
            XCTAssertNotEqual(try scene(hour: 13), try scene(hour: 14))
            let views = try (1...count).map { try scene(day: $0, hour: 10) }
            XCTAssertEqual(Set(views.map(\.id)).count, count)
            XCTAssertEqual(try scene(hour: 11, pin: "0"), try scene(hour: 18, pin: "0"))
            XCTAssertEqual(try scene(hour: 11, pin: "missing"), try scene(hour: 11))
        }
    }

    func testNoExternalImageURLCanReachRendering() {
        let item = makeScenes(1)[0]
        XCTAssertNil(item.file(dark: true))
        XCTAssertNil(item.file(dark: false))
        XCTAssertEqual(Landscape.selection(in: [], pinned: "none", at: .now, zone: .gmt), .lake)
    }

    private func makeScenes(_ count: Int) -> [Landscape] {
        (0..<count).map {
            .init(id: String($0), title: "Local picture", description: "", credit: "", license: "",
                  day: nil, night: URL(string: "https://example.invalid/test.jpg"))
        }
    }
}
