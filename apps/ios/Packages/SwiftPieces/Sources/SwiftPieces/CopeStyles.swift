#if os(iOS)
import SwiftUI
import DesignSystem

// COPE's palette applied to the fetched SwiftPieces components, so call sites
// write `style: .cope` and never see the library's default black and red.

private enum Palette {
    /// Fill behind white text. The brand teal is too light for that in either theme.
    static let action = Color(light: Color(hex: 0x1F6F64), dark: Color(hex: 0x2F7F73))
    static let error = Color(light: Color(hex: 0xB3402A), dark: Color(hex: 0xE09E7F))
}

public extension CommitButton.Style {
    static let cope = CommitButton.Style(
        fill: Palette.action, ink: .white,
        successFill: Palette.action, errorFill: Palette.error,
        disabledFill: CopeColor.surface3, disabledInk: CopeColor.ink2,
        font: CopeFont.buttonLabel, arc: CopeColor.teal
    )
}

/// A COPE button whose state is owned elsewhere: it spins while `isLoading` and is
/// inert while `isDisabled`. Callers keep showing their own errors.
public struct CopeCommitButton: View {
    private let title: String
    private let wanted: CommitButton.Phase
    private let action: () -> Void
    /// Always starts idle and follows `wanted` from there. CommitButton created
    /// mid-load can miss the change back to idle and animate forever.
    @State private var phase = CommitButton.Phase.idle

    public init(_ title: String, isLoading: Bool, isDisabled: Bool = false, action: @escaping () -> Void) {
        self.title = title
        wanted = isLoading ? .loading : isDisabled ? .disabled : .idle
        self.action = action
    }

    public var body: some View {
        CommitButton(title, phase: $phase, style: .cope, action: action)
            .disabled(wanted != .idle)
            .onChange(of: wanted, initial: true) { _, new in phase = new }
    }
}

public extension View {
    /// A success toast that never takes touches from the screen under it while hidden.
    func copeSuccessToast(isPresented: Binding<Bool>, message: String, detail: String) -> some View {
        overlay {
            Color.clear
                .toast(isPresented: isPresented, message: message, detail: detail,
                       style: .success, duration: 4, appearance: .cope)
                .allowsHitTesting(isPresented.wrappedValue)
        }
    }
}

public extension StepTrail.Style {
    static let cope = StepTrail.Style(
        accent: Palette.action, accentInk: .white,
        label: CopeColor.ink, secondaryLabel: CopeColor.ink2
    )
}

public extension OdometerStyle {
    static let cope = OdometerStyle(
        up: CopeColor.tealSoft, down: CopeColor.surface3,
        ink: CopeColor.ink, muted: CopeColor.ink2, symbol: nil
    )
}

public extension Toast.Appearance {
    static let cope = Toast.Appearance(
        surface: CopeColor.surface, label: CopeColor.ink, secondaryLabel: CopeColor.ink2,
        ink: .white, success: Palette.action, error: Palette.error,
        timer: CopeColor.teal, cornerRadius: CopeRadius.cardLarge
    )
}

public extension SkeletonLoader.Style {
    static let cope = SkeletonLoader.Style(
        fill: CopeColor.surface3, highlight: CopeColor.surface, opaqueFill: CopeColor.surface3
    )
}

public extension OutcomeScreen.Style {
    static let cope = OutcomeScreen.Style(
        success: CopeColor.tealSoft, failure: CopeColor.claySoft, empty: CopeColor.surface3,
        ink: CopeColor.ink, signal: Palette.action, signalInk: .white,
        text: CopeColor.ink, muted: CopeColor.ink2, highlight: CopeColor.teal
    )
}

public extension ScrubChartStyle {
    static let cope = ScrubChartStyle(
        line: CopeColor.teal, accent: CopeColor.clay,
        up: CopeColor.surface3, down: CopeColor.surface3,
        ink: CopeColor.ink, muted: CopeColor.ink2, band: CopeColor.tealSoft,
        ground: CopeColor.surface, numeralSize: 30
    )
}

public extension ExpandableText.Style {
    static let cope = ExpandableText.Style(link: CopeColor.tealInk)
}

public enum SwiftPiecesNotice {
    /// Licence text bundled with the fetched components.
    public static let text: String = Bundle.module.url(forResource: "LICENSE", withExtension: nil)
        .flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "SwiftPieces © 2026 Saivion Hayes"
}
#endif
