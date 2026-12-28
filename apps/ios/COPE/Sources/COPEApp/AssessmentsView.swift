import SwiftUI
import CopeCore
import DesignSystem
import FeatureToday

struct AssessmentHistoryRow: Decodable, Sendable {
    let scale: String
    let score: Int
    let completed_at: String
}

@MainActor
final class AssessmentsViewModel: ObservableObject {
    @Published private(set) var isLoading = false
    @Published private(set) var isSubmitting = false
    @Published private(set) var pending: [PendingAssessment] = []
    @Published private(set) var previousScores: [AssessmentScale: Int] = [:]
    @Published private(set) var lastSubmission: AssessmentSubmissionResult?
    @Published private(set) var lastScoredResult: ScoreResult?
    @Published private(set) var lastReliableChange: ReliableChangeAssessment?
    @Published private(set) var requiresSafetyHandoff = false
    @Published private(set) var selectedScale: AssessmentScale = .phq9
    @Published private(set) var selectedRequestCue: AssessmentRequestCue?
    @Published var currentQuestionIndex = 0
    @Published var answers: [String: Int] = [:]
    @Published var notes = ""
    @Published var errorMessage: String?

    private let apiClient: APIClient

    init(apiClient: APIClient) {
        self.apiClient = apiClient
        select(scale: .phq9)
    }

    var instrument: AssessmentInstrumentDefinition {
        AssessmentCatalog.definition(for: selectedScale)
    }

    var currentItem: AssessmentItemDefinition? {
        let items = instrument.items
        guard items.indices.contains(currentQuestionIndex) else { return nil }
        return items[currentQuestionIndex]
    }

    var isComplete: Bool {
        instrument.items.allSatisfy { answers[$0.key] != nil }
    }

    var computedResult: ScoreResult? {
        guard isComplete else { return nil }
        return try? ClinicalScoring.scoreAssessment(scale: selectedScale, itemResponses: answers)
    }

    /// True immediately when a suicide / self-harm item is endorsed (> 0),
    /// without waiting for assessment completion or network submission.
    var liveSafetyHandoff: Bool {
        switch selectedScale {
        case .phq9: return (answers["q9"] ?? 0) > 0
        case .qidsSr: return (answers["q12"] ?? 0) > 0
        case .cssrs: return answers.values.contains(where: { $0 > 0 })
        default: return false
        }
    }

    private func isSuicideItem(key: String) -> Bool {
        switch selectedScale {
        case .phq9: return key == "q9"
        case .qidsSr: return key == "q12"
        case .cssrs: return true
        default: return false
        }
    }

    func display(for scale: AssessmentScale) -> AssessmentDisplayCopy {
        pending.first { $0.scale == scale.rawValue }?.display
            ?? AssessmentDisplayCopy.fallback(for: scale.rawValue)
    }

    var selectedDisplay: AssessmentDisplayCopy {
        display(for: selectedScale)
    }

    func requestCue(for scale: AssessmentScale) -> AssessmentRequestCue? {
        pending.first { $0.scale == scale.rawValue }?.requestCue
    }

    /// Lead with the requested topics in the same order as the initial choice.
    /// The positions stay put while the person moves between questions.
    var topicOrder: [AssessmentScale] {
        var requested: [AssessmentScale] = []
        for item in pending where item.requestCue != nil {
            if let scale = AssessmentScale(rawValue: item.scale), !requested.contains(scale) {
                requested.append(scale)
            }
        }
        return requested + AssessmentScale.allCases.filter { !requested.contains($0) }
    }

    /// A refresh can update the list, but cannot attach an in-progress answer to a new request.
    func applyPending(_ items: [PendingAssessment], selectInitial: Bool = true) {
        pending = items
        guard selectInitial, answers.isEmpty, notes.isEmpty, !isSubmitting, lastSubmission == nil else { return }
        if let requested = items.first(where: { $0.requestCue != nil }),
           let scale = AssessmentScale(rawValue: requested.scale) {
            select(scale: scale)
        } else if let first = items.first,
                  let firstScale = AssessmentScale(rawValue: first.scale) {
            select(scale: firstScale)
        } else {
            selectedRequestCue = nil
        }
    }

    func load() async {
        guard !isLoading, !isSubmitting else { return }
        isLoading = true
        errorMessage = nil

        do {
            async let pendingTask = apiClient.pendingAssessments()
            async let historyTask: [AssessmentHistoryRow]? = try? await apiClient.liveRequest(
                path: "/api/v1/assessments",
                as: [AssessmentHistoryRow].self
            )
            let fetchedPending = try await pendingTask
            let fetchedHistory = await historyTask ?? []

            var priorMap: [AssessmentScale: Int] = [:]
            for row in fetchedHistory {
                if let scale = AssessmentScale(rawValue: row.scale), priorMap[scale] == nil {
                    priorMap[scale] = row.score
                }
            }
            previousScores = priorMap
            applyPending(fetchedPending, selectInitial: true)
        } catch {
            errorMessage = SessionViewModel.message(for: error)
        }

        isLoading = false
    }

