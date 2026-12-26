import XCTest
import CopeCore
@testable import COPE

private final class MockHealthKitStore: HealthKitStoreProviding, @unchecked Sendable {
    var isAvailable = true
    var samplesToReturn: [DailyHealthSample] = []
    private(set) var requestedSignals: Set<HealthSignal> = []

    func requestReadAuthorization(for signals: Set<HealthSignal>) async throws {
        requestedSignals.formUnion(signals)
    }

    func fetchRecentSamples(
        days: Int,
        enabledSignals: Set<HealthSignal>,
        timezone: TimeZone
    ) async throws -> [DailyHealthSample] {
        samplesToReturn
    }
}

final class Wave5Tests: XCTestCase {
    @MainActor
    func testAssessmentsViewModelUsesCanonicalQKeysQidsDomainScoringAndSafetyHandoff() throws {
        let model = AssessmentsViewModel(apiClient: APIClient())

        // QIDS-SR 16-item domain collapse (sleep max(q1..q4) + q5 + appetite max(q6..q9) + ... + psychomotor max(q15,q16))
        model.select(scale: .qidsSr)
        for i in 1...16 {
            let val = (i == 1 || i == 2) ? 2 : (i == 12 ? 1 : 0)
            model.selectAnswer(val, for: "q\(i)", autoAdvance: false)
        }
        XCTAssertTrue(model.isComplete)
        let qids = try XCTUnwrap(model.computedResult)
        // sleep domain = max(2,2,0,0) = 2; q12 = 1 -> total 3 (NOT 5!)
        XCTAssertEqual(qids.total, 3)
        XCTAssertEqual(qids.band, "none")
        XCTAssertEqual(qids.flags.suicidalIdeationItemPositive, true)
        XCTAssertTrue(ClinicalScoring.requiresSafetyHandoff(scale: .qidsSr, result: qids))

        // PHQ-9 Item 9 > 0 mandates Safety Handoff
        model.select(scale: .phq9)
        for i in 1...9 {
            model.selectAnswer(i == 9 ? 1 : 0, for: "q\(i)", autoAdvance: false)
        }
        let phq = try XCTUnwrap(model.computedResult)
        XCTAssertEqual(phq.total, 1)
        XCTAssertTrue(ClinicalScoring.requiresSafetyHandoff(scale: .phq9, result: phq))
    }

    @MainActor
    func testHealthKitSyncPayloadHonorsGranularConsentAndSilentDenial() async throws {
        let mock = MockHealthKitStore()
        // Empty samples simulate Apple's silent read denial -> never invent 0h sleep
        mock.samplesToReturn = []
        let payloadEmpty = HealthKitSyncService.buildSyncPayload(samples: [], enabledSignals: [.sleep])
        XCTAssertTrue(payloadEmpty.snapshots.isEmpty)

        // When only sleep is enabled, steps/HRV are strictly stripped from outbound sync payload
        let raw = [
            DailyHealthSample(
                snapshotDate: "2026-12-26",
                sleepHours: 7.5,
                stepCount: 8400,
                activeCalories: 420,
                restingHR: 58,
                hrvMS: 52.3
            )
        ]
        let sleepOnly = HealthKitSyncService.buildSyncPayload(samples: raw, enabledSignals: [.sleep])
        XCTAssertEqual(sleepOnly.snapshots.count, 1)
        XCTAssertEqual(sleepOnly.snapshots[0].sleep_hours, 7.5)
        XCTAssertNil(sleepOnly.snapshots[0].step_count)
        XCTAssertNil(sleepOnly.snapshots[0].hrv_ms)
        XCTAssertEqual(sleepOnly.snapshots[0].source, "healthkit")
    }
}
