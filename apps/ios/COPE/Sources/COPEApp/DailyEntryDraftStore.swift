import Foundation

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
