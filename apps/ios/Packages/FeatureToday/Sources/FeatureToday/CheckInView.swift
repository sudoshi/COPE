import SwiftUI
import DesignSystem

/// Only the app layer knows whether a failed submission was first stored
/// durably. Unknown errors and storage failures must preserve the edit guard.
public protocol CheckInDeliveryFailure: LocalizedError {
    var answersSavedOnDevice: Bool { get }
}

public extension EnvironmentValues {
    /// Only an authenticated account can supply a private note. Its text
    /// never enters the check-in model, the draft, or a submitted entry.
    @Entry var hardDayNote: (@MainActor @Sendable () -> AnyView)? = nil
}

public struct CheckInView: View {
    private typealias Step = CheckInViewModel.Step

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.hardDayNote) private var hardDayNote
    @State private var model: CheckInViewModel
    @State private var showSafety = false
    @State private var showPause = false
    @State private var furthestStep = 0
    @State private var showSleepPicker = false
    @State private var confirmClose = false
    @State private var originalAnswers: CheckInResult
    @State private var isDictating = false
    @State private var sending = false
    @State private var sentWhileInSupport = false
    @State private var failed = false
    @State private var failedWhileInSupport = false
    @State private var failureMessage = ""
    @State private var selectionCount = 0
    @AccessibilityFocusState private var quickFocus: Step?
    private let triggerOptions: [String: String]
    @State private var draftFailed = false
    private let saveForLater: ((CheckInProgress) async throws -> Void)?
    private let onSubmit: (CheckInResult) async throws -> Void

    public init(
        initial: CheckInResult?, defaultMode: CheckInMode, bipolarEnabled: Bool,
        triggerOptions: [String: String], preferredPeriod: CheckInPeriod = .day, openHeavyDay: Bool = false,
        progress: CheckInProgress? = nil,
        saveForLater: ((CheckInProgress) async throws -> Void)? = nil,
        onSubmit: @escaping (CheckInResult) async throws -> Void
    ) {
        self.onSubmit = onSubmit
        self.saveForLater = saveForLater
        self.triggerOptions = triggerOptions
        let model = CheckInViewModel(
            initial: initial, defaultMode: defaultMode, bipolarEnabled: bipolarEnabled,
            triggerOptions: triggerOptions, preferredPeriod: preferredPeriod, openHeavyDay: openHeavyDay, progress: progress
        )
        _model = State(initialValue: model)
        _originalAnswers = State(initialValue: model.allAnswers)
    }

    public var body: some View {
        VStack(spacing: 0) {
            topBar
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        stepContent
                        if typeSize.isAccessibilitySize { footer }
                    }
                        .padding(.horizontal, CopeSpacing.screenH)
                        .padding(.top, 10)
                        .padding(.bottom, 28)
                        .frame(maxWidth: 560, alignment: .leading)
                        .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.interactively)
                .scrollBounceBehavior(.basedOnSize)
                .id(model.currentStep)
                .disabled(sending)
                .onChange(of: model.activeQuickField) { _, field in
                    guard let field else { return }
                    quickFocus = field
                    proxy.scrollTo(field)
                }
                .onChange(of: model.siElevated) { _, elevated in
                    if elevated, model.currentStep == .safety {
                        proxy.scrollTo("checkin.resources", anchor: .top)
                    }
                }
            }
            if !typeSize.isAccessibilitySize { footer }
        }
        .foregroundStyle(CopeColor.ink)
        .background(CopeColor.canvas.ignoresSafeArea())
        .interactiveDismissDisabled(sending || isDictating || model.allAnswers != originalAnswers)
        .onChange(of: triggerOptions) { _, options in model.triggerOptions = options }
        #if os(iOS)
        .sensoryFeedback(.selection, trigger: selectionCount)
        #endif
        .alert("Close this check-in?", isPresented: $confirmClose) {
            if let saveForLater {
                Button("Save for later today") {
                    let progress = model.progress
                    sending = true
                    Task {
                        defer { sending = false }
                        do {
                            try await saveForLater(progress)
                            if showSafety { sentWhileInSupport = true }
                            else { dismiss() }
                        } catch { draftFailed = true }
                    }
                }
            }
            Button("Keep editing", role: .cancel) {}
            Button("Discard changes", role: .destructive) { dismiss() }
        } message: {
            Text(saveForLater == nil ? "You’ll lose the changes you made here." :
                    "A draft stays on this iPhone until the day changes or you sign out. No answers will be sent.")
        }
        .alert("Couldn’t keep this draft", isPresented: $draftFailed) {
            Button("Keep editing", role: .cancel) {}
        } message: {
            Text("Your answers are still here. Check that this iPhone is unlocked and the date hasn’t changed.")
        }
        .alert("Submission unconfirmed", isPresented: $failed) {
            Button("Review answers", role: .cancel) {}
        } message: {
            Text(failureMessage)
        }
        .sheet(isPresented: $showSleepPicker) {
            SleepDurationPicker(initial: model.sleepHours, onChoose: chooseSleep)
        }
        .copeFullCover(isPresented: $showSafety) { SafetyPlanView() }
        .copeFullCover(isPresented: $showPause) { PauseView() }
        .onChange(of: showSafety) { _, open in
            // Never dismiss real support while waiting for a server response.
            if !open {
                if sentWhileInSupport { dismiss() }
                else if failedWhileInSupport {
                    failedWhileInSupport = false
                    failed = true
                }
            }
        }
    }

    // MARK: Navigation

    private var topBar: some View {
        return VStack(spacing: 10) {
            HStack(spacing: 8) {
                if model.stepIndex > 0 {
                    circleButton("chevron.left", "Back") { _ = model.goBack() }
                }
                if typeSize < .xxLarge { stepLabel }
                Spacer(minLength: 0)
                Button { showSafety = true } label: {
                    HStack(spacing: 8) {
                        if !typeSize.isAccessibilitySize { Image(systemName: "lifepreserver") }
                        Text("Support").fixedSize(horizontal: false, vertical: true)
                    }
                    .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.brandInk)
                    .frame(minHeight: 44).padding(.horizontal, 6)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Crisis support")
                .accessibilityIdentifier("checkin.support")
                circleButton("xmark", "Close") {
                    if originalAnswers == model.allAnswers { dismiss() }
                    else { confirmClose = true }
                }
            }
            if typeSize >= .xxLarge { stepLabel.frame(maxWidth: .infinity, alignment: .leading) }
            if model.mode == .full {
                HStack(spacing: 5) {
                    ForEach(model.steps.indices, id: \.self) { index in
                        Capsule()
                            .fill(index <= model.stepIndex ? CopeColor.brandInk : CopeColor.line)
                            .frame(height: 5)
                    }
                }
                .accessibilityHidden(true)
                .onChange(of: model.stepIndex, initial: true) { _, step in
                    furthestStep = max(furthestStep, step)
                }
            }
        }
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private var stepLabel: some View {
        if model.mode == .full, furthestStep > 0 {
            Menu {
                ForEach(model.steps.indices, id: \.self) { index in
                    if index <= min(furthestStep, model.firstIncompleteIndex) {
                        Button {
                            guard index <= min(furthestStep, model.firstIncompleteIndex) else { return }
                            model.stepIndex = index
                        } label: {
                            if index == model.stepIndex {
                                Label(model.steps[index].title, systemImage: "checkmark")
                            } else {
                                Text(model.steps[index].title)
                            }
                        }
                        .accessibilityIdentifier("checkin.revisit.\(model.steps[index].rawValue)")
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    stepTitle
                    Image(systemName: "chevron.down").font(.caption.bold())
                }
                .foregroundStyle(CopeColor.brandInk)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .disabled(isDictating || sending)
            .accessibilityLabel(model.stepLabel)
            .accessibilityHint("Choose a question you’ve already reached.")
            .accessibilityIdentifier("checkin.step.\(model.currentStep.rawValue)")
        } else {
            stepTitle
                .accessibilityIdentifier("checkin.step.\(model.currentStep.rawValue)")
                .accessibilityAddTraits(.isHeader)
        }
    }

    private var stepTitle: some View {
        Text(model.stepLabel)
            .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func circleButton(_ icon: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .frame(width: 44, height: 44)
                .background(CopeColor.surface, in: Circle())
                .overlay(Circle().strokeBorder(CopeColor.line))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .disabled(isDictating || sending)
    }

    private var footer: some View {
        VStack(spacing: 8) {
            if model.currentStep == .quick || model.currentStep == .reflection {
                Text("Your care team may see submitted answers. This beta is unmonitored. Use fictional details.")
                    .font(CopeFont.caption).foregroundStyle(CopeColor.ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
            }
            continueButton
                .accessibilityIdentifier("checkin.next")
                .disabled(sending)
        }
        .padding(.horizontal, typeSize.isAccessibilitySize ? 0 : CopeSpacing.screenH)
        .padding(.top, 10)
        .padding(.bottom, 12)
        .frame(maxWidth: 560)
        .background(CopeColor.canvas)
    }

    @ViewBuilder
    private var continueButton: some View {
        Button(action: advance) {
            HStack(spacing: 8) {
                if sending { ProgressView().controlSize(.small).accessibilityHidden(true) }
                Text(sending ? "Saving…" : model.ctaTitle)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .buttonStyle(.copePrimary)
        .disabled(!model.canAdvance || isDictating || sending)
    }

    private func advance() {
        guard !sending, !isDictating, model.advance() else { return }
        let result = model.result
        sending = true
        failureMessage = ""
        Task {
            defer { sending = false }
            do {
                try await onSubmit(result)
                if showSafety { sentWhileInSupport = true }
                else { dismiss() }
            } catch {
                failureMessage = (error as? LocalizedError)?.errorDescription
                    ?? "Your answers are still here. Check your connection and try again. Nobody monitors this beta."
                if (error as? any CheckInDeliveryFailure)?.answersSavedOnDevice == true {
                    originalAnswers = model.allAnswers
                }
                failedWhileInSupport = showSafety
                failed = !showSafety
            }
        }
    }

    // MARK: Step router

    @ViewBuilder
    private var stepContent: some View {
        switch model.currentStep {
        case .quick: quickStep
        case .heavyDay: heavyStep
        case .mood: moodStep
        case .feelings: feelingsStep
        case .sleep: sleepStep
        case .energy: energyStep
        case .anxiety: anxietyStep
        case .body: bodyStep
        case .mania: maniaStep
        case .triggers: triggersStep
        case .safety: safetyStep
        case .reflection: reflectionStep
        }
    }

    private func prompt(_ title: String, _ subtitle: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(CopeFont.question)
                .accessibilityAddTraits(.isHeader)
            Text(subtitle)
                .font(CopeFont.body)
                .foregroundStyle(CopeColor.ink2)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func changeMode(_ mode: CheckInMode, _ title: String, id: String, icon: String) -> some View {
        Button {
            furthestStep = 0
            model.select(mode)
        } label: {
            HStack(spacing: 9) {
                if !typeSize.isAccessibilitySize { Image(systemName: icon).accessibilityHidden(true) }
                Text(title).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 2)
                if !typeSize.isAccessibilitySize {
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).accessibilityHidden(true)
                }
            }
            .font(CopeFont.bodyStrong)
            .foregroundStyle(CopeColor.brandInk)
            .padding(.horizontal, 15)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(mode == .heavyDay ? CopeColor.claySoft : CopeColor.brandSoft,
                        in: RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .disabled(isDictating)
        .accessibilityIdentifier("checkin.\(id)")
    }

    private var heavyLink: some View {
        changeMode(.heavyDay, "It’s a hard day", id: "heavy", icon: "cloud.sun")
    }

    private var quickLink: some View {
        changeMode(.quick, "Quick check-in", id: "quick", icon: "clock")
    }

    private var fullLink: some View {
        changeMode(.full, "Add more detail", id: "full", icon: "square.and.pencil")
    }

    // MARK: Heavy day

    private var heavyStep: some View {
        VStack(alignment: .leading, spacing: 18) {
            prompt("This can be enough.", "Mark a hard day without sending scores or notes. You can add details later.")
            VStack(spacing: 0) {
                hardDayNote?()
                Button { showPause = true } label: {
                    Label("Take a pause", systemImage: "water.waves")
                }
                .buttonStyle(.copeSecondary)
                .accessibilityIdentifier("checkin.pause")
                .accessibilityHint("Return to this check-in when you’re ready. Nothing is submitted.")
            }
            Text("Your care team may see this entry. Saving won’t ask for help. This beta is unmonitored. Use fictional details.")
                .font(CopeFont.callout)
                .fixedSize(horizontal: false, vertical: true)
            CrisisResources()
            quickLink
            fullLink
        }
    }

    // MARK: Quick check-in

    private var quickStep: some View {
        VStack(alignment: .leading, spacing: 15) {
            Text(model.period == .am ? "How did you sleep?" : "How are you feeling?")
                .font(CopeFont.display)
                .accessibilityAddTraits(.isHeader)
            heavyLink
            if model.split { periodPicker }
            VStack(spacing: 0) {
                ForEach(model.quickFields, id: \.self) { field in
                    if field != model.quickFields.first { Divider() }
                    quickRow(field).id(field)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity)
            .background(CopeColor.surface, in: RoundedRectangle(cornerRadius: CopeRadius.cardLarge))
            .overlay(RoundedRectangle(cornerRadius: CopeRadius.cardLarge).strokeBorder(CopeColor.line))
            if model.omitsOtherPeriod {
                Text("Only the answers shown here will be sent. Choose Both to include the other part of your day.")
                    .font(CopeFont.body)
            }
            if model.hasExtraDetails {
                Text("Quick check-in leaves out your extra answers. Choose Add more detail to include them.")
                    .font(CopeFont.body)
            }
            if model.siElevated { escalationCard }
            fullLink
        }
    }

    private var periodPicker: some View {
        @Bindable var model = model
        let period = Picker("Check-in period", selection: $model.period) {
            Text("AM sleep").tag(CheckInPeriod.am)
            Text("PM mood").tag(CheckInPeriod.pm)
            Text("Both").tag(CheckInPeriod.day)
        }
        return Group {
            if typeSize.isAccessibilitySize { period.pickerStyle(.menu) }
            else { period.pickerStyle(.segmented) }
        }
        .accessibilityIdentifier("checkin.period")
    }

    private func quickRow(_ field: Step) -> some View {
        let active = model.activeQuickField == field
        let answer = quickValue(field)
        let title = field == .mania ? "Wired energy" : field.title
        return VStack(alignment: .leading, spacing: 6) {
            Button {
                model.toggleQuickField(field)
            } label: {
                HStack(spacing: 11) {
                    if !typeSize.isAccessibilitySize {
                        Image(systemName: quickIcon(field))
                            .font(.system(size: 18, weight: .medium))
                            .foregroundStyle(CopeColor.brandInk)
                            .frame(width: 36, height: 36)
                            .background(CopeColor.brandSoft, in: Circle())
                            .accessibilityHidden(true)
                    }
                    let layout = typeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
                        : AnyLayout(HStackLayout(spacing: 8))
                    layout {
                        Text(title).font(CopeFont.sectionTitle)
                        if !typeSize.isAccessibilitySize { Spacer(minLength: 2) }
                        if let answer {
                            Text(answer)
                                .font(CopeFont.bodyStrong)
                                .foregroundStyle(CopeColor.brandInk)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, typeSize.isAccessibilitySize ? 10 : 0)
                    Image(systemName: active ? "chevron.up" : "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(CopeColor.ink2)
                        .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 58)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(title)
            .accessibilityValue(answer ?? "Unanswered")
            .accessibilityHint(active ? "Choose an answer below." : "Show choices.")
            .accessibilityIdentifier("checkin.edit.\(field.rawValue)")
            .accessibilityFocused($quickFocus, equals: field)
            if active {
                quickChoices(field)
                    .padding(.bottom, 16)
            }
        }
    }

    private func quickIcon(_ field: Step) -> String {
        switch field {
        case .mood: "sun.horizon"
        case .sleep: "moon.stars"
        case .anxiety: "wind"
        case .mania: "waveform.path"
        default: "circle"
        }
    }

    private func quickValue(_ field: Step) -> String? {
        switch field {
        case .mood: model.mood.map { "\($0) / 10" }
        case .sleep: model.sleepHours.map(duration)
        case .anxiety: model.anxiety.map { "\($0) / 10" }
        case .mania: model.mania.map { "\($0) / 10" }
        default: nil
        }
    }

    @ViewBuilder
    private func quickChoices(_ field: Step) -> some View {
        @Bindable var model = model
        switch field {
        case .mood:
            rating("Mood", id: "mood", low: "Really low", high: "Really good", value: $model.mood)
        case .sleep:
            sleepHours
        case .anxiety:
            rating("Anxiety", id: "anxiety", low: "Calm", high: "Very anxious", value: $model.anxiety)
        case .mania:
            wiredRating
        default:
            EmptyView()
        }
    }

    // MARK: Scales

    private func rating(_ title: String, id: String, low: String, high: String,
                        value: Binding<Int?>, maximum: Int = 10, optional: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.mode == .full {
                HStack {
                    Text(title).font(CopeFont.bodyStrong).accessibilityAddTraits(.isHeader)
                    if optional {
                        Spacer()
                        Button("Clear") { value.wrappedValue = nil }
                            .font(CopeFont.bodyStrong).tint(CopeColor.brandInk)
                            .frame(minHeight: 44)
                            .disabled(value.wrappedValue == nil)
                            .accessibilityLabel("Clear \(title.lowercased())")
                    }
                }
            }
            let labels = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
                : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
            labels {
                Text("1 · \(low)")
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                Text("\(maximum) · \(high)").multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
            }
            .font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
            .fixedSize(horizontal: false, vertical: true)
            numberGrid(1...maximum) { number in
                numberButton(number, selected: value.wrappedValue == number) {
                    value.wrappedValue = number
                    model.finishQuickEdit()
                    selectionCount += 1
                }
                .accessibilityIdentifier("checkin.\(id).\(number)")
                .accessibilityLabel("\(title), \(number) of \(maximum)")
            }
        }
    }

    /// These short scales fit in memory as a whole. Keep every choice in
    /// accessibility order even when large type pushes rows below the fold.
    private func numberGrid<Cell: View>(_ range: ClosedRange<Int>,
                                         @ViewBuilder cell: @escaping (Int) -> Cell) -> some View {
        let columns = typeSize.isAccessibilitySize ? 3 : 5
        let starts = Array(stride(from: range.lowerBound, through: range.upperBound, by: columns))
        return Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            ForEach(starts, id: \.self) { start in
                GridRow {
                    ForEach(start...min(range.upperBound, start + columns - 1), id: \.self) { value in
                        cell(value)
                    }
                }
            }
        }
    }

    private func numberButton(_ number: Int, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text("\(number)")
                .font(CopeFont.figtree(18, selected ? .bold : .medium))
                .foregroundStyle(selected ? CopeColor.surface : CopeColor.ink)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(selected ? CopeColor.brandInk : CopeColor.brandSoft,
                            in: RoundedRectangle(cornerRadius: 16))
                .overlay(alignment: .bottom) {
                    if selected { Capsule().fill(CopeColor.surface).frame(width: 14, height: 2).padding(.bottom, 4) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    // MARK: Full check-in

    private var moodStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 20) {
            prompt("How’s your mood?", "Pick the number that feels closest right now.")
            rating("Mood", id: "mood", low: "Really low", high: "Really good", value: $model.mood)
                .copeCard(padding: 16)
            quickLink
            heavyLink
        }
    }

    private var feelingsStep: some View {
        VStack(alignment: .leading, spacing: 18) {
            prompt("What fits right now?", "Mixed feelings are welcome. Pick as many words as you like, or skip this step.")
            let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(FlowLayout(spacing: 8))
            layout {
                ForEach(CheckInViewModel.feelingWords, id: \.key) { word in
                    choice(word.label, selected: model.feelings.contains(word.key)) {
                        toggle(word.key, in: \.feelings)
                    }
                    .disabled(model.feelings.count >= 20 && !model.feelings.contains(word.key))
                }
            }
        }
    }

    private func duration(_ hours: Double) -> String {
        let minutes = Int((hours * 60).rounded())
        return minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    private func chooseSleep(_ hours: Double) {
        model.sleepHours = hours
        model.finishQuickEdit()
        selectionCount += 1
    }

    private var sleepHours: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Hours slept").font(CopeFont.bodyStrong)
                Spacer()
                if let hours = model.sleepHours {
                    Text(duration(hours)).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.brandInk)
                }
            }
            numberGrid(5...9) { hour in
                numberButton(hour, selected: model.sleepHours == Double(hour)) { chooseSleep(Double(hour)) }
                    .accessibilityIdentifier("checkin.sleep.\(hour)")
                    .accessibilityLabel("\(hour) hours of sleep")
            }
            Button { showSleepPicker = true } label: {
                Label("Choose another duration", systemImage: "clock")
                    .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.brandInk)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("checkin.sleep.precise")
            .accessibilityHint("Choose between zero and 24 hours in 15-minute intervals.")
        }
    }

    private var sleepStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 16) {
            prompt("How did you sleep?", "Choose your hours. The remaining questions are optional.")
            sleepHours.copeCard(padding: 16)
            rating("Sleep quality", id: "sleepQuality", low: "Restless", high: "Restful",
                   value: $model.sleepQuality, maximum: 5, optional: true)
                .copeCard(padding: 16)
            VStack(alignment: .leading, spacing: 8) {
                Stepper {
                    Text(model.sleepLatencyMinutes.map { "Time to fall asleep · \($0) min" } ?? "Time to fall asleep")
                        .font(CopeFont.bodyStrong)
                } onIncrement: {
                    model.sleepLatencyMinutes = min(720, (model.sleepLatencyMinutes ?? 0) + 5)
                } onDecrement: {
                    model.sleepLatencyMinutes = model.sleepLatencyMinutes.map { max(0, $0 - 5) }
                }
                Button(model.sleepLatencyMinutes == nil ? "Right away (0 min)" : "Clear time") {
                    model.sleepLatencyMinutes = model.sleepLatencyMinutes == nil ? 0 : nil
                }
                .tint(CopeColor.brandInk)
                .frame(minHeight: 44)
            }
            .copeCard(padding: 16)
        }
    }

    private var energyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 16) {
            prompt("Energy and interest", "Answer either question or skip both.")
            rating("Energy", id: "energy", low: "Depleted", high: "Abundant", value: $model.energy, optional: true)
                .copeCard(padding: 16)
            rating("Loss of interest in things you enjoy", id: "anhedonia",
                   low: "None", high: "Very strong", value: $model.anhedonia, optional: true)
                .copeCard(padding: 16)
        }
    }

    private var anxietyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 16) {
            prompt("How anxious do you feel?", "Include any worry, restlessness or tension.")
            rating("Anxiety", id: "anxiety", low: "Calm", high: "Very anxious", value: $model.anxiety)
                .copeCard(padding: 16)
        }
    }

    private var bodyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 16) {
            prompt("Where do you feel it?", "Tap the figure or choose any areas below. You can also skip this step.")
            BodyMapView(selected: $model.bodyRegions)
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)
            LazyVGrid(columns: choiceColumns, spacing: 9) {
                ForEach(CheckInViewModel.bodyOrder, id: \.self) { region in
                    choice(region.capitalized, selected: model.bodyRegions.contains(region)) {
                        toggle(region, in: \.bodyRegions)
                    }
                }
                choice("All over", selected: model.bodyAllOver == true) {
                    model.bodyAllOver = model.bodyAllOver != true
                }
            }
        }
    }

    private var wiredRating: some View {
        @Bindable var model = model
        return rating("Wired energy", id: "mania", low: "Usual pace", high: "Very wired", value: $model.mania)
    }

    private var maniaStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 16) {
            prompt("How wired do you feel?", "This can be different from your mood. The other questions are optional.")
            wiredRating.copeCard(padding: 16)
            yesNo("Were your thoughts racing?", selection: $model.racingThoughts)
            yesNo("Did you need less sleep than usual?", selection: $model.decreasedSleepNeed)
        }
    }

    private func yesNo(_ question: String, selection: Binding<Bool?>) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(question).font(CopeFont.bodyStrong)
            HStack {
                ForEach([true, false], id: \.self) { answer in
                    choice(answer ? "Yes" : "No", selected: selection.wrappedValue == answer) {
                        selection.wrappedValue = selection.wrappedValue == answer ? nil : answer
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var triggersStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            prompt("What shaped today?", "Choose any that fit and rate their impact, or skip this step.")
            if model.triggerOptions.isEmpty && model.triggers.isEmpty {
                Text("No options available right now. You can continue.")
                    .font(CopeFont.body)
            }
            LazyVGrid(columns: choiceColumns, spacing: 9) {
                ForEach(model.triggerOptions.sorted { $0.value < $1.value }, id: \.key) { id, name in
                    choice(name, selected: model.triggers.contains(id)) {
                        toggle(id, in: \.triggers)
                    }
                    .disabled(model.triggers.count >= 20 && !model.triggers.contains(id))
                }
            }
            ForEach(model.triggers.sorted(), id: \.self) { id in
                rating(model.triggerOptions[id] ?? "Saved trigger", id: "trigger.\(id)",
                       low: "Slight", high: "Strong", value: Binding(
                        get: { model.triggerSeverities[id] },
                        set: { model.triggerSeverities[id] = $0 }
                       ))
                       .copeCard(padding: 16)
                if model.triggerOptions[id] == nil {
                    Button("Remove saved trigger") { model.triggers.remove(id) }
                }
            }
        }
    }

    private var choiceColumns: [GridItem] {
        Array(repeating: GridItem(.flexible(), spacing: 9), count: typeSize.isAccessibilitySize ? 1 : 2)
    }

    private func choice(_ text: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button {
            action()
            selectionCount += 1
        } label: {
            HStack(spacing: 6) {
                if selected { Image(systemName: "checkmark").accessibilityHidden(true) }
                Text(text).fixedSize(horizontal: false, vertical: true)
            }
            .font(CopeFont.bodyStrong)
            .foregroundStyle(selected ? CopeColor.surface : CopeColor.ink)
            .padding(.horizontal, 14).padding(.vertical, 9)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(selected ? CopeColor.brandInk : CopeColor.surface,
                        in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(CopeColor.line))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var safetyStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            prompt("Your safety", "Over the past day, have you had thoughts that you'd be better off not alive, or of hurting yourself?")
            VStack(spacing: 9) {
                ForEach(Self.safetyOptions.indices, id: \.self) { value in
                    let selected = model.suicidalIdeation == value
                    Button {
                        model.suicidalIdeation = value
                    } label: {
                        HStack(spacing: 10) {
                            Text(Self.safetyOptions[value])
                                .font(CopeFont.bodyStrong).multilineTextAlignment(.leading)
                            Spacer()
                            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(CopeColor.brandInk)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, 14).padding(.vertical, 12)
                        .frame(minHeight: 52)
                        .background(selected ? CopeColor.brandSoft : CopeColor.surface,
                                    in: RoundedRectangle(cornerRadius: 16))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("checkin.safety.\(value)")
                }
            }
            if model.siElevated { escalationCard }
            if model.suicidalIdeation != nil {
                Button("Leave unanswered") { model.suicidalIdeation = nil }
                    .tint(CopeColor.brandInk).frame(minHeight: 44)
            } else {
                Text("You can continue without answering. Support is available either way.")
                    .font(CopeFont.body).foregroundStyle(CopeColor.ink2)
            }
        }
    }

    private static let safetyOptions = ["Not at all", "Fleeting, passing thoughts", "Some of the time", "A lot of the time"]

    private var escalationCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Thank you for telling us. This beta is unmonitored. Support is available without submitting.")
                .font(CopeFont.bodyStrong)
                .fixedSize(horizontal: false, vertical: true)
            CrisisResources()
        }
        .id("checkin.resources")
    }

    private var reflectionStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 18) {
            prompt("Anything to add?", "These words go with your check-in. For a private note on this iPhone, use A note for later on Today.")
            VStack(alignment: .leading, spacing: 12) {
                TextField("A moment from today…", text: $model.note, axis: .vertical)
                    .font(CopeFont.body)
                    .lineLimit(3...6)
                    .textFieldStyle(.plain)
                    .accessibilityIdentifier("checkin.note")
                    .disabled(isDictating)
                DictationControl(text: $model.note, isActive: $isDictating, field: "check-in notes")
                Divider()
                if model.note.utf16.count > 1000 {
                    Text("Shorten your note before sending.").font(CopeFont.bodyStrong)
                }
                Text("\(model.note.utf16.count) / 1000")
                    .font(CopeFont.caption)
                    .foregroundStyle(CopeColor.ink2)
            }
            .copeCard(padding: 16)
            if model.siElevated { escalationCard }
            recapCard
        }
    }

    private var recapCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your answers").font(CopeFont.sectionTitle)
            VStack(spacing: 0) {
                ForEach(model.steps.filter { $0 != .reflection }, id: \.self) { step in
                    if step != .mood { Divider() }
                    Button { model.editFromReview(step) } label: {
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(step.title).font(CopeFont.bodyStrong)
                                Text(recap(step)).font(CopeFont.body).foregroundStyle(CopeColor.ink2)
                            }
                            Spacer()
                            Image(systemName: "pencil").foregroundStyle(CopeColor.brandInk)
                                .accessibilityHidden(true)
                        }
                        .multilineTextAlignment(.leading)
                        .padding(.vertical, 12)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("checkin.review.\(step.rawValue)")
                    .accessibilityHint("Edit this answer.")
                    .disabled(isDictating)
                }
            }
            .copeCard(padding: 16)
        }
    }

    private func recap(_ step: Step) -> String {
        var parts = [String]()
        switch step {
        case .mood, .anxiety:
            if let answer = quickValue(step) { parts.append(answer) }
        case .sleep:
            if let hours = model.sleepHours { parts.append(duration(hours)) }
            if let quality = model.sleepQuality { parts.append("Quality \(quality)/5") }
            if let latency = model.sleepLatencyMinutes { parts.append("\(latency) min to fall asleep") }
        case .feelings:
            parts = model.feelings.sorted().map { $0.replacingOccurrences(of: "_", with: " ").capitalized }
        case .energy:
            if let energy = model.energy { parts.append("Energy \(energy)/10") }
            if let loss = model.anhedonia { parts.append("Loss of interest \(loss)/10") }
        case .body:
            parts = model.bodyRegions.sorted().map(\.capitalized)
            if model.bodyAllOver == true { parts.append("All over") }
        case .mania:
            if let mania = model.mania { parts.append("Wired energy \(mania)/10") }
            if let racing = model.racingThoughts { parts.append(racing ? "Racing thoughts" : "No racing thoughts") }
            if let less = model.decreasedSleepNeed { parts.append(less ? "Needed less sleep" : "Didn’t need less sleep") }
        case .triggers:
            for key in model.triggers.sorted() {
                if let value = model.triggerSeverities[key] { parts.append("\(model.triggerOptions[key] ?? "Saved trigger") \(value)/10") }
            }
        case .safety:
            if let value = model.suicidalIdeation, Self.safetyOptions.indices.contains(value) {
                parts.append(Self.safetyOptions[value])
            }
        default: break
        }
        return parts.isEmpty ? "Unanswered" : parts.joined(separator: " · ")
    }

    // MARK: Bits

    private func toggle(_ value: String, in keyPath: ReferenceWritableKeyPath<CheckInViewModel, Set<String>>) {
        if model[keyPath: keyPath].contains(value) {
            model[keyPath: keyPath].remove(value)
        } else {
            model[keyPath: keyPath].insert(value)
        }
    }
}

