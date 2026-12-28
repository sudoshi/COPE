import SwiftUI
import DesignSystem

public struct WelcomeView: View {
    @Environment(\.dynamicTypeSize) private var type
    @State private var support = false
    @State private var pause = false

    private let onGetStarted: () -> Void
    private let onSignIn: () -> Void

    public init(onGetStarted: @escaping () -> Void, onSignIn: @escaping () -> Void) {
        self.onGetStarted = onGetStarted
        self.onSignIn = onSignIn
    }

    public var body: some View {
        GeometryReader { bounds in
            let inset = bounds.safeAreaInsets.top
            let height = type.isAccessibilitySize ? 130 : min(420, max(210, bounds.size.height * (bounds.size.height < 700 ? 0.37 : 0.42)))
            ScrollView {
                VStack(spacing: 0) {
                    LakeMasthead(inset: inset, height: height, supportID: "welcome.support") {
                        support = true
                    }
                    VStack(spacing: bounds.size.height < 700 ? 14 : 20) {
                        Spacer(minLength: 2)
                        Text("Come as you are.")
                            .font(CopeFont.fraunces(34, .semibold, relativeTo: .largeTitle))
                            .foregroundStyle(CopeColor.ink)
                            .accessibilityAddTraits(.isHeader)
                        Text("Take a moment here, even without an account. Sign in to check in or write about your day.")
                            .font(CopeFont.body)
                            .foregroundStyle(CopeColor.ink2)
                            .lineSpacing(3)
                            .padding(.horizontal, 5)
                            .fixedSize(horizontal: false, vertical: true)
                        VStack(spacing: 10) {
                            Button { pause = true } label: {
                                Label("Take a pause", systemImage: "water.waves")
                            }
                            .buttonStyle(.copePrimary)
                            .accessibilityIdentifier("welcome.pause")
                            Button("I already have an account", action: onSignIn)
                                .buttonStyle(.copeSecondary)
                            Button("Use an invite code", action: onGetStarted)
                                .accessibilityIdentifier("welcome.invite")
                                .font(CopeFont.bodyStrong)
                                .frame(minHeight: 44)
                        }
                        .tint(CopeColor.brandInk)
                        Spacer(minLength: 0)
                        Text("Beta · Use fictional information only.\nNo one monitors COPE for emergencies.")
                            .font(CopeFont.caption)
                            .foregroundStyle(CopeColor.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("welcome.beta-notice")
                    }
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 26)
                    .padding(.bottom, 12)
                    .frame(maxWidth: 520, minHeight: bounds.size.height - height + 22)
                    .frame(maxWidth: .infinity)
                    .background(CopeColor.canvas, in: RoundedRectangle(cornerRadius: 30, style: .continuous))
                    .padding(.top, -22)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .ignoresSafeArea(edges: .top)
            .landscapeStatusBar(height: inset)
        }
        .background(CopeColor.canvas.ignoresSafeArea())
        .copeFullCover(isPresented: $support) { SafetyPlanView() }
        .copeFullCover(isPresented: $pause) { PauseView() }
    }

}

#if DEBUG
#Preview("First run") { WelcomeView(onGetStarted: {}, onSignIn: {}) }
#endif

/// Small solid surfaces keep type readable across both prints, including Reduce Transparency.
struct COPEWordmark: View {
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "sun.horizon.fill")
                .symbolRenderingMode(.palette)
                .foregroundStyle(CopeColor.brandInk, Color(light: Color(hex: 0xB34E25), dark: Color(hex: 0xFFC28D)))
                .font(.system(size: 22, weight: .medium))
                .accessibilityHidden(true)
            Text("COPE")
                .font(CopeFont.fraunces(22, .semibold, relativeTo: .headline))
                .tracking(1.2)
                .foregroundStyle(CopeColor.ink)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
}

public struct CrisisButton: View {
    private let action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(action: @escaping () -> Void) { self.action = action }

    public var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if !typeSize.isAccessibilitySize { Image(systemName: "lifepreserver").accessibilityHidden(true) }
                Text("Crisis support").fixedSize(horizontal: false, vertical: true)
            }
            .font(CopeFont.figtree(15, .semibold, relativeTo: .callout))
            .foregroundStyle(CopeColor.ink)
            .padding(.horizontal, 14)
            .padding(.vertical, typeSize.isAccessibilitySize ? 8 : 0)
            .frame(minHeight: CopeLayout.minTarget)
            .background(CopeColor.canvas, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(CopeColor.line))
        }
        .buttonStyle(.plain)
    }
}
