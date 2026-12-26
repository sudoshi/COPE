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
    private let onSubmit: (CheckInResult) async throws -> Void

    public init(initial: CheckInResult?, onSubmit: @escaping (CheckInResult) async throws -> Void) {
        self.onSubmit = onSubmit
        let viewModel = CheckInViewModel(isBipolar: false)
        if let initial {
            viewModel.mood = Double(initial.mood)
            viewModel.sleepHours = initial.sleepHours
            viewModel.anxiety = Double(initial.anxiety)
            viewModel.suicidalIdeation = initial.suicidalIdeation
            viewModel.note = initial.note
        }
        _model = State(initialValue: viewModel)
    }

    public var body: some View {
        @Bindable var model = model
        VStack(spacing: 0) {
            topBar.disabled(isDictating)
            ScrollView {
                stepContent
                    .padding(.horizontal, 24)
                    .padding(.top, 4)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .id(model.stepIndex) // re-trigger entrance animation per step
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            }
            footer
        }
        .disabled(sending)
        .interactiveDismissDisabled(sending)
        .alert("Submission unconfirmed", isPresented: $failed) {
            Button("Review answers", role: .cancel) {}
        } message: {
            Text("Your answers are still here. Check your connection and try again. Nobody monitors this beta.")
        }
        .copePhotoBackdrop(reduceMotion: reduceMotion)
        .copeFullCover(isPresented: $showSafety) { SafetyPlanView() }
    }

    // MARK: Chrome

    private var topBar: some View {
        @Bindable var model = model
        return VStack(spacing: 14) {
            HStack(spacing: 14) {
                circleButton("chevron.left") { if model.goBack() { dismiss() } }
                Text(model.stepLabel)
                    .copeSectionLabel(CopeColor.ink2)
                    .frame(maxWidth: .infinity)
                circleButton("xmark") { dismiss() }
            }
            #if os(iOS)
            StepTrail(steps: model.steps.map(\.title), selection: $model.stepIndex,
                      reached: furthestStep, showsCaption: false, style: .cope)
                .accessibilityIdentifier("checkin.trail")
                .onChange(of: model.stepIndex, initial: true) { _, step in
                    furthestStep = max(furthestStep, step)
                }
            #else
            CopeProgressBar(progress: model.progress)
            #endif
        }
        .padding(.horizontal, 20)
        .padding(.top, 6)
        .padding(.bottom, 12)
    }

    private func circleButton(_ systemName: String, action: @escaping () -> Void) -> some View {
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
        let noteTooLong = model.isLastStep && model.note.utf16.count > 1000
        #if os(iOS)
        CopeCommitButton(model.ctaTitle, isLoading: sending, isDisabled: noteTooLong || isDictating, action: advance)
        #else
        Button(sending ? "Submitting…" : model.ctaTitle, action: advance)
            .disabled(noteTooLong)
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
                    failed = true
                }
            }
        }
    }

    // MARK: Step router

    @ViewBuilder
    private var stepContent: some View {
        switch model.currentStep {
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

    private var moodStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 0) {
            prompt("Where's your mood right now?", "Drag to the place that feels most true. There's no wrong answer.")
            MoodDial(value: model.moodValue)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
            Text(CopeMood.word(for: model.moodValue))
                .font(CopeFont.numberMedium).foregroundStyle(CopeColor.ink)
                .frame(maxWidth: .infinity)
            Text("\(model.moodValue) out of 10")
                .font(CopeFont.figtree(13)).foregroundStyle(CopeColor.ink2)
                .frame(maxWidth: .infinity).padding(.top, 4).padding(.bottom, 20)
            GradientSlider.mood(value: $model.mood)
            endLabels("Really low", "Really good")
        }
    }

    private var feelingsStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("When you sit with it, what's there?", "Pick any words that fit — even ones that seem to contradict. Naming it helps your team understand.")
            FlowLayout(spacing: 9) {
                ForEach(CheckInViewModel.feelingWords, id: \.self) { word in
                    ChoiceChip(word, isSelected: model.feelings.contains(word)) { toggle(word, in: \.feelings) }
                }
            }
            hint("Can't find the word? You can write it your own way at the end.")
        }
    }

    private var sleepStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("How did you sleep?", "Sleep is one of the strongest signals for how the days ahead may go.")
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("Hours slept").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                    Spacer()
                    Text(sleepText).font(CopeFont.numberMedium).foregroundStyle(CopeColor.teal)
                }
                GradientSlider.teal(value: $model.sleepHours, in: 0...24, step: 0.5)
            }
            .copeCard(padding: 20)
        }
    }

    private var energyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("Energy & interest", "How much do things feel within reach today?")
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("Energy").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                    Spacer()
                    Text(model.energyWord).font(CopeFont.body).foregroundStyle(CopeColor.ink2)
                }
                GradientSlider.teal(value: $model.energy, in: 0...10, step: 1)
            }
            .copeCard(padding: 20)
            VStack(alignment: .leading, spacing: 12) {
                Text("Did things you usually enjoy still feel good?")
                    .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                SegmentedChoice([(0, "Yes, mostly"), (1, "A little less"), (2, "Not really")], selection: $model.anhedonia)
            }
            .copeCard(padding: 20)
        }
    }

    private var anxietyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("How anxious are you feeling?", "Including any worry, restlessness, or tension in your body.")
            VStack(spacing: 20) {
                Text(model.anxietyWord)
                    .font(CopeFont.numberMedium).foregroundStyle(CopeColor.ink)
                    .frame(maxWidth: .infinity)
                GradientSlider.clay(value: $model.anxiety, in: 1...10, step: 1)
                endLabels("Calm", "Very anxious")
            }
            .copeCard(padding: 22)
        }
    }

    private var bodyStep: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 14) {
            prompt("Where do you feel it?", "Hard feelings often live in the body. Tap anywhere you notice tension, heaviness, or unease.")
            BodyMapView(selected: $model.bodyRegions)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
            Text(model.bodySummary)
                .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.tealInk)
                .frame(maxWidth: .infinity)
            HStack {
                Spacer()
                ChoiceChip("It's all over", isSelected: model.bodyAllOver) { model.bodyAllOver.toggle() }
                Spacer()
            }
            .padding(.top, 6)
        }
    }

    private var maniaStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Tailored to your care plan")
                .font(CopeFont.figtree(11.5, .semibold))
                .foregroundStyle(CopeColor.clay)
                .padding(.horizontal, 11).padding(.vertical, 5)
                .background(CopeColor.claySoft)
                .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            prompt("Any racing or speeding up?", "Thoughts moving fast, less need for sleep, or feeling unusually energized.")
            VStack(spacing: 10) {
                StackedOption("Not at all", subtitle: "Steady, like usual", isSelected: model.mania == 0) { model.mania = 0 }
                StackedOption("A little", subtitle: "Noticing some speed", isSelected: model.mania == 1) { model.mania = 1 }
                StackedOption("Quite a bit", subtitle: "Hard to slow down", isSelected: model.mania == 2) { model.mania = 2 }
            }
        }
    }

    private var triggersStep: some View {
        VStack(alignment: .leading, spacing: 14) {
            prompt("What's weighing on today?", "Tap anything present. This stays between you and your care team.")
            FlowLayout(spacing: 9) {
                ForEach(CheckInViewModel.triggerWords, id: \.self) { word in
                    ChoiceChip(word, isSelected: model.triggers.contains(word)) { toggle(word, in: \.triggers) }
                }
            }
        }
    }

    private var safetyStep: some View {
        VStack(alignment: .leading, spacing: 16) {
            prompt("One gentle, important question", "Over the past day, have you had thoughts that you'd be better off not alive, or of hurting yourself?")
            VStack(spacing: 9) {
                StackedOption("Not at all", isSelected: model.suicidalIdeation == 0) { model.suicidalIdeation = 0 }
                StackedOption("Fleeting, passing thoughts", isSelected: model.suicidalIdeation == 1) { model.suicidalIdeation = 1 }
                StackedOption("Some of the time", isSelected: model.suicidalIdeation == 2) { model.suicidalIdeation = 2 }
                StackedOption("A lot of the time", isSelected: model.suicidalIdeation == 3) { model.suicidalIdeation = 3 }
            }
            if model.siElevated {
                escalationCard
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.easeOut(duration: 0.25), value: model.siElevated)
    }

    private var escalationCard: some View {
        FeatureCard(tint: .clay) {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Thank you for telling us.")
                        .font(CopeFont.sectionTitle).foregroundStyle(CopeColor.ink)
                    Text("This beta is unmonitored. You can open support resources without submitting.")
                        .font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Button("View crisis support") { showSafety = true }
                    .buttonStyle(.plain)
                    .font(CopeFont.bodyStrong).foregroundStyle(.white)
                    .frame(maxWidth: .infinity).padding(.vertical, 13)
                    .background(CopeColor.clay)
                    .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
            }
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
            recapRow("Mood") {
                HStack(spacing: 8) {
                    Circle().fill(CopeMood.color(for: model.moodValue)).frame(width: 13, height: 13)
                    Text("\(model.moodValue) · \(CopeMood.word(for: model.moodValue))")
                        .font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                }
            }
            recapRow("Sleep") { Text(sleepText).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink) }
            recapRow("Anxiety") { Text(model.anxietyWord).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink) }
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

    private func endLabels(_ left: String, _ right: String) -> some View {
        HStack {
            Text(left)
            Spacer()
            Text(right)
        }
        .font(CopeFont.figtree(11.5))
        .foregroundStyle(CopeColor.ink2)
        .padding(.top, 10)
    }

    private func hint(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "square.and.pencil").font(.system(size: 13))
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .font(CopeFont.caption).foregroundStyle(CopeColor.ink2)
        .padding(.top, 10)
    }

    private var sleepText: String {
        let h = model.sleepHours
        return h.rounded() == h ? "\(Int(h))h" : String(format: "%.1fh", h)
    }

    private func toggle(_ value: String, in keyPath: ReferenceWritableKeyPath<CheckInViewModel, Set<String>>) {
        if model[keyPath: keyPath].contains(value) {
            model[keyPath: keyPath].remove(value)
        } else {
            model[keyPath: keyPath].insert(value)
        }
    }
}
