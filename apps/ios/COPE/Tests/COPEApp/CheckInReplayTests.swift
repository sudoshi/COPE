import XCTest
import FeatureToday
@testable import COPE

private actor ReplayAPI: DailyEntryAPIProviding {
    let id = UUID().uuidString
    var saves: [DailyEntryDraft] = []
    var submits: [UUID] = []
    enum Failure { case lostSave, lostSubmit, conflict }
    var failure: Failure?
    init(_ failure: Failure?) { self.failure = failure }

    func todayDailyEntry() async throws -> DailyEntrySummary? { nil }
    func dailyEntry(on date: String) async throws -> DailyEntrySummary? {
        .init(id: id, entryDate: date, mood: 5, submittedAt: nil, completionPct: nil, coreComplete: nil,
              wellnessComplete: nil, triggersComplete: nil, symptomsComplete: nil,
              journalComplete: nil, revision: 7, checkInMode: "quick")
    }
    func saveDailyEntry(_ draft: DailyEntryDraft) async throws -> DailyEntryWriteResult {
        saves.append(draft)
        if failure == .lostSave { failure = nil; throw URLError(.networkConnectionLost) }
        if failure == .conflict { failure = nil; throw APIClientError.revisionConflict }
        return .init(id: id, entryDate: draft.entryDate, revision: (draft.baseRevision ?? 0) + 1)
    }
    func submitDailyEntry(id: String) async throws -> DailyEntrySubmitResult {
        throw APIClientError.invalidDailyEntry
    }
    func submitDailyEntry(id: String, clientMutationId: UUID, baseRevision: Int?) async throws -> DailyEntrySubmitResult {
        submits.append(clientMutationId)
        guard id == self.id, let baseRevision, baseRevision > 0 else { throw APIClientError.invalidDailyEntry }
        if failure == .lostSubmit { failure = nil; throw URLError(.timedOut) }
        return .init(id: id, submittedAt: "2026-12-26T12:00:00Z", revision: baseRevision)
    }
}

@MainActor
final class CheckInReplayTests: XCTestCase {
    private func harness(_ failure: ReplayAPI.Failure?) -> (ReplayAPI, () -> PatientHomeStore) {
        let api = ReplayAPI(failure)
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "replay-test")
        addTeardownBlock {
            try? FileManager.default.removeItem(at: root)
            try? key.deleteKey()
        }
        let patient = PatientProfileSummary(id: UUID().uuidString, firstName: "Test", lastName: "Account",
            preferredName: nil, email: nil, status: "active", riskLevel: "low", trackingStreak: 0,
            longestStreak: 0, lastCheckinAt: nil, timezone: "America/New_York", onboardingComplete: true, role: "patient")
        return (api, {
            let store = DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
            return PatientHomeStore(apiClient: api, patient: patient, drafts: store)
        })
    }

    func testLostSaveAndSubmitAcknowledgementsSurviveReopen() async throws {
        for failure in [ReplayAPI.Failure.lostSave, .lostSubmit] {
            let (api, newStore) = harness(failure)
            let store = newStore()
            await store.load()
            let answer = CheckInResult(mood: 5, sleepHours: 6.75, anxiety: 7, mania: 4)
            do { try await store.submitCheckIn(answer); XCTFail("Expected uncertain delivery") }
            catch CheckInSyncError.queued {}
            let first = try XCTUnwrap(store.transaction)
            XCTAssertEqual(first.draft.baseRevision, 0)
            let reopened = newStore()
            await reopened.load()
            XCTAssertEqual(reopened.transaction, first)
            await reopened.replay()
            let saves = await api.saves
            let submits = await api.submits
            XCTAssertEqual(saves.count, failure == .lostSave ? 2 : 1)
            XCTAssertEqual(submits.count, failure == .lostSubmit ? 2 : 1)
            XCTAssertNotNil(first.draft.clientMutationId)
            XCTAssertTrue(saves.allSatisfy { $0 == first.draft })
            XCTAssertTrue(submits.allSatisfy { $0 == first.submitID })
            XCTAssertNil(reopened.transaction)
            let final = newStore()
            await final.load()
            XCTAssertNil(final.transaction)
        }
    }

    func testConflictBlocksReplayUntilReviewedAndExplicitlySaved() async throws {
        let (api, newStore) = harness(.conflict)
        let store = newStore()
        await store.load()
        let answer = CheckInResult(mood: 4, sleepHours: 5, anxiety: 7)
        do { try await store.submitCheckIn(answer); XCTFail() }
        catch CheckInSyncError.conflict {}
        let reopened = newStore()
        await reopened.load()
        await reopened.replay()
        XCTAssertTrue(reopened.requiresReview)
        let latest = try await reopened.latestForReview()
        try await reopened.resolve(latest: latest, keepMine: true)
        await reopened.replay()
        let before = await api.saves
        XCTAssertEqual(before.count, 1)
        try await reopened.submitCheckIn(answer)
        let after = await api.saves
        XCTAssertEqual(after.count, 2)
        XCTAssertEqual(after.last?.baseRevision, 7)
        XCTAssertNotEqual(after.first?.clientMutationId, after.last?.clientMutationId)
    }

    func testHeavyDayThenFullPreservesRevisionAndAllAnswers() async throws {
        let (api, newStore) = harness(nil)
        let store = newStore()
        await store.load()
        try await store.submitCheckIn(.init(mode: .heavyDay))
        XCTAssertTrue(store.upgrade)
        let trigger = UUID().uuidString
        let full = CheckInResult(mood: 6, feelings: ["calm"], sleepHours: 7.25, sleepQuality: 5,
            energy: 7, anhedonia: 2, anxiety: 4, bodyRegions: ["head"], bodyAllOver: false,
            mania: 3, triggers: [trigger], suicidalIdeation: 0, note: "Fictional note", mode: .full,
            sleepLatencyMinutes: 15, racingThoughts: false, decreasedSleepNeed: true,
            triggerSeverities: [trigger: 6])
        try await store.submitCheckIn(full)
        let saves = await api.saves
        XCTAssertEqual(saves.count, 2)
        XCTAssertEqual(saves.first?.checkIn, CheckInResult(mode: .heavyDay))
        XCTAssertEqual(saves.last?.checkIn, full)
        XCTAssertEqual(saves.last?.baseRevision, 1)
        XCTAssertFalse(store.upgrade)
    }

    func testPatientCalendarDayAroundDST() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T04:30:00Z"))
        XCTAssertEqual(PatientHomeStore.todayString(in: try XCTUnwrap(TimeZone(identifier: "America/New_York")), at: instant), "2026-03-09")
        XCTAssertEqual(PatientHomeStore.todayString(in: try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles")), at: instant), "2026-03-08")
    }
}
