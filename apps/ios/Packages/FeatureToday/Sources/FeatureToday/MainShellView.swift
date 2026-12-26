import SwiftUI
import DesignSystem
#if os(iOS)
import SwiftPieces
#endif

public struct MainShellView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var tab: Tab
    @State private var showCheckIn = false
    @State private var showSubmitted = false

    let today: TodayModel
    let profile: ProfileModel
    let onPrivacy: () -> Void
    let onSignOut: () -> Void
    let onCheckInSubmit: (CheckInResult) async throws -> Void
    let pending: CheckInResult?

    public init(today: TodayModel, profile: ProfileModel, pending: CheckInResult?,
                onPrivacy: @escaping () -> Void,
                onSignOut: @escaping () -> Void,
                onCheckInSubmit: @escaping (CheckInResult) async throws -> Void) {
        self.today = today
        self.profile = profile
        self.pending = pending
        self.onPrivacy = onPrivacy
        self.onSignOut = onSignOut
        self.onCheckInSubmit = onCheckInSubmit
        _tab = State(initialValue: .today)
    }

    enum Tab: Hashable { case today, care, you }

    public var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .safeAreaInset(edge: .bottom, spacing: 0) { tabBar }
            .copePhotoBackdrop(reduceMotion: reduceMotion)
        .copeFullCover(isPresented: $showCheckIn) {
            CheckInView(initial: pending) { result in
                try await onCheckInSubmit(result)
                // Reached only once the server has confirmed the entry.
                showSubmitted = true
            }
        }
        #if os(iOS)
        .copeSuccessToast(isPresented: $showSubmitted, message: "Check-in submitted",
                          detail: "Nobody monitors this beta.")
        #endif
    }

    @ViewBuilder
    private var content: some View {
        switch tab {
        case .today: TodayDashboardView(model: today) { showCheckIn = true }
        case .care: CareView()
        case .you: ProfileView(model: profile, onPrivacy: onPrivacy, onSignOut: onSignOut)
        }
    }

    // MARK: Tab bar

    private var tabBar: some View {
        HStack(alignment: .bottom, spacing: 0) {
            tabButton(.today, icon: "house.fill", label: "Today")
            fab
            tabButton(.care, icon: "heart.text.square.fill", label: "Care")
            tabButton(.you, icon: "person.crop.circle", label: "You")
        }
        .padding(.horizontal, 16)
        .padding(.top, 9)
        .padding(.bottom, 4)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Rectangle().fill(CopeColor.line2).frame(height: 1)
        }
    }

    private func tabButton(_ target: Tab, icon: String, label: String) -> some View {
        let active = tab == target
        return Button {
            tab = target
        } label: {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 21, weight: .regular))
                Text(label).font(CopeFont.figtree(10, .semibold))
            }
            .foregroundStyle(active ? CopeColor.tealInk : CopeColor.ink2)
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? [.isSelected, .isButton] : .isButton)
    }

    private var fab: some View {
        Button {
            showCheckIn = true
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 58, height: 58)
                .background(CopeGradient.primary)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(CopeColor.canvas, lineWidth: 4))
                .shadow(color: CopeColor.teal.opacity(0.5), radius: 12, x: 0, y: 10)
        }
        .buttonStyle(.plain)
        .frame(width: 64)
        .offset(y: -18)
        .accessibilityLabel("Start check-in")
    }
}