private struct SleepDurationPicker: View {
    @Environment(\.dismiss) private var dismiss
    @State private var hours: Int
    @State private var minutes: Int
    let onChoose: (Double) -> Void

    init(initial: Double?, onChoose: @escaping (Double) -> Void) {
        _hours = State(initialValue: initial.map(Int.init) ?? -1)
        _minutes = State(initialValue: initial.map { Int($0 * 60) % 60 } ?? 0)
        self.onChoose = onChoose
    }

    var body: some View {
        VStack(spacing: 16) {
            HStack {
                Text("Hours slept").font(CopeFont.title)
                Spacer()
                Button("Cancel") { dismiss() }.frame(minHeight: 44)
            }
            HStack {
                Picker("Hours", selection: $hours) {
                    Text("Hours").tag(-1)
                    ForEach(0...24, id: \.self) { Text("\($0) h").tag($0) }
                }
                .accessibilityIdentifier("checkin.sleep.hours")
                Picker("Minutes", selection: $minutes) {
                    ForEach([0, 15, 30, 45], id: \.self) { Text("\($0) min").tag($0) }
                }
                .disabled(hours == 24)
                .accessibilityIdentifier("checkin.sleep.minutes")
            }
            #if os(iOS)
            .pickerStyle(.wheel)
            #endif
            .onChange(of: hours) { _, hour in if hour == 24 { minutes = 0 } }
            Button("Use this duration") {
                guard hours >= 0 else { return }
                onChoose(Double(hours) + (hours == 24 ? 0 : Double(minutes) / 60))
                dismiss()
            }
            .buttonStyle(.copePrimary)
            .disabled(hours < 0)
            .accessibilityIdentifier("checkin.sleep.confirm")
        }
        .padding(CopeSpacing.screenH)
        .foregroundStyle(CopeColor.ink)
        .tint(CopeColor.brandInk)
        .presentationDetents([.height(420), .large])
    }
}
