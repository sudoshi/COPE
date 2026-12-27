import SwiftUI
import DesignSystem

/// The older app-level forms use the same appearance-aware palette as FeatureToday.
enum CopeColor {
    static let background = DesignSystem.CopeColor.canvas
    static let surface = DesignSystem.CopeColor.surface
    static let surfaceElevated = DesignSystem.CopeColor.surface2
    static let border = DesignSystem.CopeColor.line
    static let primary = DesignSystem.CopeColor.teal
    static let primaryDark = DesignSystem.CopeColor.tealDeep
    static let text = DesignSystem.CopeColor.ink
    static let textMuted = DesignSystem.CopeColor.ink2
    static let danger = Color(light: Color(hex: 0x9E3F30), dark: Color(hex: 0xFFA896))
    static let success = DesignSystem.CopeColor.tealInk
    static let warning = Color(light: Color(hex: 0x885019), dark: Color(hex: 0xFFC474))
}
