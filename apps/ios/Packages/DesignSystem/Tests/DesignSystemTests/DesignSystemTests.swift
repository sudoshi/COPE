import SwiftUI
import XCTest
@testable import DesignSystem

final class DesignSystemTests: XCTestCase {
    func testTextAndLabeledDataMarksHaveContrastInBothAppearances() {
        for scheme in [ColorScheme.light, .dark] {
            var environment = EnvironmentValues()
            environment.colorScheme = scheme
            func luminance(_ color: Color) -> Double {
                let rgb = color.resolve(in: environment)
                XCTAssertEqual(rgb.opacity, 1, accuracy: 0.001)
                return 0.2126 * Double(rgb.linearRed)
                     + 0.7152 * Double(rgb.linearGreen)
                     + 0.0722 * Double(rgb.linearBlue)
            }

            let foregrounds: [(String, Color)] = [
                ("ink", CopeColor.ink), ("ink2", CopeColor.ink2), ("ink3", CopeColor.ink3),
                ("teal", CopeColor.teal), ("tealInk", CopeColor.tealInk),
                ("sleep", CopeColor.sleepMark), ("anxiety", CopeColor.anxietyMark)
            ]
            for background in [CopeColor.surface, CopeColor.canvas] {
                let base = luminance(background)
                // Guard against resolving the same colors for both modes.
                XCTAssertEqual(base > 0.5, scheme == .light)
                for (name, color) in foregrounds {
                    let ink = luminance(color)
                    let contrast = (max(base, ink) + 0.05) / (min(base, ink) + 0.05)
                    XCTAssertGreaterThanOrEqual(contrast, 4.5, "\(name) in \(scheme) on \(background)")
                }
            }
        }
    }

    func testMoodScaleHasTenStops() {
        XCTAssertEqual(CopeMood.colors.count, 10)
        XCTAssertEqual(CopeMood.words.count, 10)
    }

    func testMoodLookupClampsOutOfRange() {
        // Values outside 1...10 clamp to the ends rather than crashing.
        XCTAssertEqual(CopeMood.word(for: 0), CopeMood.words.first)
        XCTAssertEqual(CopeMood.word(for: 99), CopeMood.words.last)
    }
}
