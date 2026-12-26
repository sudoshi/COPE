import XCTest
@testable import COPE

final class SanctuaryTests: XCTestCase {
    func testThreeCompleteBoxesAndGentleReturn() {
        let breath = Sanctuary.breath
        for base in [0, 16, 32] {
            let cycle = (base..<(base + 16)).compactMap { breath.cue(second: $0) }
            XCTAssertEqual(cycle, ["Breathe in", "Hold gently", "Breathe out", "Rest"].flatMap { Array(repeating: $0, count: 4) })
        }
        XCTAssertEqual(breath.cue(second: 48), "Return to your usual breathing.")
        XCTAssertNotNil(breath.cue(second: 59))
        XCTAssertNil(breath.cue(second: 60))
    }

    func testGroundingPacesFiveSensesForOneMinute() {
        let steps = (0..<60).filter { Sanctuary.ground.pulse(second: $0, reduced: false) }
        XCTAssertEqual(steps, [0, 20, 36, 48, 56])
        XCTAssertEqual(Set(steps.compactMap { Sanctuary.ground.cue(second: $0) }).count, 5)
        XCTAssertNil(Sanctuary.ground.cue(second: 60))
    }

    func testReducedMotionHasNoPulseOrAnimatedDiameter() {
        for tool in Sanctuary.allCases {
            for second in 0...60 {
                XCTAssertFalse(tool.pulse(second: second, reduced: true))
                XCTAssertEqual(tool.diameter(second: second, reduced: true), 116)
            }
        }
    }

    func testRecommendationsAreOptionalAndAllChoicesRemainAvailable() {
        for mask in 0..<8 {
            let options = Sanctuary.order(highAnxiety: mask & 1 != 0, lowMood: mask & 2 != 0, protectSleep: mask & 4 != 0)
            XCTAssertEqual(options.count, 4)
            XCTAssertEqual(Set(options), Set(Sanctuary.allCases))
            if mask == 2 { XCTAssertEqual(options.first, .anchor) }
            if mask == 4 { XCTAssertEqual(options.first, .sleep) }
        }
    }
}
