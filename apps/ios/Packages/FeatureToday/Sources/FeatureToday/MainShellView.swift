import SwiftUI
import DesignSystem

public struct MainShellView: View {
    @State private var tab: Tab
    @State private var showCheckIn = false
    @State private var heavyStart = false

    let today: TodayModel
    let profile: ProfileModel
    let defaultMode: CheckInMode
    let bipolarEnabled: Bool
    let triggerOptions: [String: String]
    let preferredPeriod: CheckInPeriod
    let quickRequest: UUID?
    let consumeQuick: () -> Bool
    let rhythm: () -> AnyView
    let relax: () -> AnyView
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
    let progress: CheckInProgress?
    let saveForLater: ((CheckInProgress?) async throws -> Void)?

    public init(today: TodayModel, profile: ProfileModel, pending: CheckInResult?,
                progress: CheckInProgress? = nil, saveForLater: ((CheckInProgress?) async throws -> Void)? = nil,
                defaultMode: CheckInMode, bipolarEnabled: Bool, triggerOptions: [String: String],
                preferredPeriod: CheckInPeriod, quickRequest: UUID?, consumeQuick: @escaping () -> Bool,
                rhythm: @escaping () -> AnyView,
                relax: @escaping () -> AnyView = { AnyView(EmptyView()) },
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
        self.relax = relax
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
        self.progress = progress
        self.saveForLater = saveForLater
        self.onPrivacy = onPrivacy
        self.onSignOut = onSignOut
        self.onCheckInSubmit = onCheckInSubmit
        _tab = State(initialValue: .today)
    }

    enum Tab: Hashable { case today, insights, care, you }

    public var body: some View {
        VStack(spacing: 0) {
            if tab == .today {
                // Today draws the landscape into the top safe area. Its own
                // scroll view clips at the tab bar, leaving the sky edge to edge.
                content.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                content.frame(maxWidth: .infinity, maxHeight: .infinity).clipped()
            }
            tabBar
        }
        .background(CopeColor.canvas.ignoresSafeArea())
        .copeFullCover(isPresented: $showCheckIn) {
            CheckInView(initial: pending, defaultMode: quickStart ? .quick : defaultMode, bipolarEnabled: bipolarEnabled,
                        triggerOptions: triggerOptions, preferredPeriod: preferredPeriod, openHeavyDay: heavyStart,
                        progress: progress, saveForLater: pending == nil ? saveForLater : nil) { result in
                try await onCheckInSubmit(result)
                tab = .today
            }
        }
        .onChange(of: quickRequest, initial: true) { _, request in
            guard request != nil, !showCheckIn, consumeQuick() else { return }
            tab = .today
            begin(quick: true)
        }
        .onChange(of: showCheckIn) { _, active in onFormChange(active) }
    }

    @ViewBuilder
    private var content: some View {
        switch tab {
        case .today:
            TodayDashboardView(model: today, period: preferredPeriod, begin: { begin() },
                               heavy: { begin(heavy: true) }, discard: { try await saveForLater?(nil) },
                               relax: relax, tools: {
                tools { begin(quick: true) }
            }, adjust: onTracking, insights: { tab = .insights })
        case .insights: insights()
        case .care: CareView(messages: messages)
        case .you: ProfileView(model: profile, rhythm: rhythm, onTrust: onTrust, onTracking: onTracking, onPrivacy: onPrivacy, onSignOut: onSignOut)
        }
    }

    private func begin(quick: Bool = false, heavy: Bool = false) {
        guard !showCheckIn, canBegin() else { return }
        quickStart = quick
        heavyStart = heavy && pending == nil
        showCheckIn = true
    }

    private var tabBar: some View {
        HStack(alignment: .center, spacing: 5) {
            tabButton(.today, icon: "sun.max", selected: "sun.max.fill", label: "Today")
            tabButton(.insights, icon: "chart.xyaxis.line", selected: "chart.xyaxis.line", label: "Insights")
            Button { begin() } label: {
                VStack(spacing: 4) {
                    Image(systemName: "plus")
                        .font(.system(size: 19, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 42, height: 32)
                        .background(CopeGradient.primary, in: Capsule())
                    Text("Check in").font(CopeFont.figtree(12, .semibold, relativeTo: .caption2))
                        .foregroundStyle(CopeColor.brandInk)
                        .lineLimit(1).minimumScaleFactor(0.85)
                }
                .frame(maxWidth: .infinity, minHeight: 50)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Start check-in")
            #if os(iOS)
            .accessibilityShowsLargeContentViewer {
                Label("Check in", systemImage: "plus.circle.fill")
            }
            #endif
            tabButton(.care, icon: "heart", selected: "heart.fill", label: "Care")
            tabButton(.you, icon: "person", selected: "person.fill", label: "You")
        }
        // Keep enough space to read the page above the fixed bar. At
        // accessibility sizes, press and hold for the system's enlarged label.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, 6)
        .padding(.vertical, 7)
        .background(CopeColor.surface.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Divider() }
    }

    private func tabButton(_ target: Tab, icon: String, selected: String, label: String) -> some View {
        let active = tab == target
        return Button { tab = target } label: {
            VStack(spacing: 4) {
                Image(systemName: active ? selected : icon)
                    .font(.system(size: 21, weight: active ? .semibold : .regular))
                    .frame(width: 44, height: 32)
                    .background(active ? CopeColor.brandSoft : .clear, in: Capsule())
                Text(label).font(CopeFont.figtree(12, active ? .bold : .medium, relativeTo: .caption2))
                    .lineLimit(1).minimumScaleFactor(0.85)
            }
            .foregroundStyle(active ? CopeColor.brandInk : CopeColor.ink2)
            .frame(maxWidth: .infinity, minHeight: 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? .isSelected : [])
        #if os(iOS)
        .accessibilityShowsLargeContentViewer {
            Label(label, systemImage: active ? selected : icon)
        }
        #endif
    }
}
