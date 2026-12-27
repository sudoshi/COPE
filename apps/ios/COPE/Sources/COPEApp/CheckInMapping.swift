import Foundation
import FeatureToday

extension DailyEntryDraft {
    static func make(_ result: CheckInResult, day: String, revision: Int?) throws -> Self {
        guard Set(result.triggers) == Set(result.triggerSeverities.keys) else {
            throw APIClientError.invalidDailyEntry
        }
        var draft = Self(entryDate: day, moodScore: result.mood, sleepHours: result.sleepHours,
                         anxietyScore: result.anxiety, stressScore: nil, suicidalIdeation: result.suicidalIdeation,
                         notes: result.note.isEmpty ? nil : result.note)
        draft.clientMutationId = UUID()
        draft.baseRevision = revision
        draft.checkInMode = result.mode.rawValue
        draft.sleepQuality = result.sleepQuality
        draft.sleepLatencyMinutes = result.sleepLatencyMinutes
        draft.energyScore = result.energy
        draft.anhedoniaScore = result.anhedonia
        draft.maniaScore = result.mania
        draft.racingThoughts = result.racingThoughts
        draft.decreasedSleepNeed = result.decreasedSleepNeed
        draft.bodyAllOver = result.bodyAllOver
        // An unvisited section must never erase prior details on a quick update.
        if !result.feelings.isEmpty { draft.feelingCodes = result.feelings }
        if !result.bodyRegions.isEmpty { draft.bodyRegionCodes = result.bodyRegions }
        if !result.triggerSeverities.isEmpty { draft.triggerSeverities = result.triggerSeverities }
        _ = try draft.makeRequest()
        return draft
    }

    var checkIn: CheckInResult {
        CheckInResult(mood: moodScore, feelings: feelingCodes ?? [], sleepHours: sleepHours,
                      sleepQuality: sleepQuality, energy: energyScore, anhedonia: anhedoniaScore,
                      anxiety: anxietyScore, bodyRegions: bodyRegionCodes ?? [], bodyAllOver: bodyAllOver,
                      mania: maniaScore, triggers: triggerSeverities?.keys.sorted() ?? [],
                      suicidalIdeation: suicidalIdeation, note: notes ?? "",
                      mode: checkInMode.flatMap(CheckInMode.init(rawValue:)) ?? .full,
                      sleepLatencyMinutes: sleepLatencyMinutes, racingThoughts: racingThoughts,
                      decreasedSleepNeed: decreasedSleepNeed, triggerSeverities: triggerSeverities ?? [:])
    }
}

enum CheckInSyncError: CheckInDeliveryFailure {
    case conflict, queued, storage, rejected, blocked
    var answersSavedOnDevice: Bool {
        self == .queued || self == .conflict || self == .rejected
    }
    var errorDescription: String? {
        switch self {
        case .conflict: "This day changed elsewhere. Close the form and review the newer entry on Today before retrying."
        case .rejected: "Saved on this iPhone. COPE couldn’t accept these answers. Close the form to review them on Today."
        case .blocked: "Your last attempt needs review on Today. New edits here haven’t been saved."
        case .queued: "Saved on this iPhone. Delivery is unconfirmed. Retry here or reconnect with COPE open. Nobody monitors this beta."
        case .storage: "Couldn’t save on this iPhone. Keep this form open and try again."
        }
    }
}
