import SwiftUI
import DesignSystem

/// The older app-level forms use the same appearance-aware palette as FeatureToday.
enum CopeColor {
    static let background = DesignSystem.CopeColor.canvas
    static let surface = DesignSystem.CopeColor.surface
    static let surfaceElevated = DesignSystem.CopeColor.surface2
    static let border = DesignSystem.CopeColor.line
    static let primary = DesignSystem.CopeColor.brand
    static let actionFill = DesignSystem.CopeColor.actionStart
    static let onPrimary = DesignSystem.CopeColor.onBrand
    static let primaryDark = DesignSystem.CopeColor.brandDeep
    static let text = DesignSystem.CopeColor.ink
    static let textMuted = DesignSystem.CopeColor.ink2
    static let danger = Color(light: Color(hex: 0x9E3F30), dark: Color(hex: 0xFFA896))
    static let success = Color(light: Color(hex: 0x155A50), dark: Color(hex: 0x9BE6D4))
    static let warning = Color(light: Color(hex: 0x885019), dark: Color(hex: 0xFFC474))
}

extension Toggle {
    /// A Form can replace inherited styles. Keep the native switch track
    /// distinct from the pale blue used for links in dark mode.
    @MainActor
    func copeSwitch() -> some View {
        toggleStyle(.switch)
            .tint(DesignSystem.CopeColor.switchTrack)
    }
}
