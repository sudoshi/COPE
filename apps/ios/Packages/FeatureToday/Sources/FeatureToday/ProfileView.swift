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
    @Environment(\.dynamicTypeSize) private var typeSize

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                CareProfileHeading(section: "You", title: model.name.isEmpty ? "Your account" : model.name,
                                   initial: model.name.isEmpty ? nil : model.avatarInitial)
                    .privacySensitive()
                Text("Test account · Use fictional answers only. Nobody monitors this beta.")
                    .font(CopeFont.callout)
                    .foregroundStyle(CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)

                // Keep the account controls in a predictable position, even if
                // new reminders or the rhythm report arrive asynchronously.
                VStack(spacing: 0) {
                    preference("Check-in preferences", icon: "slider.horizontal.3",
                               detail: "Questions, timing and reminders", action: onTracking)
                        .accessibilityIdentifier("tracking.settings")
                    Divider()
                    preference("Privacy & app lock", icon: "lock",
                               detail: "Set when COPE locks", action: onPrivacy)
                        .accessibilityIdentifier("privacy.settings")
                    Divider()
                    preference("Data & consent", icon: "hand.raised",
                               detail: "Access history, export and deletion", action: onTrust)
                        .accessibilityIdentifier("trust.settings")
                }
                .padding(.horizontal, 16)
                .background(CopeColor.surface, in: RoundedRectangle(cornerRadius: CopeRadius.card))

                signOut
                rhythm()
                footer
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.top, 16)
            .padding(.bottom, 32)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private func preference(_ title: String, icon: String, detail: String,
                            action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                if !typeSize.isAccessibilitySize {
                    Image(systemName: icon)
                        .font(.title3)
                        .frame(width: 30)
                        .foregroundStyle(CopeColor.brandInk)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                    Text(detail).font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward")
                    .font(.footnote.bold())
                    .foregroundStyle(CopeColor.brandInk)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 14)
            .frame(minHeight: CopeLayout.minTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityHint(detail)
    }

    private var signOut: some View {
        Button { confirming = true } label: {
            Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                .font(CopeFont.bodyStrong)
                .foregroundStyle(CopeColor.brandInk)
                .padding(.horizontal, 12)
                .frame(minHeight: CopeLayout.minTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .confirmationDialog("Signing out removes unsent check-ins, drafts and your private note from this iPhone.",
                            isPresented: $confirming, titleVisibility: .visible) {
            Button("Sign out", role: .destructive, action: onSignOut)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It also clears queued messages, reminders and the offline copy of your safety plan.")
        }
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(model.versionFooter).font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
            #if os(iOS)
            DisclosureGroup {
                Text("SwiftPieces\n\n" + SwiftPiecesNotice.text)
                    .font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ForEach(["Figtree", "Fraunces"], id: \.self) { family in
                    DisclosureGroup {
                        FontNotice(family: family)
                    } label: {
                        Text("\(family) font license")
                            .font(CopeFont.callout)
                            .frame(minHeight: CopeLayout.minTarget)
                    }
                }
            } label: {
                Text("Acknowledgements")
                    .font(CopeFont.callout)
                    .frame(minHeight: CopeLayout.minTarget)
            }
            .tint(CopeColor.brandInk)
            #endif
        }
    }
}

#if os(iOS)
private struct FontNotice: View {
    let family: String

    var body: some View {
        if let file = Bundle.main.url(forResource: "OFL-" + family, withExtension: "txt"),
           let text = try? String(contentsOf: file, encoding: .utf8) {
            Text(verbatim: text)
                .font(CopeFont.caption)
                .foregroundStyle(CopeColor.ink2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
    }
}
#endif
