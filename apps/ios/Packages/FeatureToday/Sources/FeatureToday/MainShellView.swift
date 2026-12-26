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
    let defaultMode: CheckInMode
    let bipolarEnabled: Bool
    let triggerOptions: [String: String]
    let preferredPeriod: CheckInPeriod
    let quickRequest: UUID?
    let consumeQuick: () -> Bool
    let rhythm: () -> AnyView
    let tools: (@escaping () -> Void) -> AnyView
    @State private var quickStart = false
    let insights: () -> AnyView
    let messages: () -> AnyView
    let onTrust: () -> Void
    let onTracking: () -> Void
    let canBegin: () -> Bool
    let onFormChange: (Bool) -> Void
    let onPrivacy: () -> Void
    let onSignOut: () -> Void
    let onCheckInSubmit: (CheckInResult) async throws -> Void
    let pending: CheckInResult?

    public init(today: TodayModel, profile: ProfileModel, pending: CheckInResult?,
                defaultMode: CheckInMode, bipolarEnabled: Bool, triggerOptions: [String: String],
                preferredPeriod: CheckInPeriod, quickRequest: UUID?, consumeQuick: @escaping () -> Bool,
                rhythm: @escaping () -> AnyView,
                tools: @escaping (@escaping () -> Void) -> AnyView,
                insights: @escaping () -> AnyView, messages: @escaping () -> AnyView,
                onTrust: @escaping () -> Void, onTracking: @escaping () -> Void, canBegin: @escaping () -> Bool,
                onFormChange: @escaping (Bool) -> Void,
                onPrivacy: @escaping () -> Void,
                onSignOut: @escaping () -> Void,
                onCheckInSubmit: @escaping (CheckInResult) async throws -> Void) {
        self.defaultMode = defaultMode
        self.bipolarEnabled = bipolarEnabled
        self.triggerOptions = triggerOptions
        self.preferredPeriod = preferredPeriod
        self.quickRequest = quickRequest
        self.consumeQuick = consumeQuick
        self.rhythm = rhythm
        self.tools = tools
        self.insights = insights
        self.messages = messages
        self.onTrust = onTrust
        self.onTracking = onTracking
        self.canBegin = canBegin
        self.onFormChange = onFormChange
        self.today = today
        self.profile = profile
        self.pending = pending
        self.onPrivacy = onPrivacy
        self.onSignOut = onSignOut
        self.onCheckInSubmit = onCheckInSubmit
        _tab = State(initialValue: .today)
    }

    enum Tab: Hashable { case today, insights, care, you }

    public var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .safeAreaInset(edge: .bottom, spacing: 0) { tabBar }
            .copePhotoBackdrop(reduceMotion: reduceMotion)
        .copeFullCover(isPresented: $showCheckIn) {
            CheckInView(initial: pending, defaultMode: quickStart ? .quick : defaultMode, bipolarEnabled: bipolarEnabled,
                        triggerOptions: triggerOptions, preferredPeriod: preferredPeriod) { result in
                try await onCheckInSubmit(result)
                // Reached only once the server has confirmed the entry.
                showSubmitted = true
            }
        }
        .onChange(of: quickRequest, initial: true) { _, request in
            guard request != nil, consumeQuick(), !showCheckIn, canBegin() else { return }
            tab = .today
            quickStart = true
            showCheckIn = true
        }
        .onChange(of: showCheckIn) { _, active in onFormChange(active) }
        #if os(iOS)
        .copeSuccessToast(isPresented: $showSubmitted, message: "Check-in submitted",
                          detail: "Nobody monitors this beta.")
        #endif
    }

    @ViewBuilder
    private var content: some View {
        switch tab {
        case .today: TodayDashboardView(model: today, begin: begin, tools: {
            tools {
                if canBegin() { quickStart = true; showCheckIn = true }
            }
        })
        case .insights: insights()
        case .care: CareView(messages: messages)
        case .you: ProfileView(model: profile, rhythm: rhythm, onTrust: onTrust, onTracking: onTracking, onPrivacy: onPrivacy, onSignOut: onSignOut)
        }
    }

    // MARK: Tab bar

    private var tabBar: some View {
        HStack(alignment: .bottom, spacing: 0) {
            tabButton(.today, icon: "house.fill", label: "Today")
            tabButton(.insights, icon: "chart.xyaxis.line", label: "Insights")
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

    private func begin() {
        if canBegin() { quickStart = false; showCheckIn = true }
    }

    private var fab: some View {
        Button(action: begin) {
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
