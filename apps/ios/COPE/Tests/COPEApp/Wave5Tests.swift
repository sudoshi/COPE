import XCTest
import CopeCore
import FeatureToday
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

    @MainActor
    func testAssessmentsSurfaceSafetyHandoffImmediatelyOnSuicideItemAnswer() {
        let model = AssessmentsViewModel(apiClient: APIClient())
        model.select(scale: .phq9)
        model.currentQuestionIndex = 8
        model.selectAnswer(1, for: "q9", autoAdvance: true)
        XCTAssertTrue(model.liveSafetyHandoff)
        XCTAssertTrue(model.requiresSafetyHandoff)
        XCTAssertEqual(model.currentQuestionIndex, 8)

        model.select(scale: .cssrs)
        model.selectAnswer(1, for: "q1", autoAdvance: true)
        XCTAssertTrue(model.liveSafetyHandoff)
        XCTAssertTrue(model.requiresSafetyHandoff)
        XCTAssertEqual(model.currentQuestionIndex, 0)
    }

    func testMedicationListDecodesBothArrayAndIndexKeyedObjectShapes() throws {
        let id = UUID()
        let item = """
        {"id":"\(id.uuidString)","medication_name":"Lithium","dose":"300","dose_unit":"mg","frequency":"once_daily_evening","taken":true}
        """
        let fromArray = try JSONDecoder().decode(PatientMedicationListResponse.self, from: Data("[\(item)]".utf8))
        XCTAssertEqual(fromArray.items.map(\.id), [id])

        let fromIndexed = try JSONDecoder().decode(PatientMedicationListResponse.self, from: Data("{\"0\":\(item)}".utf8))
        XCTAssertEqual(fromIndexed.items.map(\.id), [id])

        let fromEmpty = try JSONDecoder().decode(PatientMedicationListResponse.self, from: Data("{}".utf8))
        XCTAssertTrue(fromEmpty.items.isEmpty)
    }

    func testMorningSleepOnlyQuickCheckInValidatesAndTransientOutageIncludes5xx() throws {
        let amDraft = DailyEntryDraft(
            entryDate: "2026-12-26",
            moodScore: nil,
            sleepHours: 7.5,
            anxietyScore: nil,
            stressScore: nil,
            suicidalIdeation: nil,
            notes: nil,
            checkInMode: "quick",
            baseRevision: 0
        )
        let req = try amDraft.makeRequest()
        XCTAssertNil(req.moodScore)
        XCTAssertEqual(req.sleepHours, 7.5)

        // Empty quick check-in (neither mood nor sleep) still rejected
        let emptyQuick = DailyEntryDraft(
            entryDate: "2026-12-26",
            moodScore: nil,
            sleepHours: nil,
            anxietyScore: nil,
            stressScore: nil,
            suicidalIdeation: nil,
            notes: nil,
            checkInMode: "quick",
            baseRevision: 0
        )
        XCTAssertThrowsError(try emptyQuick.makeRequest())

        // Transient outage keeps offline Safety Plan visible on 5xx and network outage, NOT 401/404
        XCTAssertTrue(APIClient.isTransientOutage(URLError(.notConnectedToInternet)))
        XCTAssertTrue(APIClient.isTransientOutage(LiveRequestError.status(503)))
        XCTAssertTrue(APIClient.isTransientOutage(LiveRequestError.status(500)))
        XCTAssertFalse(APIClient.isTransientOutage(LiveRequestError.status(401)))
        XCTAssertFalse(APIClient.isTransientOutage(LiveRequestError.status(404)))
    }

    @MainActor
    func testHealthToggleCopyIsHonestAndStaysOffWhenUnavailable() async {
        let mock = MockHealthKitStore()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "hk-test")
        defer {
            try? FileManager.default.removeItem(at: root)
            try? key.deleteKey()
        }
        let disk = DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
        let account = UUID()

        mock.isAvailable = false
        let service = HealthKitSyncService(store: mock, drafts: disk)
        await service.setSignal(.sleep, enabled: true, account: account)
        XCTAssertFalse(service.preferences.enabledSignals.contains(.sleep))
        XCTAssertTrue(service.statusMessage.contains("unavailable"))

        mock.isAvailable = true
        await service.setSignal(.sleep, enabled: true, account: account)
        XCTAssertTrue(service.preferences.enabledSignals.contains(.sleep))
        XCTAssertFalse(service.statusMessage.lowercased().contains("connected"))
        XCTAssertTrue(service.statusMessage.contains("permission requested"))
    }

    @MainActor
    func testJournalBeforeCheckInRebasesStubRevisionInsteadOfFalse409() async throws {
        final class JournalStubAPI: DailyEntryAPIProviding, @unchecked Sendable {
            var saveRevisions: [Int?] = []
            func todayDailyEntry() async throws -> DailyEntrySummary? { nil }
            func dailyEntry(on date: String) async throws -> DailyEntrySummary? {
                DailyEntrySummary(
                    id: "11111111-1111-4111-8111-111111111111",
                    entryDate: date,
                    mood: nil,
                    submittedAt: nil,
                    completionPct: 20,
                    coreComplete: false,
                    wellnessComplete: false,
                    triggersComplete: false,
                    symptomsComplete: false,
                    journalComplete: true,
                    revision: 1,
                    checkInMode: nil,
                    sleepHours: nil
                )
            }
            func saveDailyEntry(_ draft: DailyEntryDraft) async throws -> DailyEntryWriteResult {
                saveRevisions.append(draft.baseRevision)
                if draft.baseRevision == 0 { throw APIClientError.revisionConflict }
                return DailyEntryWriteResult(
                    id: "11111111-1111-4111-8111-111111111111",
                    entryDate: draft.entryDate,
                    revision: 2
                )
            }
            func submitDailyEntry(id: String) async throws -> DailyEntrySubmitResult {
                throw APIClientError.invalidDailyEntry
            }
            func submitDailyEntry(id: String, clientMutationId: UUID, baseRevision: Int?) async throws -> DailyEntrySubmitResult {
                DailyEntrySubmitResult(
                    id: id,
                    submittedAt: "2026-12-26T12:00:00Z",
                    revision: baseRevision ?? 2
                )
            }
        }

        let api = JournalStubAPI()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "stub-test")
        defer {
            try? FileManager.default.removeItem(at: root)
            try? key.deleteKey()
        }
        let disk = DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
        let patient = PatientProfileSummary(
            id: UUID().uuidString,
            firstName: "Maya",
            lastName: "Lin",
            preferredName: nil,
            email: "maya@example.com",
            status: "active",
            riskLevel: "low",
            trackingStreak: 0,
            longestStreak: 0,
            lastCheckinAt: nil,
            timezone: "UTC",
            onboardingComplete: true,
            role: "patient",
            trackingProfile: nil
        )
        let store = PatientHomeStore(apiClient: api, patient: patient, drafts: disk)
        await store.load()
        try await store.submitCheckIn(CheckInResult(mood: 7, sleepHours: 7.5, mode: .quick))
        XCTAssertEqual(api.saveRevisions, [0, 1])
        XCTAssertFalse(store.requiresReview)
        XCTAssertTrue(store.completedToday)
        XCTAssertTrue(store.completedAM)
    }
}