    func select(scale: AssessmentScale) {
        guard !isSubmitting else { return }
        selectedScale = scale
        selectedRequestCue = requestCue(for: scale)
        currentQuestionIndex = 0
        answers = [:]
        notes = ""
        lastSubmission = nil
        lastScoredResult = nil
        lastReliableChange = nil
        requiresSafetyHandoff = false
        errorMessage = nil
    }

    func selectAnswer(_ value: Int, for key: String, autoAdvance: Bool = true) {
        answers[key] = value
        if value > 0 && isSuicideItem(key: key) {
            // Surface inline Safety Handoff immediately without auto-advancing away
            requiresSafetyHandoff = true
            return
        }
        if autoAdvance && currentQuestionIndex + 1 < instrument.items.count {
            currentQuestionIndex += 1
        }
    }

    func submit() async {
        guard !isSubmitting, lastSubmission == nil else { return }
        guard let scored = try? ClinicalScoring.scoreAssessment(scale: selectedScale, itemResponses: answers) else {
            errorMessage = "Please answer each question before sharing with your care team."
            return
        }

        isSubmitting = true
        errorMessage = nil
        let requestID = selectedRequestCue?.requestID
        let prior = previousScores[selectedScale]
        let needsSafety = ClinicalScoring.requiresSafetyHandoff(scale: selectedScale, result: scored)

        // Surface immediate Safety Handoff inline even before network round-trip completes
        requiresSafetyHandoff = needsSafety
        lastScoredResult = scored
        lastReliableChange = ReliableChange.evaluate(
            scale: selectedScale,
            latestScore: scored.total,
            previousScore: prior
        )

        do {
            let receipt = try await apiClient.submitAssessment(
                scale: selectedScale.rawValue,
                score: scored.total,
                itemResponses: answers,
                notes: notes.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                requestID: requestID
            )
            lastSubmission = receipt
            notes = ""
            previousScores[selectedScale] = scored.total
            pending.removeAll { $0.matchesSubmission(receipt, submittedRequestID: requestID) }
            if requestID != nil, receipt.requestFulfilled != true,
               let current = try? await apiClient.pendingAssessments() {
                applyPending(current, selectInitial: false)
            }
        } catch {
            errorMessage = SessionViewModel.message(for: error)
        }

        isSubmitting = false
    }
}

