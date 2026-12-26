import Foundation

struct StoredDailyEntryDraft: Codable, Equatable {
    let draft: DailyEntryDraft
    let updatedAt: Date
    let pendingServerSave: Bool
}

actor DailyEntryDraftStore {
    static let shared = DailyEntryDraftStore()

    private let fileManager: FileManager
    private let secureStore: EncryptedLocalFileStore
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

    private func storageDirectory() throws -> URL {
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

// One explicitly retried submission per account. Keep its original local day
// across midnight and never replay a different user's legacy unscoped drafts.
extension DailyEntryDraftStore {
    private func pendingURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("pending-\(account.uuidString).json")
    }

    func pending(for account: UUID) throws -> DailyEntryDraft? {
        try secureStore.load(DailyEntryDraft.self, from: pendingURL(account), allowPlaintextMigration: false)
    }

    func setPending(_ draft: DailyEntryDraft?, for account: UUID) throws {
        let url = try pendingURL(account)
        if let draft {
            try secureStore.save(draft, to: url)
        } else {
            try secureStore.deleteFile(at: url)
        }
    }
}
