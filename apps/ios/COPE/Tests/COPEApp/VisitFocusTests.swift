import XCTest
@testable import COPE

final class VisitFocusTests: XCTestCase {
    func testNoTakeawayAndNoFalseAttribution() throws {
        let data = Data(#"{"success":true,"data":{"takeaway":null}}"#.utf8)
        XCTAssertNil(try APIClient.liveValue(data, as: VisitFocus.Response.self).takeaway)
        let missingName = VisitFocus(id: UUID(), text: "Welcome", clinician_display: "  ", created_at: "2026-12-27T12:11:12Z")
        XCTAssertTrue(missingName.presentable)
        XCTAssertEqual(missingName.author, "Your care team")
    }

    func testWrapsOnlyDatedNonemptyTakeawaysFromASuccessfulResponse() throws {
        let source = #"{"success":true,"data":{"takeaway":{"id":"b0c4d730-acec-42e1-b66c-dad7daa08867","text":"A quiet morning","clinician_display":"Alex Chen","created_at":"2026-12-27T12:11:12.000Z"}}}"#
        let item = try XCTUnwrap(APIClient.liveValue(Data(source.utf8), as: VisitFocus.Response.self).takeaway)
        XCTAssertEqual(item.author, "Alex Chen")
        XCTAssertTrue(item.presentable)
        XCTAssertThrowsError(try APIClient.liveValue(Data(source.replacingOccurrences(of: "true", with: "false").utf8),
                                                    as: VisitFocus.Response.self))
        for (text, stamp) in [("  ", item.created_at), (String(repeating: "a", count: 281), item.created_at), ("Hi", "invalid")] {
            XCTAssertFalse(VisitFocus(id: item.id, text: text, clinician_display: nil, created_at: stamp).presentable)
        }
    }
}