struct AssessmentsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.personalSafetyPlan) private var personalSafetyPlan
    @State private var isDictating = false
    @State private var switchTo: AssessmentScale?
    @State private var showingSleepGuide = false
    @StateObject private var model: AssessmentsViewModel

    init(apiClient: APIClient) {
        _model = StateObject(wrappedValue: AssessmentsViewModel(apiClient: apiClient))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if model.lastSubmission == nil {
                    scalePicker.disabled(isDictating || model.isSubmitting)
                }

                if model.requiresSafetyHandoff || model.liveSafetyHandoff {
                    safetyHandoffCard
                }

                if model.lastSubmission == nil, let cue = model.selectedRequestCue {
                    requestCueCard(cue)
                }

                if let submission = model.lastSubmission, let rci = model.lastReliableChange {
                    resultCard(submission: submission, rci: rci)
                } else {
                    questionCard.disabled(model.isSubmitting)
                }

                if let errorMessage = model.errorMessage {
                    CopeCard(padding: 14, radius: CopeRadius.card) {
                        Text(errorMessage)
                            .font(CopeFont.callout)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                attributionFooter
            }
            .foregroundStyle(DesignSystem.CopeColor.ink)
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.top, 16)
            .padding(.bottom, 32)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(DesignSystem.CopeColor.canvas.ignoresSafeArea())
        .navigationTitle("Weekly check-ins")
        .navigationBarTitleDisplayMode(.inline)
        .fullScreenCover(isPresented: $showingSleepGuide) {
            SleepRoom(startWithGuide: true)
        }
        .alert("Switch check-ins?", isPresented: Binding(
            get: { switchTo != nil },
            set: { if !$0 { switchTo = nil } }
        ), presenting: switchTo) { scale in
            Button("Discard and switch", role: .destructive) { model.select(scale: scale) }
            Button("Keep answering", role: .cancel) {}
        } message: { _ in
            Text("Switching will discard these unsent answers and notes. They won’t be shared.")
        }
        .toolbar {
            Button {
                Task { await model.load() }
            } label: {
                Image(systemName: "arrow.clockwise")
                    .foregroundStyle(DesignSystem.CopeColor.brandInk)
            }
            .disabled(isDictating || model.isSubmitting || model.isLoading)
            .accessibilityLabel("Refresh check-ins")
        }
        .task {
            await model.load()
        }
    }

    private var scalePicker: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Check-in topics")
                        .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                    Text("Ready when you are")
                        .font(CopeFont.sectionTitle)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer()
                if model.isLoading {
                    ProgressView().tint(DesignSystem.CopeColor.brandInk)
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(model.topicOrder) { scale in
                        let title = model.display(for: scale).patientTitle
                        let hasRequest = model.requestCue(for: scale) != nil
                        let isSelected = model.selectedScale == scale
                        Button {
                            guard !isSelected else { return }
                            if model.lastSubmission == nil && (!model.answers.isEmpty || !model.notes.isEmpty) {
                                switchTo = scale
                            } else {
                                model.select(scale: scale)
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Text(title)
                                    .font(CopeFont.bodyStrong)
                                if hasRequest {
                                    Circle()
                                        .fill(isSelected ? DesignSystem.CopeColor.surface : DesignSystem.CopeColor.sleepMark)
                                        .frame(width: 7, height: 7)
                                        .accessibilityHidden(true)
                                }
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .frame(minHeight: CopeLayout.minTarget)
                            .background(
                                isSelected ? DesignSystem.CopeColor.brand : DesignSystem.CopeColor.surface,
                                in: Capsule(style: .continuous)
                            )
                            .overlay {
                                Capsule(style: .continuous)
                                    .strokeBorder(
                                        isSelected ? DesignSystem.CopeColor.brandInk.opacity(0.35) : DesignSystem.CopeColor.line,
                                        lineWidth: 1
                                    )
                            }
                            .foregroundStyle(isSelected ? DesignSystem.CopeColor.surface : DesignSystem.CopeColor.ink)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(hasRequest ? "\(title), requested by your care team" : title)
                        .accessibilityAddTraits(isSelected ? .isSelected : [])
                        .accessibilityIdentifier("assessment.scale.\(scale.rawValue)")
                    }
                }
            }
        }
    }

    private func requestCueCard(_ cue: AssessmentRequestCue) -> some View {
        FeatureCard(tint: .brand) {
            VStack(alignment: .leading, spacing: 8) {
                Text("From your care team")
                    .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                Text(verbatim: cue.title)
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("assessment.request.title")
                if let note = cue.clinicianNote {
                    Text(verbatim: note)
                        .font(CopeFont.body)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            DesignSystem.CopeColor.surface,
                            in: RoundedRectangle(cornerRadius: CopeRadius.chip, style: .continuous)
                        )
                        .accessibilityIdentifier("assessment.request.note")
                }
                Text("Sent \(cue.formattedDate) · Take your time whenever you have a quiet moment.")
                    .font(CopeFont.caption)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var questionCard: some View {
        let def = model.instrument
        let display = model.selectedDisplay
        let total = def.items.count
        let idx = model.currentQuestionIndex

        return CopeCard(padding: 18, radius: CopeRadius.cardLarge) {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(display.patientTitle)
                        .font(CopeFont.sectionTitle)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text(def.timeframe)
                        .font(CopeFont.callout)
                        .foregroundStyle(DesignSystem.CopeColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }

                if idx == 0, let intro = display.sensitiveIntro {
                    Text(intro)
                        .font(CopeFont.caption)
                        .foregroundStyle(DesignSystem.CopeColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            DesignSystem.CopeColor.surface2,
                            in: RoundedRectangle(cornerRadius: CopeRadius.chip, style: .continuous)
                        )
                }

                CopeProgressBar(progress: Double(model.answers.count) / Double(max(1, total)))
                Text("Question \(min(idx + 1, total)) of \(total)")
                    .font(CopeFont.caption)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)

                if let item = model.currentItem {
                    Text(item.prompt)
                        .font(CopeFont.fraunces(20, .semibold, relativeTo: .title3))
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)

                    VStack(spacing: 10) {
                        ForEach(item.options) { opt in
                            let selected = model.answers[item.key] == opt.value
                            Button {
                                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
                                    model.selectAnswer(opt.value, for: item.key, autoAdvance: true)
                                }
                            } label: {
                                HStack(spacing: 10) {
                                    Text(opt.label)
                                        .font(CopeFont.body)
                                        .multilineTextAlignment(.leading)
                                        .fixedSize(horizontal: false, vertical: true)
                                    Spacer(minLength: 4)
                                    if selected {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundStyle(DesignSystem.CopeColor.brandInk)
                                            .accessibilityHidden(true)
                                    }
                                }
                                .padding(14)
                                .frame(minHeight: 48)
                                .background(
                                    selected ? DesignSystem.CopeColor.brandSoft : DesignSystem.CopeColor.surface2,
                                    in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                )
                                .overlay {
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .strokeBorder(
                                            selected ? DesignSystem.CopeColor.brandInk : DesignSystem.CopeColor.line,
                                            lineWidth: 1
                                        )
                                }
                                .foregroundStyle(DesignSystem.CopeColor.ink)
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(selected ? .isSelected : [])
                            .accessibilityIdentifier("assessment.option.\(item.key).\(opt.value)")
                            .disabled(isDictating)
                        }
                    }
                }

                HStack {
                    if idx > 0 {
                        Button("Back") {
                            model.currentQuestionIndex = max(0, idx - 1)
                        }
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(DesignSystem.CopeColor.brandInk)
                        .frame(minHeight: CopeLayout.minTarget)
                    }
                    Spacer()
                    if idx + 1 < total {
                        Button("Next") {
                            model.currentQuestionIndex = min(total - 1, idx + 1)
                        }
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(DesignSystem.CopeColor.brandInk)
                        .frame(minHeight: CopeLayout.minTarget)
                    }
                }
                .disabled(isDictating)

                if model.isComplete {
                    Divider().overlay(DesignSystem.CopeColor.line)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Optional note for your care team")
                            .font(CopeFont.bodyStrong)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        TextField("Anything you’d like to add (optional)", text: $model.notes, axis: .vertical)
                            .lineLimit(2...4)
                            .textFieldStyle(.roundedBorder)
                            .dictationInput(text: $model.notes, isActive: $isDictating, field: "assessment notes")
                    }

                    Button {
                        Task { await model.submit() }
                    } label: {
                        HStack {
                            Spacer()
                            if model.isSubmitting {
                                ProgressView().tint(.white)
                            } else {
                                Text("Save & share with care team")
                            }
                            Spacer()
                        }
                    }
                    .buttonStyle(.copePrimary)
                    .frame(minHeight: CopeLayout.minTarget)
                    .disabled(model.isSubmitting || isDictating)
                    .accessibilityIdentifier("assessment.submit")
                }
            }
        }
    }

    private func resultCard(submission: AssessmentSubmissionResult, rci: ReliableChangeAssessment) -> some View {
        FeatureCard(tint: .brand) {
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.largeTitle)
                    .foregroundStyle(DesignSystem.CopeColor.brandInk)
                    .accessibilityHidden(true)
                Text("\(AssessmentDisplayCopy.humanPatientTitle(for: submission.scale)) saved")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text(rci.summary)
                    .font(CopeFont.body)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("assessment.rci.summary")
                if model.selectedRequestCue?.requestID != nil {
                    Text(submission.requestFulfilled == true && submission.scoreVerified == true
                         ? "This completes the check-in your care team requested."
                         : "Your answers were saved. We couldn’t confirm that the request is complete. Check with your care team before answering again.")
                        .font(CopeFont.callout)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("assessment.request.outcome")
                }
                Button("Done with this check-in") {
                    dismiss()
                }
                .buttonStyle(.copeSecondary)
                .frame(minHeight: CopeLayout.minTarget)
                .accessibilityIdentifier("assessment.done")
                if submission.scale == AssessmentScale.isi.rawValue {
                    Button { showingSleepGuide = true } label: {
                        Label("Sleep guide and sounds", systemImage: "moon.stars")
                            .font(CopeFont.bodyStrong)
                            .multilineTextAlignment(.leading)
                            .frame(minHeight: CopeLayout.minTarget)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(DesignSystem.CopeColor.brandInk)
                    .accessibilityHint("Read ideas for tonight and tomorrow. Sound only starts when you press Play.")
                    .accessibilityIdentifier("assessment.sleepGuide")
                }
            }
        }
    }

    private var safetyHandoffCard: some View {
        FeatureCard(tint: .clay) {
            VStack(alignment: .leading, spacing: 12) {
                Text("You don’t have to carry this alone")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text("Thank you for being honest about how hard things feel right now. Free, confidential support is one tap away — even offline.")
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                FeatureToday.CareView()
                if let personalSafetyPlan {
                    personalSafetyPlan()
                }
            }
        }
        .accessibilityIdentifier("assessment.safety.handoff")
    }

    private var attributionFooter: some View {
        Text(model.instrument.attribution)
            .font(CopeFont.micro)
            .foregroundStyle(DesignSystem.CopeColor.ink3)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("assessment.attribution")
    }
}
