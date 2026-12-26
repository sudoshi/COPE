import XCTest
@testable import FeatureToday

final class AdaptiveCheckInTests: XCTestCase {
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
