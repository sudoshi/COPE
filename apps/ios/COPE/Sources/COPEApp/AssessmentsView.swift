import SwiftUI
import CopeCore
import FeatureToday
import struct DesignSystem.DictationControl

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
    @Published var selectedScale: AssessmentScale = .phq9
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

    var selectedDisplay: AssessmentDisplayCopy {
        pending.first { $0.scale == selectedScale.rawValue }?.display
            ?? AssessmentDisplayCopy.fallback(for: selectedScale.rawValue)
    }

    func load() async {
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

            pending = fetchedPending
            var priorMap: [AssessmentScale: Int] = [:]
            for row in fetchedHistory {
                if let scale = AssessmentScale(rawValue: row.scale), priorMap[scale] == nil {
                    priorMap[scale] = row.score
                }
            }
            previousScores = priorMap

            if let first = fetchedPending.first, let firstScale = AssessmentScale(rawValue: first.scale) {
                select(scale: firstScale)
            }
        } catch {
            errorMessage = SessionViewModel.message(for: error)
        }

        isLoading = false
    }

    func select(scale: AssessmentScale) {
        selectedScale = scale
        currentQuestionIndex = 0
        answers = [:]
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
        guard !isSubmitting else { return }
        guard let scored = try? ClinicalScoring.scoreAssessment(scale: selectedScale, itemResponses: answers) else {
            errorMessage = "Please answer each question before sharing with your care team."
            return
        }

        isSubmitting = true
        errorMessage = nil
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
            lastSubmission = try await apiClient.submitAssessment(
                scale: selectedScale.rawValue,
                score: scored.total,
                itemResponses: answers,
                notes: notes.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            )
            previousScores[selectedScale] = scored.total
            pending.removeAll { $0.scale == selectedScale.rawValue }
        } catch {
            errorMessage = SessionViewModel.message(for: error)
        }

        isSubmitting = false
    }
}

