import SwiftUI
import DesignSystem

public struct TodayDashboardView: View {
    let model: TodayModel
    let period: CheckInPeriod
    let begin: () -> Void
    let heavy: () -> Void
    let discard: () async throws -> Void
    let relax: () -> AnyView
    let tools: () -> AnyView
    let adjust: () -> Void
    let insights: () -> Void
    @State private var confirmDiscard = false
    @State private var discardFailed = false
    @State private var showSafety = false
    @State private var showPause = false
    @State private var showPlan = false
    @Environment(\.openSleepGuide) private var openSleepGuide
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.timeZone) private var localZone

    public var body: some View {
        GeometryReader { bounds in
            let inset = bounds.safeAreaInsets.top
            ScrollView {
                VStack(spacing: 0) {
                    scene(inset: inset, height: bounds.size.height)
                    VStack(alignment: .leading, spacing: 18) {
                        checkIn
                        immediateChoices
                        Text("Beta · Fictional entries only. No one monitors COPE for emergencies.")
                            .font(CopeFont.caption)
                            .foregroundStyle(CopeColor.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("today.beta")
                        tools()
                        relax()
                        Button(action: adjust) {
                            Label("Check-in preferences & reminders", systemImage: "slider.horizontal.3")
                                .font(CopeFont.bodyStrong)
                                .foregroundStyle(CopeColor.brandInk)
                                .frame(minHeight: 44)
                        }
                        .accessibilityIdentifier("today.settings")
                    }
                    .padding(.horizontal, CopeSpacing.screenH)
                    .padding(.top, 21)
                    .padding(.bottom, 28)
                    .frame(maxWidth: 580)
                    .frame(maxWidth: .infinity)
                    .background(CopeColor.canvas, in: RoundedRectangle(cornerRadius: 28, style: .continuous))
                    .padding(.top, -22)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .ignoresSafeArea(edges: .top)
            .landscapeStatusBar(height: inset)
        }
        .copeFullCover(isPresented: $showSafety) { SafetyPlanView() }
        .copeFullCover(isPresented: $showPause) { PauseView() }
        .copeFullCover(isPresented: $showPlan) { SafetyPlanView(startWithPlan: true) }
    }

    private func scene(inset: CGFloat, height: CGFloat) -> some View {
        let compact = typeSize.isAccessibilitySize || height < 430
        return LakeMasthead(inset: inset, height: compact ? 130 : min(278, max(238, height * 0.35)),
                            supportID: "today.support") { showSafety = true }
    }

    private var checkIn: some View {
        VStack(alignment: .leading, spacing: 12) {
            TimelineView(.periodic(from: .now, by: 60)) { tick in
                VStack(alignment: .leading, spacing: 5) {
                    entryDate(at: tick.date)
                        .copeSectionLabel(CopeColor.brandInk)
                        .fixedSize(horizontal: false, vertical: true)
                        .environment(\.timeZone, model.timeZone)
                    Text(model.salutation(at: tick.date, localZone: localZone))
                        .font(CopeFont.display)
                        .foregroundStyle(CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("today.greeting")
                        .privacySensitive()
                }
            }

            if model.status != .open {
                Label(model.heroQuestion, systemImage: statusSymbol)
                    .font(CopeFont.bodyStrong)
                    .foregroundStyle(CopeColor.brandInk)
            }
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(CopeFont.body).foregroundStyle(CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if model.status == .submitted || model.status == .heavy || (model.status == .morning && period != .pm) {
                startButton.buttonStyle(.copeSecondary)
            } else {
                startButton.buttonStyle(.copePrimary)
            }
            if model.status == .draft {
                Button("Delete draft", role: .destructive) { confirmDiscard = true }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("today.discard")
                    .alert("Delete this draft?", isPresented: $confirmDiscard) {
                        Button("Cancel", role: .cancel) {}
                        Button("Delete draft", role: .destructive) {
                            Task {
                                do { try await discard() } catch { discardFailed = true }
                            }
                        }
                    } message: { Text("This removes only your unfinished answers from this iPhone.") }
                    .alert("Couldn’t delete draft", isPresented: $discardFailed) {
                        Button("OK", role: .cancel) {}
                    }
            }
        }
    }

    private var startButton: some View {
        Button(action: begin) {
            HStack(spacing: 12) {
                if !typeSize.isAccessibilitySize { Image(systemName: "pencil.line") }
                Text(actionTitle).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if !typeSize.isAccessibilitySize { Image(systemName: "arrow.right") }
            }
            .padding(.horizontal, typeSize.isAccessibilitySize ? 8 : 18)
        }
        .accessibilityLabel(model.status == .open ? actionTitle :
            [actionTitle, model.heroQuestion, subtitle].filter { !$0.isEmpty }.joined(separator: ". "))
        .accessibilityIdentifier("today.begin")
    }

    private func entryDate(at date: Date) -> Text {
        if model.checkInDayDiffers(at: date, localZone: localZone) {
            return Text("Check-in for \(date, format: .dateTime.month(.wide).day().timeZone())")
        }
        if typeSize.isAccessibilitySize {
            return Text(date, format: .dateTime.weekday(.abbreviated).month(.abbreviated).day())
        }
        return Text(date, format: .dateTime.weekday(.wide).month(.wide).day())
    }

    private var subtitle: String {
        if model.status == .open, model.heroSubtitle.isEmpty {
            if model.returning { return "There’s nothing to catch up on. Start here." }
            switch period {
            case .am: return "How was your sleep?"
            case .pm: return "How has today felt?"
            case .day: return "What would help right now?"
            }
        }
        return model.heroSubtitle
    }

    private var statusSymbol: String {
        switch model.status {
        case .draft, .waiting: "iphone"
        case .review: "arrow.triangle.2.circlepath"
        default: "checkmark.circle.fill"
        }
    }

    private var actionTitle: String {
        switch model.status {
        case .draft, .waiting: "Resume check-in"
        case .review: "Review answers"
        case .heavy: "Add more detail"
        case .morning: period == .pm ? "Evening check-in" : "Update check-in"
        case .submitted: "Update check-in"
        case .open: period == .am ? "Morning check-in" : period == .pm ? "Evening check-in" : "Check in"
        }
    }

    private var immediateChoices: some View {
        let layout = typeSize >= .xxLarge ? AnyLayout(VStackLayout(spacing: 12)) :
            AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return layout {
            choice("Take a pause", "water.waves", CopeColor.brandSoft, "today.pause") { showPause = true }
            switch model.status {
            case .open:
                choice("It’s a hard day", "cloud.sun", CopeColor.claySoft, "today.heavy", heavy)
            case .submitted, .morning:
                if model.offerSleepGuide, let openSleepGuide {
                    choice("Sleep guide", "moon.stars", CopeColor.claySoft, "today.sleepGuide") { openSleepGuide() }
                } else {
                    choice("My patterns", "chart.xyaxis.line", CopeColor.claySoft, "today.insights", insights)
                }
            case .heavy, .draft, .waiting, .review:
                choice("Safety plan", "shield", CopeColor.claySoft, "today.plan") { showPlan = true }
            }
        }
    }

    private func choice(_ title: String, _ symbol: String, _ color: Color, _ id: String,
                        _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                Image(systemName: symbol).font(.system(size: 24, weight: .medium))
                Text(title).font(CopeFont.bodyStrong).fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(CopeColor.ink)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 15).padding(.vertical, 15)
            .frame(maxWidth: .infinity, minHeight: 88, alignment: .leading)
            .background(color, in: RoundedRectangle(cornerRadius: CopeRadius.button))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}
