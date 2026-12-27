import Foundation
import FeatureToday

struct StoredDailyEntryDraft: Codable, Equatable {
    let draft: DailyEntryDraft
    let updatedAt: Date
    let pendingServerSave: Bool
}

actor DailyEntryDraftStore {
    static let shared = DailyEntryDraftStore()

    private let fileManager: FileManager
    let secureStore: EncryptedLocalFileStore
    private let baseDirectory: URL?

    init(
        fileManager: FileManager = .default,
        secureStore: EncryptedLocalFileStore = EncryptedLocalFileStore(),
        baseDirectory: URL? = nil
    ) {
        self.fileManager = fileManager
        self.secureStore = secureStore
        self.baseDirectory = baseDirectory
    }

    func loadDraft(for entryDate: String) throws -> StoredDailyEntryDraft? {
        let url = try draftURL(for: entryDate)
        return try secureStore.load(StoredDailyEntryDraft.self, from: url)
    }

    @discardableResult
    func saveDraft(_ draft: DailyEntryDraft, pendingServerSave: Bool) throws -> StoredDailyEntryDraft {
        let record = StoredDailyEntryDraft(
            draft: draft,
            updatedAt: Date(),
            pendingServerSave: pendingServerSave
        )
        let url = try draftURL(for: draft.entryDate)

        try secureStore.save(record, to: url)
        return record
    }

    func deleteDraft(for entryDate: String) throws {
        let url = try draftURL(for: entryDate)
        try secureStore.deleteFile(at: url)
    }

    func deleteAllDrafts() throws {
        try secureStore.deleteDirectory(at: storageDirectory())
    }

    // A lock reset may intentionally retain other patients' queued answers.
    // Keep the identity for an offline sign-out encrypted and session-bound.
    // A nil binding marks a staged removal that survives credential deletion.
    private struct Owner: Codable, Equatable {
        let account: UUID
        let binding: Data?
    }

    private func ownerURL() throws -> URL {
        try storageDirectory().appendingPathComponent("session-owner")
    }

    func hasStagedRemoval() throws -> Bool {
        guard let owner = try secureStore.load(Owner.self, from: ownerURL(), allowPlaintextMigration: false)
        else { return false }
        return owner.binding == nil
    }

    func rememberOwner(_ account: UUID, binding: Data) throws {
        let url = try ownerURL()
        let next = Owner(account: account, binding: binding)
        let current = try secureStore.load(Owner.self, from: url, allowPlaintextMigration: false)
        if let current, current.binding == nil { throw CocoaError(.fileWriteNoPermission) }
        if current != next { try secureStore.save(next, to: url) }
    }

    func stageRemoval(account: UUID?, binding: Data?) throws {
        let url = try ownerURL()
        var target = account
        if target == nil {
            let owner = try secureStore.load(Owner.self, from: url, allowPlaintextMigration: false)
            if let owner, owner.binding == nil { return } // Already staged before interruption.
            guard let binding else { return }
            if let owner, owner.binding == binding {
                target = owner.account
            } else {
                // Older versions stored the session binding only in the plan.
                target = try planCopy(binding: binding, account: nil)?.account
            }
        }
        if let target { try secureStore.save(Owner(account: target, binding: nil), to: url) }
    }

    func removeStagedPatient() throws {
        let ownerFile = try ownerURL()
        guard let owner = try secureStore.load(Owner.self, from: ownerFile, allowPlaintextMigration: false),
              owner.binding == nil else { return }
        let directory = ownerFile.deletingLastPathComponent()
        let id = owner.account.uuidString
        for name in ["pending-\(id).json", "unfinished-\(id)", "messages-\(id).json",
                     "journal-\(id)", "moments-\(id)", "week-\(id)", "return-\(id)",
                     "health-prefs-\(id)", "Letters/\(id)"] {
            try secureStore.deleteFile(at: directory.appendingPathComponent(name))
        }
        if try planCopy(binding: Data(), account: owner.account) != nil {
            try replacePlan(nil)
        }
        // Keep the staged identity until every required deletion succeeds.
        try secureStore.deleteFile(at: ownerFile)
    }

    func hasRetainedPatientData() throws -> Bool {
        let directory = try storageDirectory()
        for name in try fileManager.contentsOfDirectory(atPath: directory.path) {
            // Before account-scoped storage, drafts were named YYYY-MM-DD.json.
            if name.wholeMatch(of: #/[0-9]{4}-[0-9]{2}-[0-9]{2}\.json/#) != nil { continue }
            if name == "Letters",
               try fileManager.contentsOfDirectory(atPath: directory.appendingPathComponent(name).path).isEmpty {
                continue
            }
            return true
        }
        return false
    }

    // Only the last patient may remove the device-wide key. The final
    // directory check and key deletion both run on the draft-writing actor.
    func clearKeyIfUnused() throws {
        guard try !hasRetainedPatientData() else { return }
        try deleteAllDrafts()
        try secureStore.deleteEncryptionKey()
    }

    private func draftURL(for entryDate: String) throws -> URL {
        try storageDirectory().appendingPathComponent("\(entryDate).json", isDirectory: false)
    }

    func storageDirectory() throws -> URL {
        let supportDirectory = try supportDirectory()
        let directory = supportDirectory
            .appendingPathComponent("COPE", isDirectory: true)
            .appendingPathComponent("DailyEntryDrafts", isDirectory: true)

        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        try fileManager.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: directory.path)
        return directory
    }

    private func supportDirectory() throws -> URL {
        if let baseDirectory {
            return baseDirectory
        }

        return try fileManager.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        )
    }
}

