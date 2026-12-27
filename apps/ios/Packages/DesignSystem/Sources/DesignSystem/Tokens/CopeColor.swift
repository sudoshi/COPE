import SwiftUI

/// Semantic color palette, resolved per color scheme.
///
/// Warm paper, deep evergreen ink, sea glass and a small accent of apricot.
public enum CopeColor {
    // MARK: Surfaces
    public static let canvas    = Color(light: Color(hex: 0xFAF8F2), dark: Color(hex: 0x0E2023))
    public static let surface   = Color(light: Color(hex: 0xFFFFFF), dark: Color(hex: 0x172F31))
    public static let surface2  = Color(light: Color(hex: 0xF4F2E9), dark: Color(hex: 0x1C373A))
    public static let surface3  = Color(light: Color(hex: 0xEBEDE4), dark: Color(hex: 0x284347))

    // MARK: Ink (text)
    public static let ink  = Color(light: Color(hex: 0x153736), dark: Color(hex: 0xF1F5EB))
    public static let ink2 = Color(light: Color(hex: 0x495F5C), dark: Color(hex: 0xB5CBC6))
    public static let ink3 = Color(light: Color(hex: 0x586C68), dark: Color(hex: 0xA8BFBB))

    // MARK: Hairlines
    public static let line  = Color(light: Color(hex: 0x153736, alpha: 0.09), dark: Color(hex: 0xFFFFFF, alpha: 0.10))
    public static let line2 = Color(light: Color(hex: 0x153736, alpha: 0.05), dark: Color(hex: 0xFFFFFF, alpha: 0.05))

    // MARK: Teal (primary)
    public static let teal     = Color(light: Color(hex: 0x206E65), dark: Color(hex: 0x78D2C1))
    public static let tealDeep = Color(light: Color(hex: 0x145D56), dark: Color(hex: 0x98E0D0))
    public static let tealSoft = Color(light: Color(hex: 0xDDEEE6), dark: Color(hex: 0x78D2C1, alpha: 0.15))
    public static let tealInk  = Color(light: Color(hex: 0x155A50), dark: Color(hex: 0x9BE6D4))

    // MARK: Clay (warm accent)
    public static let clay     = Color(light: Color(hex: 0xD68A68), dark: Color(hex: 0xE09E7F))
    public static let claySoft = Color(light: Color(hex: 0xF9E6D6), dark: Color(hex: 0xE09E7F, alpha: 0.16))
    /// Deep clay used only as the second stop of the crisis (988) gradient.
    public static let clayDeep = Color(hex: 0xC06A4B)

    // Opaque data marks. Decorative tints can disappear on a white chart.
    public static let sleepMark = Color(light: Color(hex: 0xA75835), dark: Color(hex: 0xF5B28B))
    public static let anxietyMark = Color(light: Color(hex: 0x705184), dark: Color(hex: 0xD4B0DF))

    // MARK: Amber
    public static let amber = Color(light: Color(hex: 0xE3A93F), dark: Color(hex: 0xE9B95A))

    // MARK: Semantic aliases
    /// Background of the whole screen.
    public static let background = canvas
    /// Primary text.
    public static let textPrimary = ink
    /// Secondary text.
    public static let textSecondary = ink2
    /// Tertiary / placeholder text.
    public static let textTertiary = ink3
}
