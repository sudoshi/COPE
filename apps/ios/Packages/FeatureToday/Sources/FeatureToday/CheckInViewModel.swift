import Foundation
import Observation

public enum CheckInPeriod: String, Sendable, Codable { case day, am, pm }

/// A deliberately unfinished form, never a payload to submit automatically.
/// A missing sleep value means "unanswered" here, not necessarily a PM entry.
public struct CheckInProgress: Codable, Equatable, Sendable {
    public let answers: CheckInResult
    public let period: CheckInPeriod
    public let step: String

    public init(answers: CheckInResult, period: CheckInPeriod, step: String) {
        self.answers = answers
        self.period = period
        self.step = step
    }
}

@MainActor
@Observable
final class CheckInViewModel {
    enum Step: String {
        case quick, heavyDay, mood, feelings, sleep, energy, anxiety, body, mania, triggers, safety, reflection
    }

    var period: CheckInPeriod {
        didSet { finishQuickEdit() }
    }
    let split: Bool
    private var editingQuick: Step?
    private var collapsedQuick = false
    var stepIndex = 0 {
        didSet { if stepIndex != oldValue { reviewingStep = false } }
    }
    private(set) var reviewingStep = false
    private(set) var mode: CheckInMode
    let bipolarEnabled: Bool
    var triggerOptions: [String: String]
    var mood: Int?
    var feelings: Set<String>
    var sleepHours: Double?
    var sleepQuality: Int?
    var sleepLatencyMinutes: Int?
    var energy: Int?
    var anhedonia: Int?
    var anxiety: Int?
    var bodyRegions: Set<String>
    var bodyAllOver: Bool?
    var mania: Int?
    var racingThoughts: Bool?
    var decreasedSleepNeed: Bool?
    var triggers: Set<String>
    var triggerSeverities: [String: Int]
    var suicidalIdeation: Int?
    var note: String

    init(initial: CheckInResult?, defaultMode: CheckInMode, bipolarEnabled: Bool,
         triggerOptions: [String: String], preferredPeriod: CheckInPeriod = .day, openHeavyDay: Bool = false, progress: CheckInProgress? = nil) {
        // Heavy Day is an explicit request, never a preference or an inferred score.
        // A pending entry always opens with the fields that were originally sent.
        let start: CheckInMode = openHeavyDay ? .heavyDay : (defaultMode == .full ? .full : .quick)
        let progress = initial == nil ? progress : nil
        let draft = initial ?? progress?.answers ?? CheckInResult(mode: start)
        let restoredPeriod: CheckInPeriod
        if let progress {
            restoredPeriod = progress.period
        } else if let initial, initial.mode == .quick {
            let sleepOnly = initial.sleepHours != nil && initial.mood == nil && initial.anxiety == nil && initial.mania == nil
            restoredPeriod = sleepOnly ? .am : (initial.sleepHours == nil ? .pm : .day)
        } else {
            restoredPeriod = preferredPeriod
        }
        split = restoredPeriod != .day || preferredPeriod != .day
        period = restoredPeriod
        mode = draft.mode
        self.bipolarEnabled = bipolarEnabled
        self.triggerOptions = triggerOptions
        mood = draft.mood
        feelings = Set(draft.feelings)
        sleepHours = draft.sleepHours
        sleepQuality = draft.sleepQuality
        sleepLatencyMinutes = draft.sleepLatencyMinutes
        energy = draft.energy
        anhedonia = draft.anhedonia
        anxiety = draft.anxiety
        bodyRegions = Set(draft.bodyRegions)
        bodyAllOver = draft.bodyAllOver
        mania = draft.mania
        racingThoughts = draft.racingThoughts
        decreasedSleepNeed = draft.decreasedSleepNeed
        triggers = Set(draft.triggers)
        triggerSeverities = draft.triggerSeverities
        suicidalIdeation = draft.suicidalIdeation
        note = draft.note
        if let progress, let step = Step(rawValue: progress.step), let index = steps.firstIndex(of: step) {
            stepIndex = min(index, firstIncompleteIndex)
        }
    }

    var progress: CheckInProgress {
        var answers = allAnswers
        answers.mode = mode
        return .init(answers: answers, period: period, step: currentStep.rawValue)
    }

    var steps: [Step] {
        switch mode {
        case .quick: return [.quick]
        case .heavyDay: return [.heavyDay]
        case .full:
            var sequence: [Step] = [.mood, .feelings, .sleep, .energy, .anxiety, .body]
            if bipolarEnabled { sequence.append(.mania) }
            sequence += [.triggers, .safety, .reflection]
            return sequence
        }
    }

    func select(_ mode: CheckInMode) {
        stepIndex = 0
        reviewingStep = false
        finishQuickEdit()
        self.mode = mode
    }

    /// The same field list drives presentation and validation, including split days.
    var quickFields: [Step] {
        if period == .am { return [.sleep] }
        var fields: [Step] = [.mood]
        if period == .day { fields.append(.sleep) }
        fields.append(.anxiety)
        if bipolarEnabled { fields.append(.mania) }
        return fields
    }

    var activeQuickField: Step? {
        guard mode == .quick, !collapsedQuick else { return nil }
        if let editingQuick, quickFields.contains(editingQuick) { return editingQuick }
        return quickFields.first { !ready($0) }
    }

    func toggleQuickField(_ field: Step) {
        guard quickFields.contains(field) else { return }
        collapsedQuick = activeQuickField == field
        editingQuick = collapsedQuick ? nil : field
    }

    func finishQuickEdit() {
        editingQuick = nil
        collapsedQuick = false
    }

