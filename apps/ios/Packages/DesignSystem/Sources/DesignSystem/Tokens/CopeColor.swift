import SwiftUI

/// Warm paper and navy ink in daylight, with a blue night palette for low light.
public enum CopeColor {
    private static let sapphire = Color(hex: 0x245DA8)
    private static let midnight = Color(hex: 0x0D192D)

    // MARK: Surfaces
    public static let canvas    = Color(light: Color(hex: 0xFAF8F2), dark: midnight)
    public static let surface   = Color(light: Color(hex: 0xFFFFFF), dark: Color(hex: 0x142640))
    public static let surface2  = Color(light: Color(hex: 0xF0F5FC), dark: Color(hex: 0x1B3050))
    public static let surface3  = Color(light: Color(hex: 0xE3EBF6), dark: Color(hex: 0x243D5E))

    // MARK: Ink
    public static let ink  = Color(light: Color(hex: 0x142E50), dark: Color(hex: 0xF1F6FF))
    public static let ink2 = Color(light: Color(hex: 0x405674), dark: Color(hex: 0xBED0EA))
    public static let ink3 = Color(light: Color(hex: 0x52657E), dark: Color(hex: 0xAABFD9))

    // MARK: Hairlines
    public static let line  = Color(light: Color(hex: 0x142E50, alpha: 0.10), dark: Color(hex: 0xFFFFFF, alpha: 0.10))
    public static let line2 = Color(light: Color(hex: 0x142E50, alpha: 0.05), dark: Color(hex: 0xFFFFFF, alpha: 0.05))

    // MARK: Blue
    public static let brand     = Color(light: sapphire, dark: Color(hex: 0x8AC1FF))
    public static let brandDeep = Color(light: Color(hex: 0x1D539B), dark: Color(hex: 0xA2CFFF))
    public static let brandSoft = Color(light: Color(hex: 0xE1EEFF), dark: Color(hex: 0x213C60))
    public static let brandInk  = Color(light: Color(hex: 0x174C90), dark: Color(hex: 0xB0D5FF))
    /// Foreground for a solid brand or brandInk fill, which becomes pale at night.
    public static let onBrand   = Color(light: .white, dark: midnight)
    /// The mood scale has the same ten midtone fills in both appearances.
    static let onMood = midnight

    /// Medium blue keeps the white switch thumb and the surrounding surface distinct.
    public static let switchTrack = Color(light: sapphire, dark: Color(hex: 0x488AD2))

    // These fills always carry white text, including over illustrations.
    public static let actionStart = Color(hex: 0x2866B5)
    public static let actionEnd = Color(hex: 0x174486)
    public static let photoControl = Color(hex: 0x153968)

    // MARK: Clay (warm accent)
    public static let clay     = Color(light: Color(hex: 0xD68A68), dark: Color(hex: 0xE09E7F))
    public static let claySoft = Color(light: Color(hex: 0xF9E6D6), dark: Color(hex: 0xE09E7F, alpha: 0.16))
    /// Darker clay behind the safety-plan button's white label.
    static let crisisStart = Color(hex: 0xAD573A)
    public static let clayDeep = Color(hex: 0x91472F)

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
