import Foundation

struct LocalPatientDataWiper {
    static let shared = LocalPatientDataWiper()

    private let draftStore: DailyEntryDraftStore
    private let outboxStore: LocalOutboxStore

    init(
        draftStore: DailyEntryDraftStore = .shared,
        outboxStore: LocalOutboxStore = .shared
    ) {
        self.draftStore = draftStore
        self.outboxStore = outboxStore
    }

    func remember(_ account: UUID, binding: Data) async throws {
        try await draftStore.rememberOwner(account, binding: binding)
    }

    func hasStagedRemoval() async throws -> Bool {
        try await draftStore.hasStagedRemoval()
    }

    func offlinePlan(binding: Data) async throws -> PlanCopy? {
        try await draftStore.planCopy(binding: binding, account: nil)
    }

    func prepareSignOut(account: UUID?, binding: Data?) async throws {
        try await draftStore.stageRemoval(account: account, binding: binding)
    }

    func finishSignOut() async throws {
        try await draftStore.removeStagedPatient()
        guard try await !draftStore.hasRetainedPatientData() else { return }
        try await outboxStore.deleteAll()
        try await draftStore.clearKeyIfUnused()
    }

    /// Whole-device reset only. A patient signing out uses the scoped methods above.
    @discardableResult
    func wipe() async -> Bool {
        do {
            try await draftStore.deleteAllDrafts()
            try await outboxStore.deleteAll()
            try await outboxStore.deleteEncryptionKey()
            return true
        } catch {
            return false
        }
    }
}
