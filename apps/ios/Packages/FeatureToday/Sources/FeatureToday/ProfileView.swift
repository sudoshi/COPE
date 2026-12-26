import SwiftUI
import DesignSystem
#if os(iOS)
import SwiftPieces
#endif

public struct ProfileView: View {
    let model: ProfileModel
    let rhythm: () -> AnyView
    let onTrust: () -> Void
    let onTracking: () -> Void
    let onPrivacy: () -> Void
    let onSignOut: () -> Void
    @State private var confirming = false

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("You").copeSectionLabel(CopeColor.teal)
                Text(model.name).font(CopeFont.display).foregroundStyle(CopeColor.ink)
                FeatureCard(tint: .teal) {
                    Text("Test account · Use fictional answers only. Nobody monitors this beta.")
                        .foregroundStyle(CopeColor.ink)
                }
                rhythm()
                Button("Data & consent", action: onTrust)
                    .buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("trust.settings")
                Button("Check-in preferences", action: onTracking)
                    .buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("tracking.settings")
                Button("Privacy & app lock", action: onPrivacy)
                    .buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("privacy.settings")
                Button("Sign out") { confirming = true }
                    .buttonStyle(.copeSecondary)
                    .confirmationDialog("Signing out removes unsent check-ins from this device.",
                                        isPresented: $confirming, titleVisibility: .visible) {
                        Button("Sign out", role: .destructive, action: onSignOut)
                        Button("Cancel", role: .cancel) {}
                    }
                Text(model.versionFooter).font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
                #if os(iOS)
                DisclosureGroup("Acknowledgements") {
                    Text("SwiftPieces\n\n" + SwiftPiecesNotice.text)
                        .font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 8)
                }
                .font(CopeFont.caption).tint(CopeColor.ink2)
                #endif
            }.padding(CopeSpacing.screenH)
        }
    }
}