struct AssessmentsView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.personalSafetyPlan) private var personalSafetyPlan
    @State private var isDictating = false
    @StateObject private var model: AssessmentsViewModel

    init(apiClient: APIClient) {
        _model = StateObject(wrappedValue: AssessmentsViewModel(apiClient: apiClient))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    scalePicker.disabled(isDictating)

                    if model.requiresSafetyHandoff || model.liveSafetyHandoff {
                        safetyHandoffCard
                    }

                    if let submission = model.lastSubmission, let rci = model.lastReliableChange {
                        resultCard(submission: submission, rci: rci)
                    } else {
                        questionCard
                    }

                    if let errorMessage = model.errorMessage {
                        Text(errorMessage)
                            .font(.footnote)
                            .foregroundStyle(CopeColor.danger)
                    }
                }
                .padding(20)
            }
            .background(CopeColor.background)
            .navigationTitle("Weekly check-ins")
            .toolbar {
                Button {
                    Task { await model.load() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
                .disabled(isDictating)
                .accessibilityLabel("Refresh check-ins")
            }
        }
        .task {
            await model.load()
        }
    }

    private var scalePicker: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Ready when you are")
                    .font(.title3.bold())
                    .foregroundStyle(CopeColor.text)
                Spacer()
                if model.isLoading { ProgressView().tint(CopeColor.primary) }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(AssessmentScale.allCases) { scale in
                        let isDue = model.pending.contains { $0.scale == scale.rawValue }
                        let isSelected = model.selectedScale == scale
                        Button {
                            model.select(scale: scale)
                        } label: {
                            HStack(spacing: 5) {
                                Text(scale.rawValue).font(.subheadline.weight(.semibold))
                                if isDue {
                                    Circle().fill(CopeColor.primary).frame(width: 7, height: 7)
                                }
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(isSelected ? CopeColor.primary : CopeColor.surface)
                            .foregroundStyle(isSelected ? Color.white : CopeColor.text)
                            .clipShape(Capsule())
                        }
                        .accessibilityIdentifier("assessment.scale.\(scale.rawValue)")
                    }
                }
            }
        }
    }

    private var questionCard: some View {
        let def = model.instrument
        let total = def.items.count
        let idx = model.currentQuestionIndex

        return VStack(alignment: .leading, spacing: 16) {
            Text(def.patientTitle)
                .font(.headline)
                .foregroundStyle(CopeColor.text)
            Text(def.timeframe)
                .font(.subheadline)
                .foregroundStyle(.secondary)

            ProgressView(value: Double(model.answers.count), total: Double(max(1, total)))
                .tint(CopeColor.primary)
            Text("Question \(min(idx + 1, total)) of \(total)")
                .font(.caption)
                .foregroundStyle(.secondary)

            if let item = model.currentItem {
                Text(item.prompt)
                    .font(.title3.weight(.medium))
                    .foregroundStyle(CopeColor.text)
                    .fixedSize(horizontal: false, vertical: true)

                VStack(spacing: 10) {
                    ForEach(item.options) { opt in
                        let selected = model.answers[item.key] == opt.value
                        Button {
                            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) {
                                model.selectAnswer(opt.value, for: item.key, autoAdvance: true)
                            }
                        } label: {
                            HStack {
                                Text(opt.label)
                                    .font(.body)
                                    .multilineTextAlignment(.leading)
                                Spacer()
                                if selected {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(CopeColor.primary)
                                }
                            }
                            .padding(14)
                            .frame(minHeight: 48)
                            .background(selected ? CopeColor.primary.opacity(0.14) : CopeColor.surface)
                            .foregroundStyle(CopeColor.text)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .accessibilityIdentifier("assessment.option.\(item.key).\(opt.value)")
                    }
                }
            }

            HStack {
                if idx > 0 {
                    Button("Back") {
                        model.currentQuestionIndex = max(0, idx - 1)
                    }
                    .buttonStyle(.bordered)
                }
                Spacer()
                if idx + 1 < total {
                    Button("Next") {
                        model.currentQuestionIndex = min(total - 1, idx + 1)
                    }
                    .buttonStyle(.bordered)
                }
            }

            if model.isComplete {
                Divider()
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Optional note for your care team")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(CopeColor.text)
                        Spacer()
                        DictationControl(text: $model.notes, isActive: $isDictating, field: "assessment notes")
                    }
                    TextField("Anything you'd like to add (optional)", text: $model.notes, axis: .vertical)
                        .lineLimit(2...4)
                        .textFieldStyle(.roundedBorder)
                }

                Button {
                    Task { await model.submit() }
                } label: {
                    HStack {
                        Spacer()
                        if model.isSubmitting {
                            ProgressView().tint(.white)
                        } else {
                            Text("Save & share with care team").font(.headline)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 14)
                }
                .buttonStyle(.borderedProminent)
                .tint(CopeColor.primary)
                .disabled(model.isSubmitting || isDictating)
                .accessibilityIdentifier("assessment.submit")
            }
        }
        .padding(18)
        .background(CopeColor.surface)
        .clipShape(RoundedRectangle(cornerRadius: 18))
    }

    private func resultCard(submission: AssessmentSubmissionResult, rci: ReliableChangeAssessment) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(AssessmentDisplayCopy.fallback(for: submission.scale).patientTitle) saved")
                .font(.headline)
                .foregroundStyle(CopeColor.success)
            Text(rci.summary)
                .font(.body)
                .foregroundStyle(CopeColor.text)
                .accessibilityIdentifier("assessment.rci.summary")
            Button("Done with this check-in") {
                model.select(scale: model.selectedScale)
            }
            .buttonStyle(.bordered)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CopeColor.surface)
        .clipShape(RoundedRectangle(cornerRadius: 18))
    }

    private var safetyHandoffCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("You don’t have to carry this alone")
                .font(.headline)
                .foregroundStyle(CopeColor.text)
            Text("Thank you for being honest about how hard things feel right now. Free, confidential support is one tap away — even offline.")
                .font(.subheadline)
                .foregroundStyle(CopeColor.text)
            FeatureToday.CareView()
            if let personalSafetyPlan {
                personalSafetyPlan()
            }
        }
        .padding(16)
        .background(CopeColor.danger.opacity(0.10))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .accessibilityIdentifier("assessment.safety.handoff")
    }
}
