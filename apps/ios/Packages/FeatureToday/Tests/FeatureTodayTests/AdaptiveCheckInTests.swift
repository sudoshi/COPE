import XCTest
@testable import FeatureToday

final class AdaptiveCheckInTests: XCTestCase {
    func testGreetingFollowsDeviceClockAndEntryUsesPatientDay() throws {
        var today = TodayModel.sample
        today.timeZone = .gmt
        let eastern = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let morning = try Date.ISO8601FormatStyle().parse("2026-12-27T12:00:00Z")
        let evening = try Date.ISO8601FormatStyle().parse("2026-01-01T01:30:00Z")
        XCTAssertEqual(today.salutation(at: morning, localZone: eastern), "Good morning, Maya")
        XCTAssertFalse(today.checkInDayDiffers(at: morning, localZone: eastern))
        XCTAssertTrue(today.checkInDayDiffers(at: evening, localZone: eastern))
        XCTAssertEqual(today.salutation(at: evening, localZone: eastern), "Good evening, Maya")
        today.name = "   "
        XCTAssertEqual(today.salutation(at: evening, localZone: .gmt), "Hello")
        today.returning = true
        XCTAssertEqual(today.salutation(at: evening, localZone: eastern), "Welcome back")
    }

    @MainActor
    func testSavedProgressPreservesUnansweredSleepAndRestoresOnlyReachableSteps() throws {
        let quick = CheckInViewModel(initial: nil, defaultMode: .quick, bipolarEnabled: false, triggerOptions: [:])
        quick.mood = 4
        let bytes = try JSONEncoder().encode(quick.progress)
        let saved = try JSONDecoder().decode(CheckInProgress.self, from: bytes)
        let restored = CheckInViewModel(initial: nil, defaultMode: .full, bipolarEnabled: false, triggerOptions: [:],
                                        preferredPeriod: .pm, progress: saved)
        XCTAssertEqual(restored.period, .day)
        XCTAssertEqual(restored.activeQuickField, .sleep)
        XCTAssertEqual(restored.mood, 4)
        XCTAssertFalse(restored.canAdvance)
        let later = CheckInProgress(answers: .init(mood: 3, mode: .full), period: .day, step: "reflection")
        let full = CheckInViewModel(initial: nil, defaultMode: .quick, bipolarEnabled: true, triggerOptions: [:],
                                    progress: later)
        XCTAssertEqual(full.currentStep, .sleep)
        let pending = CheckInViewModel(initial: .init(mode: .heavyDay), defaultMode: .quick, bipolarEnabled: false,
                                       triggerOptions: [:], progress: saved)
        XCTAssertEqual(pending.currentStep, .heavyDay)
        XCTAssertNil(pending.mood)
    }

    @MainActor
    func testReviewCanEditAnAnswerWithoutReplayingAllStepsOrSubmitting() async {
        let model = CheckInViewModel(initial: CheckInResult(mood: 3, sleepHours: 5, anxiety: 5, mode: .full),
                                     defaultMode: .full, bipolarEnabled: false, triggerOptions: [:])
        model.stepIndex = model.steps.count - 1
        model.editFromReview(.mania)
        XCTAssertEqual(model.currentStep, .reflection)
        model.editFromReview(.sleep)
        XCTAssertEqual(model.currentStep, .sleep)
        XCTAssertEqual(model.ctaTitle, "Back to review")
        model.sleepHours = 5.75
        XCTAssertFalse(model.advance())
        XCTAssertEqual(model.currentStep, .reflection)
        XCTAssertEqual(model.result.sleepHours, 5.75)
        model.editFromReview(.triggers)
        let trigger = UUID().uuidString
        model.triggers.insert(trigger)
        XCTAssertEqual(model.firstIncompleteIndex, model.stepIndex)
        XCTAssertFalse(model.advance())
        XCTAssertEqual(model.currentStep, .triggers)
        model.triggerSeverities[trigger] = 4
        XCTAssertFalse(model.advance())
        XCTAssertEqual(model.currentStep, .reflection)
        XCTAssertEqual(model.result.triggerSeverities[trigger], 4)
        XCTAssertTrue(model.advance())
    }

