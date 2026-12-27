import XCTest
@testable import FeatureToday

final class PauseViewTests: XCTestCase {
    func testEverySenseCanBeReachedDirectlyAndTraversedInEitherDirection() {
        XCTAssertEqual(PauseSense.allCases, [.touch, .look, .listen])
        XCTAssertNil(PauseSense.touch.previous)
        XCTAssertNil(PauseSense.listen.next)
        for (from, to) in zip(PauseSense.allCases, PauseSense.allCases.dropFirst()) {
            XCTAssertEqual(from.next, to)
            XCTAssertEqual(to.previous, from)
        }
    }

    func testSenseChoicesOfferDistinctTextAndExamplesWithoutRelyingOnIcons() {
        let senses = PauseSense.allCases
        XCTAssertEqual(Set(senses.map(\.label)).count, senses.count)
        XCTAssertEqual(Set(senses.map(\.prompt)).count, senses.count)
        XCTAssertTrue(senses.allSatisfy { !$0.example.isEmpty && !$0.prompt.isEmpty && !$0.label.isEmpty })
    }
}
