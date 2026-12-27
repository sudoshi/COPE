import CryptoKit
import FeatureToday
import Foundation
import XCTest
@testable import COPE

// Isolated session fixture. No real token, account, notification or network request.
private final class SignOutTokenStore: TokenStore, @unchecked Sendable {
    let binding = UUID()
    var tokens: AuthTokens?
    var deletionFails = false
    var deletions = 0

    init() {
        tokens = AuthTokens(accessToken: "synthetic", refreshToken: nil, planSession: binding)
    }

    func loadTokens() throws -> AuthTokens? { tokens }
    func saveTokens(_ tokens: AuthTokens) throws { self.tokens = tokens }
    func deleteTokens() throws {
        deletions += 1
        if deletionFails { throw CocoaError(.fileWriteNoPermission) }
        tokens = nil
    }
}

final class LocalPersistenceTests: XCTestCase {
    func testEncryptedStoreMigratesPlaintextDraftAndRewritesEncryptedPayload() async throws {
        let root = try makeTemporaryDirectory()
        let (secureStore, keyStore) = makeSecureStore()
        let draftStore = DailyEntryDraftStore(
            secureStore: secureStore,
            baseDirectory: root
        )
        let draft = makeDraft(notes: "plaintext migration note")
        let stored = StoredDailyEntryDraft(
            draft: draft,
            updatedAt: Date(timeIntervalSince1970: 1_780_000_000),
            pendingServerSave: true
        )
        let draftURL = root
            .appendingPathComponent("COPE", isDirectory: true)
            .appendingPathComponent("DailyEntryDrafts", isDirectory: true)
            .appendingPathComponent("\(draft.entryDate).json", isDirectory: false)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let plaintext = try encoder.encode(stored)

        try FileManager.default.createDirectory(
            at: draftURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try plaintext.write(to: draftURL, options: [.atomic])

        let restoredPlaintextDraft = try await draftStore.loadDraft(for: draft.entryDate)
        let migrated = try XCTUnwrap(restoredPlaintextDraft)
        XCTAssertEqual(migrated.draft, draft)
        XCTAssertTrue(migrated.pendingServerSave)

        let rewrittenData = try Data(contentsOf: draftURL)
        XCTAssertNotEqual(rewrittenData, plaintext)
        XCTAssertNil(rewrittenData.range(of: Data("plaintext migration note".utf8)))

        try keyStore.deleteKey()
        XCTAssertThrowsError(
            try secureStore.load(StoredDailyEntryDraft.self, from: draftURL, allowPlaintextMigration: false)
        )
    }

    func testDailyEntryDraftStorePersistsEncryptedDraftAndDeletesDraftDirectory() async throws {
        let root = try makeTemporaryDirectory()
        let (secureStore, _) = makeSecureStore()
        let draftStore = DailyEntryDraftStore(
            secureStore: secureStore,
            baseDirectory: root
        )
        let draft = makeDraft(notes: "private saved note")

        let saved = try await draftStore.saveDraft(draft, pendingServerSave: true)
        XCTAssertEqual(saved.draft, draft)
        XCTAssertTrue(saved.pendingServerSave)

        let restoredDraft = try await draftStore.loadDraft(for: draft.entryDate)
        let loaded = try XCTUnwrap(restoredDraft)
        XCTAssertEqual(loaded.draft, draft)
        XCTAssertTrue(loaded.pendingServerSave)

        let draftURL = root
            .appendingPathComponent("COPE", isDirectory: true)
            .appendingPathComponent("DailyEntryDrafts", isDirectory: true)
            .appendingPathComponent("\(draft.entryDate).json", isDirectory: false)
        let encryptedData = try Data(contentsOf: draftURL)
        XCTAssertNil(encryptedData.range(of: Data("private saved note".utf8)))

        try await draftStore.deleteAllDrafts()
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: draftURL.deletingLastPathComponent().path)
        )
    }

    func testOutboxStoreUpsertsOrdersAndDeletesEncryptedOperations() async throws {
        let root = try makeTemporaryDirectory()
        let (secureStore, _) = makeSecureStore()
        let outboxStore = LocalOutboxStore(
            secureStore: secureStore,
            baseDirectory: root
        )
        let firstDraft = makeDraft(notes: "first queued note")
        let updatedDraft = makeDraft(notes: "updated queued note")

        let firstSave = try await outboxStore.enqueueDailyEntrySave(firstDraft)
        let updatedSave = try await outboxStore.enqueueDailyEntrySave(
            updatedDraft,
            lastError: "offline"
        )
        let saveThenSubmit = try await outboxStore.enqueueDailyEntrySaveAndSubmit(updatedDraft)
        _ = try await outboxStore.enqueueDailyEntrySubmit(
            entryID: "BE390C0B-5AA2-47C6-A7BA-11C915F7DBBA",
            entryDate: updatedDraft.entryDate,
            lastError: "submit offline"
        )

        XCTAssertEqual(firstSave.id, updatedSave.id)
        XCTAssertEqual(updatedSave.attemptCount, 1)

        let pending = try await outboxStore.pendingOperations()
        XCTAssertEqual(pending.count, 3)
        XCTAssertEqual(Set(pending.map(\.kind)), [.dailyEntrySave, .dailyEntrySaveAndSubmit, .dailyEntrySubmit])

        let saveOperation = try XCTUnwrap(pending.first { $0.kind == .dailyEntrySave })
        XCTAssertEqual(saveOperation.draft, updatedDraft)
        XCTAssertEqual(saveOperation.lastError, "offline")

        let outboxURL = root
            .appendingPathComponent("COPE", isDirectory: true)
            .appendingPathComponent("Outbox", isDirectory: true)
            .appendingPathComponent("operations.json", isDirectory: false)
        let encryptedData = try Data(contentsOf: outboxURL)
        XCTAssertNil(encryptedData.range(of: Data("updated queued note".utf8)))

        try await outboxStore.deleteOperations(kind: .dailyEntrySave, entryDate: updatedDraft.entryDate)
        let pendingAfterSaveDelete = try await outboxStore.pendingOperations()
        XCTAssertEqual(pendingAfterSaveDelete.count, 2)

        try await outboxStore.deleteOperation(id: saveThenSubmit.id)
        let pendingAfterOperationDelete = try await outboxStore.pendingOperations()
        XCTAssertEqual(pendingAfterOperationDelete.map(\.kind), [.dailyEntrySubmit])
    }

    func testLocalPatientDataWiperDeletesDraftsOutboxAndEncryptionKey() async throws {
        let root = try makeTemporaryDirectory()
        let (secureStore, keyStore) = makeSecureStore()
        let draftStore = DailyEntryDraftStore(
            secureStore: secureStore,
            baseDirectory: root
        )
        let outboxStore = LocalOutboxStore(
            secureStore: secureStore,
            baseDirectory: root
        )
        let draft = makeDraft(notes: "wipe me")

        _ = try await draftStore.saveDraft(draft, pendingServerSave: true)
        _ = try await outboxStore.enqueueDailyEntrySave(draft)
        let keyBeforeWipe = try keyData(from: keyStore)

        let wiper = LocalPatientDataWiper(
            draftStore: draftStore,
            outboxStore: outboxStore
        )
        await wiper.wipe()

        let copeDirectory = root.appendingPathComponent("COPE", isDirectory: true)
        XCTAssertFalse(
            FileManager.default.fileExists(
                atPath: copeDirectory.appendingPathComponent("DailyEntryDrafts", isDirectory: true).path
            )
        )
        XCTAssertFalse(
            FileManager.default.fileExists(
                atPath: copeDirectory.appendingPathComponent("Outbox", isDirectory: true).path
            )
        )
        let pendingAfterWipe = try await outboxStore.pendingOperations()
        XCTAssertEqual(pendingAfterWipe, [])

        let keyAfterWipe = try keyData(from: keyStore)
        XCTAssertNotEqual(keyBeforeWipe, keyAfterWipe)
    }

    func testPendingCheckInsStayEncryptedAndAccountScopedAfterReopen() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let first = UUID(), second = UUID()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let draft = makeDraft(notes: "Synthetic pending answer")
        try await store.setPending(draft, for: first)
        let reopened = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let other = try await reopened.pending(for: second)
        XCTAssertNil(other)
        try await reopened.setPending(nil, for: second)
        let restored = try await reopened.pending(for: first)
        XCTAssertEqual(restored, draft)
        let file = root.appendingPathComponent("COPE/DailyEntryDrafts/pending-\(first.uuidString).json")
        XCTAssertNil(try Data(contentsOf: file).range(of: Data("Synthetic pending answer".utf8)))
    }

    func testLetterStaysPrivateAcrossAccountsReopenEditDeleteAndWipe() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let account = UUID()
        let other = UUID()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let message = "Fictional message for later"
        try await store.saveLetter(message, for: account)
        let folder = root.appendingPathComponent("COPE/DailyEntryDrafts/Letters")
        XCTAssertTrue(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        let bytes = try Data(contentsOf: folder.appendingPathComponent(account.uuidString))
        XCTAssertNil(bytes.range(of: Data(message.utf8)))
        let reopened = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let hasInvitation = try await reopened.hasLetter(for: account)
        let otherInvitation = try await reopened.hasLetter(for: other)
        XCTAssertTrue(hasInvitation)
        XCTAssertFalse(otherInvitation)
        let before = try await reopened.letter(for: account)
        let isolated = try await reopened.letter(for: other)
        XCTAssertEqual(before, message)
        XCTAssertNil(isolated)
        for invalid in ["   ", String(repeating: "A", count: 1001)] {
            do { try await reopened.saveLetter(invalid, for: account); XCTFail("Invalid note accepted") }
            catch DailyEntryDraftStore.LetterError.invalid {}
        }
        let preserved = try await reopened.letter(for: account)
        XCTAssertEqual(preserved, message)
        try await reopened.saveLetter("Revised", for: account)
        let revised = try await store.letter(for: account)
        XCTAssertEqual(revised, "Revised")
        try await reopened.saveLetter(nil, for: account)
        let deleted = try await store.letter(for: account)
        XCTAssertNil(deleted)
        let invitationAfterDeletion = try await store.hasLetter(for: account)
        XCTAssertFalse(invitationAfterDeletion)
        try await store.saveLetter(message, for: other)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        await LocalPatientDataWiper(draftStore: store, outboxStore: outbox).wipe()
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func testSigningOutAfterRecoveryPreservesTheOtherAccountAndKey() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, key) = makeSecureStore()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        let wiper = LocalPatientDataWiper(draftStore: store, outboxStore: outbox)
        let first = UUID(), second = UUID()
        let draft = makeDraft(notes: "Synthetic check-in")
        let form = UnsentForm(day: draft.entryDate, revision: 1,
            progress: CheckInProgress(answers: .init(mood: 5), period: .day, step: "quick"))
        for patient in [first, second] {
            try await store.setPending(draft, for: patient)
            try await store.keep(form, for: patient)
            try await store.saveLetter("Synthetic letter", for: patient)
            try await store.beginWeek(account: patient)
        }
        try await wiper.remember(first, binding: Data([1]))
        let before = try keyData(from: key)

        // Lock recovery removed the original credentials. A new session must
        // not inherit the previous patient's identity during offline cleanup.
        try await wiper.prepareSignOut(account: nil, binding: Data([2]))
        try await wiper.finishSignOut()
        let unaffected = try await store.pending(for: first)
        XCTAssertEqual(unaffected, draft)
        try await wiper.remember(second, binding: Data([2]))
        try await wiper.prepareSignOut(account: nil, binding: Data([2]))
        try await wiper.finishSignOut()

        let reopened = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let firstPending = try await reopened.pending(for: first)
        let firstUnfinished = try await reopened.unfinished(for: first, day: draft.entryDate)
        let firstLetter = try await reopened.letter(for: first)
        let firstWeek = try await reopened.week(first)
        XCTAssertEqual(firstPending, draft)
        XCTAssertEqual(firstUnfinished, form)
        XCTAssertEqual(firstLetter, "Synthetic letter")
        XCTAssertNotNil(firstWeek)
        let secondPending = try await reopened.pending(for: second)
        let secondUnfinished = try await reopened.unfinished(for: second, day: draft.entryDate)
        let secondLetter = try await reopened.letter(for: second)
        let secondWeek = try await reopened.week(second)
        XCTAssertNil(secondPending)
        XCTAssertNil(secondUnfinished)
        XCTAssertNil(secondLetter)
        XCTAssertNil(secondWeek)
        XCTAssertEqual(try keyData(from: key), before)

        try await wiper.prepareSignOut(account: first, binding: nil)
        try await wiper.finishSignOut()
        XCTAssertNotEqual(try keyData(from: key), before)
    }

    func testOfflineSignOutUsesOnlyASessionBoundPlanWhenOwnerRecordIsMissing() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        let wiper = LocalPatientDataWiper(draftStore: store, outboxStore: outbox)
        let account = UUID()
        let binding = Data([1, 2])
        let plan = SafetyPlan(id: "synthetic", warningSigns: [], internalCopingStrategies: [],
                              supportContacts: [], socialDistractions: [], crisisLinePhone: nil,
                              crisisLineName: nil, erAddress: nil, emergencySteps: nil, reasonsForLiving: [],
                              patientSignatureAt: nil, clinicianSignatureAt: nil, updatedAt: nil)
        try await store.replacePlan(PlanCopy(account: account, binding: binding, plan: plan, saved: Date()))
        try await store.saveLetter("Synthetic letter", for: account)

        try await wiper.prepareSignOut(account: nil, binding: Data([3]))
        try await wiper.finishSignOut()
        let otherPlan = try await wiper.offlinePlan(binding: Data([3]))
        let retained = try await wiper.offlinePlan(binding: binding)
        let retainedLetter = try await store.letter(for: account)
        XCTAssertNil(otherPlan)
        XCTAssertEqual(retained?.account, account)
        XCTAssertEqual(retainedLetter, "Synthetic letter")

        try await wiper.prepareSignOut(account: nil, binding: binding)
        try await wiper.finishSignOut()
        let removedPlan = try await wiper.offlinePlan(binding: binding)
        let removedLetter = try await store.letter(for: account)
        XCTAssertNil(removedPlan)
        XCTAssertNil(removedLetter)
    }

    @MainActor
    func testFailedCredentialDeletionBlocksRestorationUntilSignOutFinishes() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        let wiper = LocalPatientDataWiper(draftStore: store, outboxStore: outbox)
        let defaults = makePreferences()
        let tokens = SignOutTokenStore()
        let account = UUID()
        let binding = Data(tokens.binding.uuidString.utf8)
        try await wiper.remember(account, binding: binding)
        try await store.saveLetter("Synthetic letter", for: account)
        var remindersCleared = 0
        func launch() -> SessionViewModel {
            SessionViewModel(apiClient: APIClient(tokenStore: tokens), localDataWiper: wiper,
                             defaults: defaults, clearDeviceReminders: { remindersCleared += 1 })
        }

        tokens.deletionFails = true
        let first = launch()
        await first.signOut()
        XCTAssertTrue(first.signOutFailed && first.restoreFailed)
        XCTAssertFalse(first.isAuthenticated)
        XCTAssertNil(first.profile)
        XCTAssertNil(first.offlinePlan)
        XCTAssertNotNil(tokens.tokens)
        let retry = launch()
        await retry.restoreSession()
        XCTAssertTrue(retry.signOutFailed)
        XCTAssertEqual(tokens.deletions, 2)

        tokens.deletionFails = false
        await retry.restoreSession()
        XCTAssertFalse(retry.isAuthenticated || retry.signOutFailed || retry.restoreFailed)
        XCTAssertNil(tokens.tokens)
        XCTAssertEqual(remindersCleared, 1)
        let letter = try await store.letter(for: account)
        XCTAssertNil(letter)
    }

    @MainActor
    func testInterruptedLocalCleanupRetriesAfterCredentialsAreGone() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        let wiper = LocalPatientDataWiper(draftStore: store, outboxStore: outbox)
        let defaults = makePreferences()
        let tokens = SignOutTokenStore()
        let account = UUID()
        try await wiper.remember(account, binding: Data(tokens.binding.uuidString.utf8))
        try await store.saveLetter("Synthetic letter", for: account)
        let folder = try await store.storageDirectory()
        let moved = root.appendingPathComponent("suspended")
        let first = SessionViewModel(apiClient: APIClient(tokenStore: tokens), localDataWiper: wiper,
            defaults: defaults, clearDeviceReminders: {
                do {
                    try FileManager.default.moveItem(at: folder, to: moved)
                    try Data().write(to: folder)
                } catch { XCTFail("Unable to simulate interrupted storage") }
            })
        await first.signOut()
        XCTAssertTrue(first.signOutFailed && first.restoreFailed)
        XCTAssertNil(tokens.tokens)
        try FileManager.default.removeItem(at: folder)
        try FileManager.default.moveItem(at: moved, to: folder)

        // Simulate an interrupted preferences flush. The encrypted marker is
        // the only surviving evidence that cleanup must run on this launch.
        let next = SessionViewModel(apiClient: APIClient(tokenStore: tokens), localDataWiper: wiper,
                                    defaults: makePreferences(), clearDeviceReminders: {})
        await next.restoreSession()
        XCTAssertFalse(next.restoreFailed || next.signOutFailed || next.isAuthenticated)
        XCTAssertEqual(tokens.deletions, 2)
        let letter = try await store.letter(for: account)
        XCTAssertNil(letter)
    }

    @MainActor
    func testWrongRoleClearsOnlyCredentialsEvenAfterRetry() async throws {
        let root = try makeTemporaryDirectory()
        let (secure, _) = makeSecureStore()
        let store = DailyEntryDraftStore(secureStore: secure, baseDirectory: root)
        let outbox = LocalOutboxStore(secureStore: secure, baseDirectory: root)
        let wiper = LocalPatientDataWiper(draftStore: store, outboxStore: outbox)
        let defaults = makePreferences()
        let account = UUID()
        let draft = makeDraft(notes: "Synthetic pending answer")
        try await store.setPending(draft, for: account)
        let tokens = SignOutTokenStore()
        try await wiper.remember(account, binding: Data(tokens.binding.uuidString.utf8))
        let model = SessionViewModel(apiClient: APIClient(tokenStore: tokens), localDataWiper: wiper,
                                    defaults: defaults, clearDeviceReminders: { XCTFail("Unexpected reminder cleanup") })
        tokens.deletionFails = true
        do {
            try await model.completePatientSession(.init(userID: UUID(), email: "test@example.invalid",
                role: "clinician", organizationID: UUID(), patientID: nil))
            XCTFail("Expected nonpatient role rejection")
        } catch APIClientError.patientRoleRequired {}
        XCTAssertTrue(model.signOutFailed)
        tokens.deletionFails = false
        await model.restoreSession()
        XCTAssertFalse(model.isAuthenticated || model.signOutFailed)
        XCTAssertNil(tokens.tokens)
        let retained = try await store.pending(for: account)
        XCTAssertEqual(retained, draft)
    }

    private func makePreferences() -> UserDefaults {
        let name = "cope.test.signout." + UUID().uuidString
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        return UserDefaults(suiteName: name)!
    }

    private func makeTemporaryDirectory(
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("COPELocalPersistenceTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock {
            try? FileManager.default.removeItem(at: directory)
        }
        return directory
    }

    private func makeSecureStore() -> (EncryptedLocalFileStore, LocalEncryptionKeyStore) {
        let keyStore = LocalEncryptionKeyStore(
            service: "com.cope.tests.local-persistence.\(UUID().uuidString)",
            account: "test-key"
        )
        addTeardownBlock {
            try? keyStore.deleteKey()
        }
        return (EncryptedLocalFileStore(keyStore: keyStore), keyStore)
    }

    private func makeDraft(notes: String?) -> DailyEntryDraft {
        DailyEntryDraft(
            entryDate: "2026-06-29",
            moodScore: 7,
            sleepHours: 6.5,
            anxietyScore: 3,
            stressScore: 4,
            suicidalIdeation: 0,
            notes: notes
        )
    }

    private func keyData(from keyStore: LocalEncryptionKeyStore) throws -> Data {
        try keyStore.loadOrCreateKey().withUnsafeBytes { Data($0) }
    }
}