    @MainActor
    func testExplicitHeavyDayOpensConfirmationButCannotReplacePendingAnswers() async {
        let model = CheckInViewModel(initial: nil, defaultMode: .full, bipolarEnabled: true,
                                     triggerOptions: [:], preferredPeriod: .am, openHeavyDay: true)
        XCTAssertEqual(model.currentStep, .heavyDay)
        XCTAssertEqual(model.ctaTitle, "Mark a hard day")
        XCTAssertEqual(model.result, CheckInResult(mode: .heavyDay))
        let pending = CheckInResult(mood: 5, sleepHours: 8.25, anxiety: 4, mode: .quick)
        let replay = CheckInViewModel(initial: pending, defaultMode: .full, bipolarEnabled: false,
                                      triggerOptions: [:], preferredPeriod: .am, openHeavyDay: true)
        XCTAssertEqual(replay.mode, .quick)
        XCTAssertEqual(replay.period, .day)
        XCTAssertNil(replay.activeQuickField)
        XCTAssertEqual(replay.result, pending)
    }

    @MainActor
    func testQuickAdvancesOnlyBetweenUnansweredFieldsAndAllowsEditsInAnyOrder() async {
        let model = CheckInViewModel(initial: nil, defaultMode: .quick, bipolarEnabled: true, triggerOptions: [:])
        XCTAssertEqual(model.quickFields, [.mood, .sleep, .anxiety, .mania])
        XCTAssertEqual(model.activeQuickField, .mood)
        model.mood = 1
        XCTAssertEqual(model.activeQuickField, .sleep)
        model.toggleQuickField(.sleep)
        XCTAssertNil(model.activeQuickField)
        XCTAssertFalse(model.canAdvance)
        model.toggleQuickField(.anxiety)
        XCTAssertEqual(model.activeQuickField, .anxiety)
        model.anxiety = 10
        model.finishQuickEdit()
        XCTAssertEqual(model.activeQuickField, .sleep)
        model.sleepHours = 0
        XCTAssertFalse(model.canAdvance)
        XCTAssertEqual(model.activeQuickField, .mania)
        model.mania = 8
        XCTAssertTrue(model.canAdvance)
        XCTAssertNil(model.activeQuickField)
        model.toggleQuickField(.mood)
        model.mood = 4
        model.finishQuickEdit()
        XCTAssertEqual(model.result, CheckInResult(mood: 4, sleepHours: 0, anxiety: 10, mania: 8))
        model.select(.heavyDay)
        XCTAssertEqual(model.result, CheckInResult(mode: .heavyDay))
        XCTAssertEqual(model.allAnswers.mood, 4)
        model.select(.quick)
        XCTAssertNil(model.activeQuickField)
        XCTAssertEqual(model.result.mania, 8)
    }

    @MainActor
    func testSplitCheckInKeepsOtherAnswersUntilExplicitSubmissionAndRestoresOriginalPeriod() async {
        let model = CheckInViewModel(initial: nil, defaultMode: .quick, bipolarEnabled: true,
                                     triggerOptions: [:], preferredPeriod: .am)
        XCTAssertEqual(model.quickFields, [.sleep])
        model.sleepHours = 4.75
        XCTAssertTrue(model.canAdvance)
        XCTAssertFalse(model.omitsOtherPeriod)
        let morning = model.result
        model.toggleQuickField(.sleep)
        model.period = .pm
        XCTAssertTrue(model.omitsOtherPeriod)
        XCTAssertEqual(model.quickFields, [.mood, .anxiety, .mania])
        XCTAssertEqual(model.activeQuickField, .mood)
        XCTAssertFalse(model.canAdvance)
        model.mood = 9
        model.anxiety = 3
        model.mania = 9
        let evening = model.result
        XCTAssertNil(evening.sleepHours)
        XCTAssertTrue(model.canAdvance)
        for (answer, preferred, restored) in [(morning, CheckInPeriod.pm, CheckInPeriod.am), (evening, .am, .pm)] {
            let replay = CheckInViewModel(initial: answer, defaultMode: .full, bipolarEnabled: true,
                                          triggerOptions: [:], preferredPeriod: preferred)
            XCTAssertEqual(replay.period, restored)
            XCTAssertEqual(replay.result, answer)
            XCTAssertTrue(replay.canAdvance)
        }
        model.period = .day
        XCTAssertFalse(model.omitsOtherPeriod)
        XCTAssertEqual(model.result.sleepHours, 4.75)
        XCTAssertEqual(model.result.mood, 9)
        XCTAssertEqual(model.result.mania, 9)
    }

