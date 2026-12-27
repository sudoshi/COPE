import SwiftUI

/// Brand gradients (build bible §3.1).
public enum CopeGradient {
    /// Primary CTA / hero / FAB gradient (≈150°, teal → tealDeep).
    public static var primary: LinearGradient {
        LinearGradient(
            // White foreground labels need a dark fill in both appearances.
            colors: [Color(hex: 0x1F685E), Color(hex: 0x124C48)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    /// Crisis (988) gradient — warm clay, never an alarming red.
    public static var crisis: LinearGradient {
        LinearGradient(
            colors: [Color(hex: 0xAD573A), Color(hex: 0x91472F)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    /// Tinted feature-card wash: a soft tint fading into the surface.
    public static func feature(_ tint: Color) -> LinearGradient {
        LinearGradient(
            colors: [tint, CopeColor.surface],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }
}
