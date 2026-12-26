import Foundation
import Observation

public enum CheckInPeriod: String, Sendable { case day, am, pm }

@MainActor
@Observable
final class CheckInViewModel {
    enum Step: String {
        case quick, heavyDay, mood, feelings, sleep, energy, anxiety, body, mania, triggers, safety, reflection
    }

    var period: CheckInPeriod
    let split: Bool
    var stepIndex = 0
    private(set) var mode: CheckInMode
    let bipolarEnabled: Bool
    let triggerOptions: [String: String]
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

    init(initial: CheckInResult?, defaultMode: CheckInMode, bipolarEnabled: Bool, triggerOptions: [String: String], preferredPeriod: CheckInPeriod = .day) {
        let draft = initial ?? CheckInResult(mode: defaultMode == .full ? .full : .quick)
        let partial = initial?.mode == .quick && (draft.sleepHours == nil || draft.mood == nil)
        split = partial || preferredPeriod != .day
        period = partial ? (draft.mood == nil ? .am : .pm) : preferredPeriod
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
        self.mode = mode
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
        case .heavyDay: "Heavy day"
        case .full: "Step \(stepIndex + 1) of \(steps.count)"
        }
    }
    var ctaTitle: String {
        switch currentStep {
        case .quick: "Save check-in"
        case .heavyDay: "Log a heavy day"
        case .reflection: "Complete check-in"
        default: "Continue"
        }
    }

    private func ready(_ step: Step) -> Bool {
        switch step {
        case .heavyDay: true
        case .quick: (period == .pm || ready(.sleep)) && (period == .am || (ready(.mood) && ready(.anxiety) && (!bipolarEnabled || ready(.mania))))
        case .mood: mood != nil
        case .sleep: sleepHours != nil
        case .anxiety: anxiety != nil
        case .mania: mania != nil
        case .triggers: triggers.allSatisfy { triggerSeverities[$0] != nil }
        case .reflection: note.utf16.count <= 1000
        default: true
        }
    }

    var canAdvance: Bool {
        // Re-validate earlier steps when the progress trail jumps forward.
        steps.prefix(stepIndex + 1).allSatisfy { ready($0) }
    }

    func advance() -> Bool {
        guard canAdvance else { return false }
        guard stepIndex < steps.count - 1 else { return true }
        stepIndex += 1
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
        var answer = CheckInResult(mood: mood, sleepHours: sleepHours, anxiety: anxiety,
                                   mania: bipolarEnabled ? mania : nil, mode: mode)
        guard mode == .full else { return answer }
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
        ("numb", "Numb"), ("on_edge", "On edge"), ("heavy", "Heavy"), ("hollow", "Hollow"),
        ("wired_but_tired", "Wired but tired"), ("foggy", "Foggy"), ("restless", "Restless"),
        ("overwhelmed", "Overwhelmed"), ("irritable", "Irritable"), ("disconnected", "Disconnected"),
        ("lonely", "Lonely"), ("ashamed", "Ashamed"), ("hopeful", "Hopeful"), ("calm", "Calm")
    ]
    static let bodyOrder = ["head", "chest", "stomach", "arms", "legs"]
}

extension CheckInViewModel.Step {
    var title: String {
        switch self {
        case .quick: "Quick check-in"
        case .heavyDay: "Heavy day"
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
