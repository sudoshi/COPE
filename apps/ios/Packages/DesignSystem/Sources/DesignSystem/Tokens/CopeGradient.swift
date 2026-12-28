import SwiftUI

/// Brand gradients (build bible §3.1).
public enum CopeGradient {
    /// Blue gradient for primary actions, including the central check-in button.
    public static var primary: LinearGradient {
        LinearGradient(
            // White foreground labels need a dark fill in both appearances.
            colors: [CopeColor.actionStart, CopeColor.actionEnd],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    /// Crisis (988) gradient — warm clay, never an alarming red.
    public static var crisis: LinearGradient {
        LinearGradient(
            colors: [CopeColor.crisisStart, CopeColor.clayDeep],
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
