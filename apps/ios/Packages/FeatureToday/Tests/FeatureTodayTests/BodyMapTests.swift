import XCTest
@testable import FeatureToday

final class BodyMapTests: XCTestCase {
    // Reference coordinates run from the centerline to either side of the figure.
    private func hit(_ x: CGFloat, _ y: CGFloat) -> String? {
        let point = CGPoint(x: x + 250, y: y)
        return BodyFigure.region(at: point, in: CGSize(width: 500, height: 800))
    }

    @MainActor
    func testEveryDrawnRegionMatchesAnAccessibleCheckInChoice() async {
        let areas = [hit(0, 57), hit(0, 184), hit(0, 295), hit(120, 302), hit(44, 589)]
        XCTAssertEqual(areas.compactMap { $0 }, CheckInViewModel.bodyOrder)
        XCTAssertEqual(hit(0, 115), "head")
        XCTAssertEqual(hit(0, 230), "chest")
        XCTAssertEqual(hit(0, 240), "stomach")
        XCTAssertEqual(hit(0, 336), "stomach")
        XCTAssertEqual(hit(0, 359), "legs")
    }

    func testPairedLimbsSelectOneSharedRegionOnEitherSide() {
        for sign in [CGFloat(-1), CGFloat(1)] {
            // Sleeve, upper arm, elbow, wrist, palm, extended finger.
            for (x, y) in [(90, 180), (99, 239), (111, 278), (151, 375), (155, 400), (178, 449)] {
                XCTAssertEqual(hit(CGFloat(x) * sign, CGFloat(y)), "arms")
            }
            // Thigh, knee, calf, ankle, toes.
            for (x, y) in [(45, 488), (45, 571), (49, 639), (52, 736), (64, 779)] {
                XCTAssertEqual(hit(CGFloat(x) * sign, CGFloat(y)), "legs")
            }
        }
    }

    func testFingerSizedTargetsAtActualDisplayScaleLeaveWhitespaceInert() {
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 110, y: 26)), "head")
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 132, y: 26)), "head")
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 145, y: 132)), "stomach")
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 150, y: 132)), "arms")
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 184, y: 132)), "arms")
        XCTAssertEqual(BodyFigure.region(at: CGPoint(x: 132, y: 132)), "stomach")
        XCTAssertNil(BodyFigure.region(at: CGPoint(x: 6, y: 14)))
        XCTAssertNil(BodyFigure.region(at: CGPoint(x: 204, y: 298)))
        XCTAssertNil(BodyFigure.region(at: CGPoint(x: -1, y: 120)))
        XCTAssertNil(BodyFigure.region(at: .zero, in: .zero))
    }
}
