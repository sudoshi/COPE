import SwiftUI
import DesignSystem

public extension EnvironmentValues {
    @Entry var personalSafetyPlan: (@MainActor @Sendable () -> AnyView)? = nil
}

public struct SafetyPlanView: View {
    @Environment(\.personalSafetyPlan) private var personalPlan
    @Environment(\.dismiss) private var dismiss
    @State private var startWithPlan: Bool

    /// Public callers always see crisis contacts, even if the plan is unavailable.
    public init(startWithPlan: Bool = false) {
        _startWithPlan = State(initialValue: startWithPlan)
    }

    private var planFirst: Bool { startWithPlan && personalPlan != nil }

    public var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if !planFirst { CrisisResources() }
                    Text("Use fictional answers only. Nobody monitors this beta.")
                        .font(CopeFont.callout)
                        .foregroundStyle(CopeColor.ink2)
                    if let personalPlan {
                        Divider()
                        personalPlan()
                            .font(CopeFont.body)
                            .privacySensitive()
                    }
                }
                .frame(maxWidth: 620, alignment: .leading)
                .padding(.horizontal, CopeSpacing.screenH)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            // A request for help while reading the bottom of a long plan must
            // reveal the contacts immediately, without preserving that offset.
            .id(planFirst)
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(CopeColor.canvas.ignoresSafeArea())
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button { dismiss() } label: {
                Image(systemName: "chevron.backward")
                    .font(.headline)
                    .foregroundStyle(CopeColor.ink)
                    .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                    .background(CopeColor.surface, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            if planFirst {
                Spacer(minLength: 0)
                Button { startWithPlan = false } label: {
                    Label("Crisis support", systemImage: "lifepreserver")
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(CopeColor.tealInk)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .frame(minHeight: CopeLayout.minTarget)
                        .background(CopeColor.tealSoft, in: RoundedRectangle(cornerRadius: CopeRadius.button))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("plan.crisis")
                .accessibilityHint("Shows ways to call or text for support.")
            } else {
                Text("Crisis support")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(CopeColor.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: 620)
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.vertical, 12)
    }
}

/// Available even when the API is unreachable. Calls and texts use the device's service.
public struct CrisisResources: View {
    public init() {}
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .body) private var inlineButtonWidth: CGFloat = 128
    @State private var showActions = false
    @State private var showFailure = false
    @State private var destination = Contact.call

    private enum Contact: String {
        case call = "tel:988"
        case text = "sms:988"
        case home = "sms:741741"

        var title: String {
            switch self {
            case .call: "Call 988"
            case .text: "Text 988"
            case .home: "Text HOME to 741741"
            }
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text("U.S. crisis support").copeSectionLabel(CopeColor.tealInk)
                Text("988 Suicide & Crisis Lifeline")
                    .font(CopeFont.sectionTitle)
                    .accessibilityAddTraits(.isHeader)
                Text("Call or text 988 for support at any time.")
                    .font(CopeFont.body)
                Text("If you’re in immediate danger, call 911.")
                    .font(CopeFont.bodyStrong)
            }
            .fixedSize(horizontal: false, vertical: true)

            VStack(spacing: 10) {
                ViewThatFits(in: .horizontal) {
                    if !typeSize.isAccessibilitySize {
                        HStack(spacing: 10) {
                            action(.call).frame(minWidth: inlineButtonWidth)
                            action(.text).frame(minWidth: inlineButtonWidth)
                        }
                    }
                    VStack(spacing: 10) {
                        action(.call)
                        action(.text)
                    }
                }
                action(.home)
            }
        }
        .foregroundStyle(CopeColor.ink)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CopeColor.claySoft)
        .background(CopeColor.surface)
        .clipShape(RoundedRectangle(cornerRadius: CopeRadius.cardLarge, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("safety.resources")
        .alert("\(destination.title)?", isPresented: $showActions, presenting: destination) { action in
            Button("Cancel", role: .cancel) {}
            Button(action == .call ? "Continue to call" : "Open Messages") {
                guard let url = URL(string: action.rawValue) else {
                    showFailure = true
                    return
                }
                openURL(url) { accepted in showFailure = !accepted }
            }
        } message: { _ in
            Text("This opens a real crisis service. Cancel if you’re testing the app.")
        }
        .alert("Unable to open this action", isPresented: $showFailure) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Use a phone with service to call or text 988 in the U.S.")
        }
    }

    private func action(_ contact: Contact) -> some View {
        Button {
            destination = contact
            showActions = true
        } label: {
            HStack(spacing: 8) {
                if !typeSize.isAccessibilitySize {
                    Image(systemName: contact == .call ? "phone.fill" : "message.fill")
                        .accessibilityHidden(true)
                }
                Text(contact.title)
                    .fixedSize(horizontal: false, vertical: true)
                    .multilineTextAlignment(.center)
            }
            .font(CopeFont.bodyStrong)
            .foregroundStyle(contact == .home ? CopeColor.tealInk : CopeColor.canvas)
            .padding(.horizontal, 10)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(contact == .home ? CopeColor.surface : CopeColor.tealInk,
                        in: RoundedRectangle(cornerRadius: CopeRadius.button))
            .overlay {
                if contact == .home {
                    RoundedRectangle(cornerRadius: CopeRadius.button)
                        .strokeBorder(CopeColor.tealInk, lineWidth: 1)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(contact.title)
        .accessibilityHint("Asks for confirmation first.")
    }
}

#Preview { SafetyPlanView() }