// One durable transaction per patient. Acknowledging the save and advancing
// to submit is an atomic encrypted file replacement, even across relaunch.
struct PendingCheckIn: Codable, Equatable {
    var draft: DailyEntryDraft
    var submitID = UUID()
    var savedID: String?
    var savedRevision: Int?
    var needsReview = false
}

extension DailyEntryDraftStore {
    private func pendingURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("pending-\(account.uuidString).json")
    }

    func transaction(for account: UUID) throws -> PendingCheckIn? {
        let url = try pendingURL(account)
        do {
            return try secureStore.load(PendingCheckIn.self, from: url, allowPlaintextMigration: false)
        } catch is DecodingError {
            // Legacy encrypted drafts have no idempotency keys. Ask before sending.
            let old = try secureStore.load(DailyEntryDraft.self, from: url, allowPlaintextMigration: false)
            return old.map { PendingCheckIn(draft: $0, needsReview: true) }
        }
    }

    func write(_ record: PendingCheckIn?, for account: UUID) throws {
        let url = try pendingURL(account)
        if let record { try secureStore.save(record, to: url) }
        else { try secureStore.deleteFile(at: url) }
    }

    func pending(for account: UUID) throws -> DailyEntryDraft? {
        try transaction(for: account)?.draft
    }

    func setPending(_ draft: DailyEntryDraft?, for account: UUID) throws {
        try write(draft.map { PendingCheckIn(draft: $0, needsReview: true) }, for: account)
    }
}

/// An explicit "finish later" save has no mutation ID and is never replayed.
/// Retain the revision the person saw so a newer remote entry requires review.
struct UnsentForm: Codable, Equatable, Sendable {
    let day: String
    let revision: Int
    let progress: CheckInProgress
}

extension DailyEntryDraftStore {
    private func formURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("unfinished-" + account.uuidString)
    }

    func unfinished(for account: UUID, day: String) throws -> UnsentForm? {
        let url = try formURL(account)
        guard let form = try secureStore.load(UnsentForm.self, from: url, allowPlaintextMigration: false) else {
            return nil
        }
        guard form.day == day else {
            try secureStore.deleteFile(at: url)
            return nil
        }
        return form
    }

    func keep(_ form: UnsentForm?, for account: UUID) throws {
        let url = try formURL(account)
        if let form { try secureStore.save(form, to: url) }
        else { try secureStore.deleteFile(at: url) }
    }
}
