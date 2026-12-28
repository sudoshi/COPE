import SwiftUI
import XCTest
@testable import DesignSystem

final class DesignSystemTests: XCTestCase {
    private func luminance(_ color: Color, in environment: EnvironmentValues) -> Double {
        let rgb = color.resolve(in: environment)
        XCTAssertEqual(rgb.opacity, 1, accuracy: 0.001)
        return 0.2126 * Double(rgb.linearRed)
             + 0.7152 * Double(rgb.linearGreen)
             + 0.0722 * Double(rgb.linearBlue)
    }

    private func contrast(_ foreground: Color, _ background: Color, in environment: EnvironmentValues) -> Double {
        let a = luminance(foreground, in: environment)
        let b = luminance(background, in: environment)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }

    func testTextAndLabeledDataMarksHaveContrastInBothAppearances() {
        for scheme in [ColorScheme.light, .dark] {
            var environment = EnvironmentValues()
            environment.colorScheme = scheme
            let foregrounds: [(String, Color)] = [
                ("ink", CopeColor.ink), ("ink2", CopeColor.ink2), ("ink3", CopeColor.ink3),
                ("brand", CopeColor.brand), ("brandDeep", CopeColor.brandDeep), ("brandInk", CopeColor.brandInk),
                ("sleep", CopeColor.sleepMark), ("anxiety", CopeColor.anxietyMark)
            ]
            for background in [CopeColor.surface, CopeColor.canvas] {
                // Guard against resolving the same colors for both modes.
                XCTAssertEqual(luminance(background, in: environment) > 0.5, scheme == .light)
                for (name, color) in foregrounds {
                    XCTAssertGreaterThanOrEqual(contrast(color, background, in: environment), 4.5,
                                                 "\(name) in \(scheme) on \(background)")
                }
            }
        }
    }

    func testPrimaryActionsStayBlueAndReadableDayAndNight() {
        for scheme in [ColorScheme.light, .dark] {
            var environment = EnvironmentValues()
            environment.colorScheme = scheme

            let whiteLabelFills = [CopeColor.actionStart, CopeColor.actionEnd, CopeColor.photoControl]
            let adaptiveFills = [CopeColor.brand, CopeColor.brandInk]
            for fill in whiteLabelFills + adaptiveFills + [CopeColor.switchTrack, CopeColor.brandDeep] {
                let rgb = fill.resolve(in: environment)
                XCTAssertGreaterThan(rgb.blue, rgb.green + 0.08, "\(fill) in \(scheme)")
                XCTAssertGreaterThan(rgb.green, rgb.red, "\(fill) in \(scheme)")
            }
            for fill in whiteLabelFills + [CopeColor.crisisStart, CopeColor.clayDeep] {
                XCTAssertGreaterThanOrEqual(contrast(.white, fill, in: environment), 4.5, "\(fill) in \(scheme)")
            }
            for fill in adaptiveFills {
                XCTAssertGreaterThanOrEqual(contrast(CopeColor.onBrand, fill, in: environment), 4.5, "Selection in \(scheme)")
                XCTAssertGreaterThanOrEqual(contrast(CopeColor.brandSoft, fill, in: environment), 4.5, "Tinted card in \(scheme)")
            }
            for surround in [Color.white, CopeColor.canvas, CopeColor.surface, CopeColor.surface3] {
                XCTAssertGreaterThanOrEqual(contrast(CopeColor.switchTrack, surround, in: environment), 3, "Switch in \(scheme)")
            }
        }
    }

    func testMoodDialNumberIsLegibleAtEveryScore() {
        let environment = EnvironmentValues()
        for (index, color) in CopeMood.colors.enumerated() {
            XCTAssertGreaterThanOrEqual(contrast(CopeColor.onMood, color, in: environment), 4.5,
                                         "Mood dial at \(index + 1)")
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