    @MainActor
    func testChoiceOfDepthPreservesSafetyAndNotesWithoutSendingThemFromQuick() async {
        let model = CheckInViewModel(initial: nil, defaultMode: .full, bipolarEnabled: false, triggerOptions: [:])
        let words = CheckInViewModel.feelingWords.map(\.key)
        XCTAssertEqual(Set(words).count, words.count)
        XCTAssertLessThanOrEqual(words.count, 20)
        model.mood = 8
        model.sleepHours = 6
        model.anxiety = 5
        model.feelings = ["connected", "on_edge"]
        model.suicidalIdeation = 1
        model.note = "Fictional note"
        let full = model.result
        model.select(.quick)
        XCTAssertTrue(model.siElevated)
        XCTAssertTrue(model.hasExtraDetails)
        XCTAssertEqual(model.result, CheckInResult(mood: 8, sleepHours: 6, anxiety: 5))
        XCTAssertEqual(model.allAnswers, full)
        model.select(.full)
        XCTAssertEqual(model.result, full)
    }

    @MainActor
    func testHeavyDayNeverAutoLogsAndIgnoresHiddenAnswers() async {
        let initial = CheckInResult(mood: 5, sleepHours: 6.25, anxiety: 2, mania: 8,
                                    suicidalIdeation: 1, note: "Example", mode: .full)
        let model = CheckInViewModel(initial: initial, defaultMode: .quick, bipolarEnabled: true, triggerOptions: [:])
        XCTAssertEqual(model.steps.count, 10)
        model.select(.heavyDay)
        XCTAssertEqual(model.steps, [.heavyDay])
        XCTAssertEqual(model.result, CheckInResult(mode: .heavyDay))
        model.select(.full)
        XCTAssertEqual(model.result, initial)
        let new = CheckInViewModel(initial: nil, defaultMode: .heavyDay, bipolarEnabled: false, triggerOptions: [:])
        XCTAssertEqual(new.mode, .quick)
        XCTAssertFalse(new.canAdvance)
    }

    @MainActor
    func testExplicitQuickValuesAndConditionalEnergy() async {
        for enabled in [false, true] {
            let model = CheckInViewModel(initial: nil, defaultMode: .quick, bipolarEnabled: enabled, triggerOptions: [:])
            XCTAssertFalse(model.canAdvance)
            model.mood = 2
            model.anxiety = 3
            XCTAssertFalse(model.canAdvance)
            model.sleepHours = 0
            XCTAssertEqual(model.canAdvance, !enabled)
            model.mania = 9
            XCTAssertTrue(model.canAdvance)
            XCTAssertEqual(model.result.mania, enabled ? 9 : nil)
            XCTAssertNil(model.result.suicidalIdeation)
            XCTAssertNil(model.result.energy)
            model.select(.full)
            XCTAssertEqual(model.steps.contains(.mania), enabled)
            XCTAssertEqual(model.steps.count, enabled ? 10 : 9)
            XCTAssertEqual(model.result.sleepHours, 0)
            XCTAssertEqual(model.result.mood, 2)
        }
    }

    @MainActor
    func testFullRequiresExplicitTriggerImpactAndHonorsTextLimit() async {
        let id = UUID().uuidString
        let answer = CheckInResult(mood: 4, sleepHours: 0.25, anxiety: 5, triggers: [id], mode: .full)
        let model = CheckInViewModel(initial: answer, defaultMode: .quick, bipolarEnabled: false,
                                     triggerOptions: [id: "Example"])
        model.stepIndex = model.steps.count - 1
        XCTAssertFalse(model.canAdvance)
        model.triggerSeverities[id] = 6
        model.note = String(repeating: "🌱", count: 500)
        XCTAssertTrue(model.canAdvance)
        model.note += "x"
        XCTAssertFalse(model.canAdvance)
        XCTAssertEqual(model.result.triggerSeverities[id], 6)
        model.select(.quick)
        XCTAssertTrue(model.result.triggers.isEmpty)
        XCTAssertTrue(model.result.note.isEmpty)
    }
}
