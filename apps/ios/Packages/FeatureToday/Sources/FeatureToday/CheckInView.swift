import SwiftUI
import DesignSystem
#if os(iOS)
import SwiftPieces
#endif

public struct CheckInView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var model: CheckInViewModel
    @State private var showSafety = false
    @State private var furthestStep = 0

    @State private var isDictating = false
    @State private var sending = false
    @State private var failed = false
    @State private var failureMessage = ""
    @Environment(\.dynamicTypeSize) private var typeSize
    private let onSubmit: (CheckInResult) async throws -> Void

    public init(
        initial: CheckInResult?, defaultMode: CheckInMode, bipolarEnabled: Bool,
        triggerOptions: [String: String], preferredPeriod: CheckInPeriod = .day, onSubmit: @escaping (CheckInResult) async throws -> Void
    ) {
        self.onSubmit = onSubmit
        _model = State(initialValue: CheckInViewModel(
            initial: initial, defaultMode: defaultMode,
            bipolarEnabled: bipolarEnabled, triggerOptions: triggerOptions, preferredPeriod: preferredPeriod
        ))
    }

    public var body: some View {
        VStack(spacing: 0) {
            topBar
            ScrollView {
                stepContent
                    .padding(.horizontal, 24)
                    .padding(.top, 4)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .id(model.currentStep)
            .disabled(sending)
            footer.disabled(sending)
        }
        .interactiveDismissDisabled(sending)
        .alert("Submission unconfirmed", isPresented: $failed) {
            Button("Review answers", role: .cancel) {}
        } message: {
            Text(failureMessage)
        }
        .copePhotoBackdrop(reduceMotion: reduceMotion)
        .copeFullCover(isPresented: $showSafety) { SafetyPlanView() }
    }

    // MARK: Chrome

    private var topBar: some View {
        @Bindable var model = model
        return VStack(spacing: 14) {
            HStack(spacing: 14) {
                circleButton("chevron.left", "Back") { if model.goBack() { dismiss() } }
                    .disabled(isDictating || sending)
                Text(model.stepLabel)
                    .copeSectionLabel(CopeColor.ink2)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("checkin.step.\(model.currentStep.rawValue)")
                    .accessibilityAddTraits(.isHeader)
                circleButton("heart.circle", "Crisis support") { showSafety = true }
                circleButton("xmark", "Close") { dismiss() }
                    .disabled(isDictating || sending)
            }
            if model.mode == .full {
                #if os(iOS)
                StepTrail(steps: model.steps.map(\.title), selection: $model.stepIndex,
                          reached: furthestStep, showsCaption: false, style: .cope)
                    .disabled(isDictating || sending)
                    .accessibilityIdentifier("checkin.trail")
                    .onChange(of: model.stepIndex, initial: true) { _, step in
                        furthestStep = max(furthestStep, step)
                    }
                #else
                CopeProgressBar(progress: Double(model.stepIndex + 1) / Double(model.steps.count))
                #endif
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 6)
        .padding(.bottom, 12)
    }

    private func circleButton(_ systemName: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(CopeColor.ink)
                .frame(width: 44, height: 44)
                .background(CopeColor.surface)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(CopeColor.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private var footer: some View {
        continueButton
        .accessibilityIdentifier("checkin.next")
        .padding(.horizontal, 24)
        .padding(.top, 14)
        .padding(.bottom, 20)
        .background(CopeColor.canvas.opacity(0.86))
    }

    @ViewBuilder
    private var continueButton: some View {
        let disabled = !model.canAdvance || isDictating
        #if os(iOS)
        CopeCommitButton(model.ctaTitle, isLoading: sending, isDisabled: disabled, action: advance)
        #else
        Button(sending ? "Submitting…" : model.ctaTitle, action: advance)
            .disabled(disabled)
            .buttonStyle(.copePrimary)
        #endif
    }

    private func advance() {
        guard !sending, !isDictating else { return }
        if model.advance() {
            sending = true
            Task {
                defer { sending = false }
                do {
                    try await onSubmit(model.result)
                    dismiss()
                } catch {
                    failureMessage = (error as? LocalizedError)?.errorDescription
                        ?? "Your answers are still here. Check your connection and try again. Nobody monitors this beta."
                    failed = true
                }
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
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(CopeFont.question)
                .foregroundStyle(CopeColor.ink)
                .fixedSize(horizontal: false, vertical: true)
            Text(subtitle)
                .font(CopeFont.body)
                .foregroundStyle(CopeColor.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Steps

    private func changeMode(_ mode: CheckInMode, _ title: String, id: String) -> some View {
        Button {
            furthestStep = 0
            model.select(mode)
        } label: {
            Text(title)
                .font(CopeFont.bodyStrong)
                .foregroundStyle(CopeColor.tealInk)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(CopeColor.tealSoft, in: RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("checkin.\(id)")
    }

    private var heavyLink: some View {
        changeMode(.heavyDay, "Today feels too heavy for questions", id: "heavy")
    }

    private var heavyStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            prompt("You can leave it here.", "Log a heavy day without sending any scores or notes. You can add more detail later.")
            Text("Nobody monitors this beta. Saving a check-in does not request help.")
                .foregroundStyle(CopeColor.ink).font(CopeFont.body)
            changeMode(.quick, "Quick check-in", id: "quick")
            changeMode(.full, "Add more detail", id: "full")
            CrisisResources()
        }
    }

    private var quickStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 12) {
            heavyLink
            if model.split {
                Picker("Check-in period", selection: $model.period) {
                    Text("AM sleep").tag(CheckInPeriod.am)
                    Text("PM mood").tag(CheckInPeriod.pm)
                    Text("Both").tag(CheckInPeriod.day)
                }.pickerStyle(.segmented).accessibilityIdentifier("checkin.period")
                if model.period != .day { Text("Only these answers will change for today.").font(.footnote) }
            }
            if model.period != .am {
                rating("Mood", id: "mood", low: "Low", high: "Good", value: $model.mood)
            }
            if model.period != .pm { sleepHours }
            if model.period != .am {
                rating("Anxiety", id: "anxiety", low: "Calm", high: "Very anxious", value: $model.anxiety)
                if model.bipolarEnabled { wiredRating }
            }
            if model.hasExtraDetails {
                Text("Saving a quick check-in will leave out your extra answers. Choose Add more detail to include them.")
                    .font(CopeFont.body).foregroundStyle(CopeColor.ink)
            }
            changeMode(.full, "Add more detail", id: "full")
        }
    }

    private func rating(_ title: String, id: String, low: String, high: String,
                        value: Binding<Int?>, maximum: Int = 10) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                .accessibilityAddTraits(.isHeader)
            HStack {
                Text("1 · \(low)")
                Spacer()
                Text("\(maximum) · \(high)")
            }
            .font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
            LazyVGrid(columns: numberColumns, spacing: 4) {
                ForEach(1...maximum, id: \.self) { number in
                    numberButton(number, selected: value.wrappedValue == number) {
                        value.wrappedValue = number
                    }
                    .accessibilityIdentifier("checkin.\(id).\(number)")
                    .accessibilityLabel("\(title), \(number) of \(maximum)")
                }
            }
        }
        .copeCard(padding: 12)
    }

    private var numberColumns: [GridItem] {
        Array(repeating: GridItem(.flexible(minimum: 44), spacing: 4),
              count: typeSize.isAccessibilitySize ? 3 : 5)
    }

    private func numberButton(_ number: Int, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text("\(number)")
                .font(.body.weight(selected ? .bold : .medium))
                .foregroundStyle(selected ? CopeColor.surface : CopeColor.ink)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(selected ? CopeColor.tealInk : CopeColor.surface2, in: RoundedRectangle(cornerRadius: 10))
                .overlay(alignment: .bottom) {
                    if selected { Capsule().fill(CopeColor.surface).frame(width: 14, height: 2).padding(.bottom, 4) }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var moodStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            heavyLink
            changeMode(.quick, "Quick check-in", id: "quick")
            prompt("Where’s your mood right now?", "Pick the number that feels closest.")
            rating("Mood", id: "mood", low: "Really low", high: "Really good", value: $model.mood)
            if let mood = model.mood {
                MoodDial(value: mood).frame(maxWidth: .infinity).accessibilityHidden(true)
            }
        }
    }

    private var feelingsStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            prompt("What are you feeling?", "Choose any words that fit, or continue without choosing.")
            FlowLayout(spacing: 9) {
                ForEach(CheckInViewModel.feelingWords, id: \.key) { word in
                    ChoiceChip(word.label, isSelected: model.feelings.contains(word.key)) {
                        toggle(word.key, in: \.feelings)
                    }
                }
            }
        }
    }

    private func duration(_ hours: Double) -> String {
        let minutes = Int((hours * 60).rounded())
        return minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m"
    }

    private var sleepHours: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Hours slept").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                Spacer()
                Menu {
                    ForEach(0...24, id: \.self) { hour in
                        if hour == 24 {
                            Button("24h") { model.sleepHours = 24 }
                        } else {
                            Menu("\(hour)h") {
                                ForEach(0..<4, id: \.self) { quarter in
                                    let hours = Double(hour) + Double(quarter) / 4
                                    Button(duration(hours)) { model.sleepHours = hours }
                                }
                            }
                        }
                    }
                } label: {
                    Label(model.sleepHours.map(duration) ?? "Other", systemImage: "chevron.down")
                        .frame(minHeight: 44)
                }
                .tint(CopeColor.tealInk)
                .accessibilityIdentifier("checkin.sleep.precise")
                .accessibilityHint("Choose sleep in 15-minute intervals.")
            }
            LazyVGrid(columns: numberColumns, spacing: 4) {
                ForEach(5...9, id: \.self) { hour in
                    numberButton(hour, selected: model.sleepHours == Double(hour)) {
                        model.sleepHours = Double(hour)
                    }
                    .accessibilityIdentifier("checkin.sleep.\(hour)")
                    .accessibilityLabel("\(hour) hours of sleep")
                }
            }
        }
        .copeCard(padding: 12)
    }

    private var sleepStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("How did you sleep?", "Choose your hours. The remaining questions are optional.")
            sleepHours
            rating("Sleep quality", id: "sleepQuality", low: "Restless", high: "Restful",
                   value: $model.sleepQuality, maximum: 5)
            VStack(alignment: .leading, spacing: 8) {
                Stepper {
                    Text(model.sleepLatencyMinutes.map { "Time to fall asleep · \($0) min" } ?? "Time to fall asleep")
                        .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                } onIncrement: {
                    model.sleepLatencyMinutes = min(720, (model.sleepLatencyMinutes ?? 0) + 5)
                } onDecrement: {
                    model.sleepLatencyMinutes = model.sleepLatencyMinutes.map { max(0, $0 - 5) }
                }
                Button(model.sleepLatencyMinutes == nil ? "Right away (0 min)" : "Clear time") {
                    model.sleepLatencyMinutes = model.sleepLatencyMinutes == nil ? 0 : nil
                }
                .tint(CopeColor.tealInk)
            }
            .copeCard(padding: 16)
        }
    }

    private var energyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("Energy & interest", "Answer either question or skip both.")
            rating("Energy", id: "energy", low: "Depleted", high: "Abundant", value: $model.energy)
            rating("Loss of interest in things you enjoy", id: "anhedonia",
                   low: "None", high: "Very strong", value: $model.anhedonia)
        }
    }

    private var anxietyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("How anxious are you feeling?", "Include any worry, restlessness, or tension.")
            rating("Anxiety", id: "anxiety", low: "Calm", high: "Very anxious", value: $model.anxiety)
        }
    }

    private var bodyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("Where do you feel it?", "Tap the figure or select any areas below. This is optional.")
            BodyMapView(selected: $model.bodyRegions)
                .frame(maxWidth: .infinity)
                .accessibilityHidden(true)
            FlowLayout(spacing: 9) {
                ForEach(CheckInViewModel.bodyOrder, id: \.self) { region in
                    ChoiceChip(region.capitalized, isSelected: model.bodyRegions.contains(region)) {
                        toggle(region, in: \.bodyRegions)
                    }
                }
                ChoiceChip("All over", isSelected: model.bodyAllOver == true) {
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
        return VStack(alignment: .leading, spacing: 14) {
            prompt("Any speeding up?", "Choose a number for wired energy. The other questions are optional.")
            wiredRating
            Text("Were your thoughts racing?").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
            SegmentedChoice([(true, "Yes"), (false, "No")], selection: $model.racingThoughts)
            Text("Did you need less sleep than usual?").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
            SegmentedChoice([(true, "Yes"), (false, "No")], selection: $model.decreasedSleepNeed)
        }
    }

    private var triggersStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            prompt("What’s weighing on today?", "Optional. Choose any that fit, then rate their impact.")
            if model.triggerOptions.isEmpty && model.triggers.isEmpty {
                Text("No options available right now. You can continue.")
                    .font(CopeFont.body).foregroundStyle(CopeColor.ink)
            }
            FlowLayout(spacing: 9) {
                ForEach(model.triggerOptions.keys.sorted(), id: \.self) { id in
                    ChoiceChip(model.triggerOptions[id] ?? "Trigger", isSelected: model.triggers.contains(id)) {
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
                if model.triggerOptions[id] == nil {
                    Button("Remove saved trigger") { model.triggers.remove(id) }
                }
            }
        }
    }

    private var safetyStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            prompt("One gentle, important question", "Over the past day, have you had thoughts that you'd be better off not alive, or of hurting yourself?")
            VStack(spacing: 9) {
                StackedOption("Not at all", isSelected: model.suicidalIdeation == 0) { model.suicidalIdeation = 0 }
                    .accessibilityIdentifier("checkin.safety.0")
                StackedOption("Fleeting, passing thoughts", isSelected: model.suicidalIdeation == 1) { model.suicidalIdeation = 1 }
                    .accessibilityIdentifier("checkin.safety.1")
                StackedOption("Some of the time", isSelected: model.suicidalIdeation == 2) { model.suicidalIdeation = 2 }
                    .accessibilityIdentifier("checkin.safety.2")
                StackedOption("A lot of the time", isSelected: model.suicidalIdeation == 3) { model.suicidalIdeation = 3 }
                    .accessibilityIdentifier("checkin.safety.3")
            }
            if model.siElevated {
                escalationCard
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.25), value: model.siElevated)
    }

    private var escalationCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Thank you for telling us. This beta is unmonitored. Support is available without submitting.")
                .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                .fixedSize(horizontal: false, vertical: true)
            CrisisResources()
        }
    }

    private var reflectionStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 18) {
            prompt("Anything you want to add?", "Optional. A sentence, a feeling, a moment from your day.")
            VStack(alignment: .leading, spacing: 12) {
                TextField("Today felt a little lighter than yesterday…", text: $model.note, axis: .vertical)
                    .font(CopeFont.body).foregroundStyle(CopeColor.ink)
                    .lineLimit(3...6)
                    .textFieldStyle(.plain)
                    .accessibilityIdentifier("checkin.note")
                    .disabled(isDictating)
                DictationControl(text: $model.note, isActive: $isDictating, field: "check-in notes")
                Divider().overlay(CopeColor.line2)
                Text("\(model.note.utf16.count) / 1000")
                    .font(CopeFont.caption)
                    .foregroundStyle(model.note.utf16.count > 1000 ? CopeColor.clay : CopeColor.ink2)
            }
            .copeCard(padding: 16)
            if model.siElevated { escalationCard }
            recapCard
        }
    }

    private var recapCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Your check-in").copeSectionLabel(CopeColor.ink2)
            if let mood = model.mood { recapRow("Mood") { Text("\(mood) / 10") } }
            if let sleep = model.sleepHours { recapRow("Sleep") { Text(duration(sleep)) } }
            if let anxiety = model.anxiety { recapRow("Anxiety") { Text("\(anxiety) / 10") } }
            if model.bipolarEnabled, let mania = model.mania {
                recapRow("Wired energy") { Text("\(mania) / 10") }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CopeColor.surface2)
        .clipShape(RoundedRectangle(cornerRadius: CopeRadius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: CopeRadius.card, style: .continuous).strokeBorder(CopeColor.line, lineWidth: 1))
    }

    private func recapRow<Trailing: View>(_ label: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack {
            Text(label).font(CopeFont.body).foregroundStyle(CopeColor.ink2)
            Spacer()
            trailing()
        }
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
