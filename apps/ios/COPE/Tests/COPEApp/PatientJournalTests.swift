import XCTest
@testable import COPE

final class PatientJournalTests: XCTestCase {
    func testCreatePrivateAndNeverChangeSharingOnEdit() throws {
        func wire(_ creating: Bool) throws -> [String: Any] {
            let bytes = try JSONEncoder().encode(PatientJournalWrite(text: "Example", creating: creating, expected: "timestamp"))
            return try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        }
        XCTAssertEqual(try wire(true)["is_shared_with_care_team"] as? Bool, false)
        XCTAssertNil(try wire(false)["is_shared_with_care_team"])
        XCTAssertEqual(try wire(true)["create_only"] as? Bool, true)
        XCTAssertNil(try wire(true)["expected_updated_at"])
        XCTAssertNil(try wire(false)["create_only"])
        XCTAssertEqual(try wire(false)["expected_updated_at"] as? String, "timestamp")
    }

    func testNewDraftCannotOverwriteSameDayEntryOrChangedSharing() {
        let row = PatientJournalRow(id: UUID(), entry_date: "2026-12-26", shared_with_clinician: false,
                                    word_count: 1, body: "Original", updated_at: "initial")
        let changed = PatientJournalRow(id: row.id, entry_date: row.day, shared_with_clinician: true,
                                        word_count: 1, body: row.body, updated_at: "initial")
        XCTAssertFalse(PatientJournalDraft(text: "New", original: nil).matches(row))
        let draft = PatientJournalDraft(text: "Edit", original: row)
        XCTAssertTrue(draft.matches(row))
        XCTAssertFalse(draft.matches(changed))
        XCTAssertFalse(draft.matches(nil))
    }

    func testSearchOnlyMatchesLocalContentAndEscapesOperators() throws {
        let row = PatientJournalRow(id: UUID(), entry_date: "2026-12-26", shared_with_clinician: false,
                                    word_count: 1, body: "Walked", updated_at: "initial")
        let cache = PatientJournalCache(entries: [row.day: row], drafts: ["2026-12-25": .init(text: "Music", original: nil)])
        XCTAssertEqual(try cache.search("walk"), [row.day])
        XCTAssertEqual(try cache.search("MUSIC"), ["2026-12-25"])
        XCTAssertTrue(try cache.search("missing\" OR \"Music").isEmpty)
        XCTAssertTrue(try PatientJournalCache().search("walk").isEmpty)
    }

    @MainActor
    func testDraftEncryptionIsolationAndCleanup() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "journal-test")
        defer {
            try? FileManager.default.removeItem(at: root)
            try? key.deleteKey()
        }
        let disk = DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
        let account = UUID()
        let cache = PatientJournalCache(drafts: ["2026-12-25": .init(text: "Synthetic draft", original: nil)])
        try await disk.saveJournalCache(cache, for: account)
        let file = try await disk.journalURL(account)
        XCTAssertNil(try Data(contentsOf: file).range(of: Data("Synthetic draft".utf8)))
        let restored = try await disk.journalCache(account)
        let other = try await disk.journalCache(UUID())
        XCTAssertEqual(restored, cache)
        XCTAssertEqual(other, PatientJournalCache())
        try await disk.deleteAllDrafts()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
}