    var omitsOtherPeriod: Bool {
        guard mode == .quick else { return false }
        switch period {
        case .am: return mood != nil || anxiety != nil || (bipolarEnabled && mania != nil)
        case .pm: return sleepHours != nil
        case .day: return false
        }
    }

    var currentStep: Step { steps[min(stepIndex, steps.count - 1)] }
    var siElevated: Bool { (suicidalIdeation ?? 0) > 0 }
    var hasExtraDetails: Bool {
        !feelings.isEmpty || sleepQuality != nil || sleepLatencyMinutes != nil ||
        energy != nil || anhedonia != nil || !bodyRegions.isEmpty || bodyAllOver != nil ||
        !triggers.isEmpty || suicidalIdeation != nil || !note.isEmpty ||
        racingThoughts != nil || decreasedSleepNeed != nil
    }

    var stepLabel: String {
        switch mode {
        case .quick: "Quick check-in"
        case .heavyDay: "Hard day"
        case .full: "Step \(stepIndex + 1) of \(steps.count)"
        }
    }
    var ctaTitle: String {
        if reviewingStep { return "Back to review" }
        return switch currentStep {
        case .quick: "Save check-in"
        case .heavyDay: "Mark a hard day"
        case .reflection: "Complete check-in"
        default: "Continue"
        }
    }

    private func ready(_ step: Step) -> Bool {
        switch step {
        case .heavyDay: true
        case .quick: quickFields.allSatisfy { ready($0) }
        case .mood: mood != nil
        case .sleep: sleepHours != nil
        case .anxiety: anxiety != nil
        case .mania: mania != nil
        case .triggers: triggers.count <= 20 && triggers.allSatisfy { triggerSeverities[$0] != nil }
        case .feelings: feelings.count <= 20
        case .reflection: note.utf16.count <= 1000
        default: true
        }
    }

    var canAdvance: Bool {
        // Re-validate earlier steps when the progress trail jumps forward.
        steps.prefix(stepIndex + 1).allSatisfy { ready($0) }
    }

    var firstIncompleteIndex: Int {
        steps.firstIndex { !ready($0) } ?? steps.count - 1
    }

    func editFromReview(_ step: Step) {
        guard currentStep == .reflection, step != .reflection, let index = steps.firstIndex(of: step) else { return }
        stepIndex = index
        reviewingStep = true
    }

    func advance() -> Bool {
        guard canAdvance else { return false }
        guard stepIndex < steps.count - 1 else { return true }
        stepIndex = reviewingStep ? firstIncompleteIndex : stepIndex + 1
        return false
    }

    func goBack() -> Bool {
        guard stepIndex > 0 else { return true }
        stepIndex -= 1
        return false
    }

    /// Preserve edits while changing modes, but only submit fields shown by the
    /// selected mode and care plan. No hidden default values become observations.
    var result: CheckInResult {
        guard mode != .heavyDay else { return CheckInResult(mode: .heavyDay) }
        if mode == .quick && period == .am { return CheckInResult(sleepHours: sleepHours, mode: .quick) }
        if mode == .quick && period == .pm {
            return CheckInResult(mood: mood, anxiety: anxiety, mania: bipolarEnabled ? mania : nil, mode: .quick)
        }
        if mode == .quick {
            return CheckInResult(mood: mood, sleepHours: sleepHours, anxiety: anxiety,
                                 mania: bipolarEnabled ? mania : nil, mode: .quick)
        }
        return allAnswers
    }

    /// Also captures unsent edits when temporarily switching to a shorter format.
    var allAnswers: CheckInResult {
        var answer = CheckInResult(mood: mood, sleepHours: sleepHours, anxiety: anxiety,
                                   mania: bipolarEnabled ? mania : nil, mode: .full)
        answer.feelings = feelings.sorted()
        answer.sleepQuality = sleepQuality
        answer.sleepLatencyMinutes = sleepLatencyMinutes
        answer.energy = energy
        answer.anhedonia = anhedonia
        answer.bodyRegions = bodyRegions.sorted()
        answer.bodyAllOver = bodyAllOver
        answer.racingThoughts = bipolarEnabled ? racingThoughts : nil
        answer.decreasedSleepNeed = bipolarEnabled ? decreasedSleepNeed : nil
        answer.triggers = triggers.sorted()
        answer.triggerSeverities = triggerSeverities.filter { triggers.contains($0.key) }
        answer.suicidalIdeation = suicidalIdeation
        answer.note = note
        return answer
    }

    static let feelingWords: [(key: String, label: String)] = [
        ("calm", "Calm"), ("on_edge", "On edge"), ("hopeful", "Hopeful"), ("heavy", "Heavy"),
        ("content", "Content"), ("restless", "Restless"), ("connected", "Connected"), ("numb", "Numb"),
        ("happy", "Happy"), ("wired_but_tired", "Wired but tired"), ("foggy", "Foggy"), ("relieved", "Relieved"),
        ("overwhelmed", "Overwhelmed"), ("curious", "Curious"), ("lonely", "Lonely"), ("irritable", "Irritable"),
        ("grateful", "Grateful"), ("hollow", "Hollow"), ("disconnected", "Disconnected"), ("ashamed", "Ashamed")
    ]
    static let bodyOrder = ["head", "chest", "stomach", "arms", "legs"]
}

extension CheckInViewModel.Step {
    var title: String {
        switch self {
        case .quick: "Quick check-in"
        case .heavyDay: "Hard day"
        case .mood: "Mood"
        case .feelings: "In words"
        case .sleep: "Sleep"
        case .energy: "Energy & interest"
        case .anxiety: "Anxiety"
        case .body: "Where you feel it"
        case .mania: "Energy regulation"
        case .triggers: "What's present"
        case .safety: "Safety"
        case .reflection: "Reflection"
        }
    }
}
