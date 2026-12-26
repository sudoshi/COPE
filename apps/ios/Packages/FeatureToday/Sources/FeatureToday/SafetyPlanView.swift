import SwiftUI
import DesignSystem

public extension EnvironmentValues {
    @Entry var personalSafetyPlan: (@MainActor @Sendable () -> AnyView)? = nil
}

public struct SafetyPlanView: View {
    @Environment(\.personalSafetyPlan) private var personalPlan
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init() {}

    public var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Button { dismiss() } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold)).foregroundStyle(CopeColor.ink)
                        .frame(width: 44, height: 44).background(CopeColor.surface).clipShape(Circle())
                        .overlay(Circle().strokeBorder(CopeColor.line, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                Text("Crisis support").font(CopeFont.sectionTitle).foregroundStyle(CopeColor.ink)
                Spacer()
            }
            .padding(.horizontal, CopeSpacing.screenH).padding(.vertical, 12)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    CrisisResources()
                    if let personalPlan { personalPlan() }
                    Text("Use fictional answers only. Nobody monitors this beta.")
                        .foregroundStyle(CopeColor.ink)
                }
                .padding(.horizontal, CopeSpacing.screenH).padding(.bottom, 30)
            }
        }
        .copePhotoBackdrop(reduceMotion: reduceMotion)
    }
}

/// Available even when the API is unreachable. Calls and texts use the device's service.
public struct CrisisResources: View {
    public init() {}
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showActions = false
    @State private var showFailure = false
    @State private var destination = "tel:988"
    private var texting: Bool { destination.hasPrefix("sms:") }

    public var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("U.S. crisis support").copeSectionLabel(.white)
            Text("988 Suicide & Crisis Lifeline")
                .font(CopeFont.fraunces(21)).accessibilityAddTraits(.isHeader)
            Text("Call or text 988 for support at any time. If you’re in immediate danger, call 911.")
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: 9))
                : AnyLayout(HStackLayout(spacing: 9))
            layout {
                action("Call 988", url: "tel:988")
                action("Text 988", url: "sms:988")
            }
            action("Text HOME to 741741", url: "sms:741741")
        }
        .foregroundStyle(.white)
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CopeGradient.crisis)
        .clipShape(RoundedRectangle(cornerRadius: CopeRadius.cardLarge, style: .continuous))
        .shadow(color: CopeColor.clay.opacity(0.4), radius: 16, y: 12)
        .accessibilityIdentifier("safety.resources")
        .alert(destination == "sms:741741" ? "Text HOME to 741741?" : (texting ? "Text 988?" : "Call 988?"), isPresented: $showActions) {
            Button("Cancel", role: .cancel) {}
            Button(texting ? "Open Messages" : "Continue to call") {
                openURL(URL(string: destination)!) { accepted in
                    showFailure = !accepted
                }
            }
        } message: {
            Text("This opens a real crisis service. Cancel if you’re testing the app.")
        }
        .alert("Unable to open this action", isPresented: $showFailure) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("Use a phone with service to call or text 988 in the U.S.")
        }
    }

    private func action(_ title: String, url: String) -> some View {
        Button {
            destination = url
            showActions = true
        } label: {
            Text(title)
                .font(.headline).foregroundStyle(CopeColor.clayDeep)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(.white).clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

#Preview { SafetyPlanView() }
