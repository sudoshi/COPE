import SwiftUI
import DesignSystem

public extension EnvironmentValues {
    @Entry var revealCareDetails: (@MainActor () -> Void)? = nil
}

/// Public support also works without an authenticated session.
public struct CareView: View {
    private let messages: (() -> AnyView)?
    @Environment(\.personalSafetyPlan) private var personalPlan
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showPlan = false

    public init(messages: (() -> AnyView)? = nil) { self.messages = messages }

    public var body: some View {
        ScrollViewReader { proxy in
            page
                .environment(\.revealCareDetails, {
                    // Reveal the expanded text and its collapse control together,
                    // even with large type or a short viewport above the tab bar.
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                        proxy.scrollTo("care.details", anchor: .top)
                    }
                })
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                // When embedded in an assessment or account recovery, the parent
                // already provides the heading and screen margins.
                if messages != nil {
                    CopePageHeading(section: "Care", title: "Reach out")
                }
                CrisisResources()
                if personalPlan != nil {
                    Button { showPlan = true } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "shield.lefthalf.filled")
                                .font(.title3)
                                .accessibilityHidden(true)
                            Text("My safety plan")
                                .font(CopeFont.bodyStrong)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.forward")
                                .font(.footnote.bold())
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(CopeColor.brandInk)
                        .padding(.vertical, 12)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 56)
                        .background(CopeColor.brandSoft, in: RoundedRectangle(cornerRadius: CopeRadius.button))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("care.plan")
                }
                if let messages {
                    Divider().padding(.vertical, 4)
                    messages()
                        .font(CopeFont.body)
                        .privacySensitive()
                        .id("care.details")
                }
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, messages == nil ? 0 : CopeSpacing.screenH)
            .padding(.top, messages == nil ? 0 : 16)
            .padding(.bottom, 32)
        }
        .scrollBounceBehavior(.basedOnSize)
        .copeFullCover(isPresented: $showPlan) { SafetyPlanView(startWithPlan: true) }
    }
}
