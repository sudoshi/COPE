import SwiftUI
import DesignSystem

public extension View {
    /// A quiet, opaque reading surface in both appearances.
    func copePhotoBackdrop(reduceMotion: Bool) -> some View {
        background(CopeColor.canvas.ignoresSafeArea())
    }
}

public extension EnvironmentValues {
    /// Sleep is a public tool. The app presents it outside the authenticated
    /// subtree, so locking a profile cannot strand playback without a control.
    @Entry var openSleepRoom: (@MainActor @Sendable () -> Void)? = nil
    @Entry var openSleepGuide: (@MainActor @Sendable () -> Void)? = nil
}

struct LakeMasthead: View {
    static let sky = Color(light: Color(hex: 0xFFE4C5), dark: Color(hex: 0x112745))
    @Environment(\.openLandscapeGallery) private var gallery
    let inset: CGFloat
    let height: CGFloat
    let supportID: String
    let support: () -> Void
    @Environment(\.dynamicTypeSize) private var type
    @Environment(\.openSleepRoom) private var sleep

    var body: some View {
        let compact = type.isAccessibilitySize
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if !compact { CopeWordmark() }
                Spacer(minLength: 0)
                CrisisButton(action: support)
                    .layoutPriority(1)
                    .accessibilityIdentifier(supportID)
            }
            Spacer(minLength: compact ? 0 : 52)
            HStack(spacing: 8) {
                if let sleep {
                    Button { sleep() } label: {
                        HStack(spacing: 8) {
                            if !compact { Image(systemName: "moon.stars.fill").accessibilityHidden(true) }
                            Text("Sleep & sounds").fixedSize(horizontal: false, vertical: true)
                        }
                        .font(CopeFont.figtree(15, .semibold, relativeTo: .callout))
                        .multilineTextAlignment(.leading)
                        .padding(.horizontal, 15).padding(.vertical, 8)
                        .frame(minHeight: CopeLayout.minTarget)
                        .background(CopeColor.photoControl, in: RoundedRectangle(cornerRadius: 22))
                        .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(.white.opacity(0.35)))
                    }
                    .accessibilityIdentifier("sleep.open")
                }
                Spacer(minLength: 0)
                if let gallery {
                    Button { gallery() } label: {
                        ViewThatFits(in: .horizontal) {
                            if type < .xxLarge {
                                Label("Scenes", systemImage: "photo.on.rectangle")
                                    .font(CopeFont.figtree(15, .semibold, relativeTo: .callout))
                                    .fixedSize()
                                    .padding(.horizontal, 14)
                            }
                            Image(systemName: "photo.on.rectangle")
                                .font(.system(size: 19, weight: .medium))
                        }
                        .frame(minWidth: CopeLayout.minTarget, minHeight: CopeLayout.minTarget)
                        .background(CopeColor.photoControl, in: Capsule())
                        .overlay(Capsule().strokeBorder(.white.opacity(0.35)))
                    }
                    .accessibilityLabel("Scenes")
                    .accessibilityHint("Choose a landscape or change automatic art downloads.")
                    .accessibilityIdentifier("landscapes.open")
                }
            }
            .foregroundStyle(.white)
            .buttonStyle(.plain)
        }
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.top, inset + 2)
        .padding(.bottom, 38)
        .frame(minHeight: inset + height)
        .background {
            if !compact {
                LandscapeArt()
                    .mask(LinearGradient(stops: [
                        .init(color: .clear, location: 0),
                        .init(color: .black, location: 0.23)
                    ], startPoint: .top, endPoint: .bottom))
                    .padding(.top, inset + 36)
            }
        }
        .background(Self.sky)
    }
}

extension View {
    /// Extend the sky under the status bar without letting scrolling text
    /// pass through the clock or the camera cutout.
    func landscapeStatusBar(height: CGFloat) -> some View {
        overlay(alignment: .top) {
            LakeMasthead.sky
                .frame(height: height)
                .offset(y: -height)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}
