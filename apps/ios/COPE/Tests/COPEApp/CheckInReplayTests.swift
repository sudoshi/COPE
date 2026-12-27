import XCTest
import FeatureToday
@testable import COPE

private actor ReplayAPI: DailyEntryAPIProviding {
    let id = UUID().uuidString
    var saves: [DailyEntryDraft] = []
    var submits: [UUID] = []
    enum Failure { case lostSave, lostSubmit, conflict, rejected, missingRevision, invalidRevision }
    var failure: Failure?
    init(_ failure: Failure?) { self.failure = failure }

    private var submitted: DailyEntrySummary?
    func setServerDay(_ entry: DailyEntrySummary) { submitted = entry }
    func todayDailyEntry() async throws -> DailyEntrySummary? { submitted }
    func dailyEntry(on date: String) async throws -> DailyEntrySummary? {
        .init(id: id, entryDate: date, mood: 5, submittedAt: nil, completionPct: nil, coreComplete: nil,
              wellnessComplete: nil, triggersComplete: nil, symptomsComplete: nil,
              journalComplete: nil, revision: 7, checkInMode: "quick")
    }
    func saveDailyEntry(_ draft: DailyEntryDraft) async throws -> DailyEntryWriteResult {
        saves.append(draft)
        if failure == .lostSave { failure = nil; throw URLError(.networkConnectionLost) }
        if failure == .conflict { failure = nil; throw APIClientError.revisionConflict }
        if failure == .rejected { throw APIClientError.invalidDailyEntry }
        if failure == .missingRevision { return .init(id: id, entryDate: draft.entryDate, revision: nil) }
        if failure == .invalidRevision { return .init(id: id, entryDate: draft.entryDate, revision: 0) }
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
    private func harness(_ failure: ReplayAPI.Failure?, now: @escaping () -> Date = Date.init) -> (ReplayAPI, () -> PatientHomeStore) {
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
            return PatientHomeStore(apiClient: api, patient: patient, drafts: store, now: now)
        })
    }

    func testOnlyDurablyQueuedFailuresCanReleaseTheDiscardGuard() {
        XCTAssertFalse(CheckInSyncError.storage.answersSavedOnDevice)
        XCTAssertFalse(CheckInSyncError.blocked.answersSavedOnDevice)
        XCTAssertTrue(CheckInSyncError.queued.answersSavedOnDevice)
        XCTAssertTrue(CheckInSyncError.conflict.answersSavedOnDevice)
        XCTAssertTrue(CheckInSyncError.rejected.answersSavedOnDevice)
    }

    func testUnversionedAndRejectedWritesRequireReviewAndCanBeDiscarded() async throws {
        for failure in [ReplayAPI.Failure.rejected, .missingRevision, .invalidRevision] {
            let (api, newStore) = harness(failure)
            let store = newStore()
            await store.load()
            let answer = CheckInResult(mood: 5, sleepHours: 6.75, anxiety: 4, mode: .quick)
            do { try await store.submitCheckIn(answer); XCTFail("Expected manual review") }
            catch CheckInSyncError.rejected {}
            let reopened = newStore()
            await reopened.load()
            await reopened.replay()
            XCTAssertTrue(reopened.requiresReview)
            XCTAssertEqual(reopened.pending?.checkIn, answer)
            let saves = await api.saves
            let submits = await api.submits
            XCTAssertEqual(saves.count, 1)
            XCTAssertTrue(submits.isEmpty)
            try await reopened.resolve(latest: nil, keepMine: false)
            XCTAssertNil(reopened.pending)
            XCTAssertFalse(reopened.requiresReview)
            XCTAssertEqual(reopened.today.status, .open)
        }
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
        XCTAssertFalse(store.today.offerSleepGuide)
        let trigger = UUID().uuidString
        let full = CheckInResult(mood: 6, feelings: ["calm"], sleepHours: 7.25, sleepQuality: 5,
            energy: 7, anhedonia: 2, anxiety: 4, bodyRegions: ["head"], bodyAllOver: false,
            mania: 3, triggers: [trigger], suicidalIdeation: 0, note: "Fictional note", mode: .full,
            sleepLatencyMinutes: 15, racingThoughts: false, decreasedSleepNeed: true,
            triggerSeverities: [trigger: 6])
        try await store.submitCheckIn(full)
        XCTAssertTrue(store.today.offerSleepGuide)
        let saves = await api.saves
        XCTAssertEqual(saves.count, 2)
        XCTAssertEqual(saves.first?.checkIn, CheckInResult(mode: .heavyDay))
        XCTAssertEqual(saves.last?.checkIn, full)
        XCTAssertEqual(saves.last?.baseRevision, 1)
        XCTAssertFalse(store.upgrade)
    }

    func testSleepGuideFollowsExplicitSleepDetailAndClearsWithThePatientDay() async throws {
        final class Clock { var instant = Date(timeIntervalSince1970: 0) }
        let clock = Clock()
        clock.instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T03:59:00Z"))
        for (extra, expected) in [("", false), (",\"sleep_quality\":1", true),
                                  (",\"sleep_latency_minutes\":0", true), (",\"sleep_latency_minutes\":45", true)] {
            let (api, build) = harness(nil, now: { clock.instant })
            let data = Data("""
            {"id":"entry","entry_date":"2026-03-08","mood":5,"sleep_hours":7,
             "submitted_at":"2026-03-09T03:45:00Z","check_in_mode":"full"\(extra)}
            """.utf8)
            let entry = try JSONDecoder().decode(DailyEntrySummary.self, from: data)
            await api.setServerDay(entry)
            let store = build()
            await store.load()
            XCTAssertEqual(store.today.status, .submitted)
            XCTAssertEqual(store.today.offerSleepGuide, expected)
            clock.instant = clock.instant.addingTimeInterval(120)
            await store.refreshDayIfNeeded()
            XCTAssertFalse(store.today.offerSleepGuide)
            clock.instant = clock.instant.addingTimeInterval(-120)
        }
    }

    func testUnfinishedAnswersNeverReplayAndExpireAtPatientMidnight() async throws {
        final class Clock { var instant = Date(timeIntervalSince1970: 0) }
        let clock = Clock()
        clock.instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T03:59:00Z"))
        let (api, build) = harness(nil, now: { clock.instant })
        let first = build()
        await first.load()
        let form = CheckInProgress(answers: .init(mood: 6), period: .day, step: "quick")
        try await first.keepForLater(form)
        let second = build()
        await second.load()
        await second.replay()
        let saves = await api.saves
        XCTAssertTrue(saves.isEmpty)
        XCTAssertNil(second.pending)
        XCTAssertEqual(second.unfinished?.progress, form)
        clock.instant = clock.instant.addingTimeInterval(120)
        await second.refreshDayIfNeeded()
        XCTAssertNil(second.unfinished)
        let third = build()
        await third.load()
        XCTAssertNil(third.unfinished)
        try await third.keepForLater(form)
        try await third.submitCheckIn(.init(mood: 6, sleepHours: 7, anxiety: 4))
        XCTAssertNil(third.unfinished)
        let afterSubmission = build()
        await afterSubmission.load()
        XCTAssertNil(afterSubmission.unfinished)
    }

    func testPatientMidnightClearsYesterdayAndKeepsPendingDates() async throws {
        final class Clock { var instant = Date(timeIntervalSince1970: 0) }
        let clock = Clock()
        for queued in [false, true] {
            clock.instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T03:59:00Z"))
            let (_, makeStore) = harness(queued ? .lostSubmit : nil, now: { clock.instant })
            let store = makeStore()
            await store.load()
            do { try await store.submitCheckIn(CheckInResult(mode: .heavyDay)) }
            catch CheckInSyncError.queued { XCTAssertTrue(queued) }
            XCTAssertEqual(store.today.status, queued ? .waiting : .heavy)
            clock.instant = clock.instant.addingTimeInterval(120)
            await store.refreshDayIfNeeded()
            if queued {
                XCTAssertEqual(store.pending?.entryDate, "2026-03-08")
                XCTAssertEqual(store.today.status, .waiting)
                await store.replay()
                XCTAssertTrue(store.today.heroSubtitle.contains("2026-03-08"))
            }
            XCTAssertNil(store.pending)
            XCTAssertEqual(store.today.status, .open)
            XCTAssertFalse(store.completedToday)
            XCTAssertFalse(store.upgrade)
        }
    }

    func testSplitMorningIsDistinctFromCompleteDay() async throws {
        let (_, makeStore) = harness(nil)
        let store = makeStore()
        await store.load()
        try await store.submitCheckIn(CheckInResult(sleepHours: 7, mode: .quick))
        XCTAssertTrue(store.completedAM)
        XCTAssertFalse(store.completedToday)
        XCTAssertEqual(store.today.status, .morning)
        try await store.submitCheckIn(CheckInResult(mood: 7, anxiety: 4, mode: .quick))
        XCTAssertTrue(store.completedToday)
        XCTAssertEqual(store.today.status, .submitted)
    }

    func testPatientCalendarDayAroundDST() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-03-09T04:30:00Z"))
        XCTAssertEqual(PatientHomeStore.todayString(in: try XCTUnwrap(TimeZone(identifier: "America/New_York")), at: instant), "2026-03-09")
        XCTAssertEqual(PatientHomeStore.todayString(in: try XCTUnwrap(TimeZone(identifier: "America/Los_Angeles")), at: instant), "2026-03-08")
    }
}
