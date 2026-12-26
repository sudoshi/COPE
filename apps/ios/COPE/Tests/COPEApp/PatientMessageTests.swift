import Foundation
import XCTest
@testable import COPE

final class PatientMessageTests: XCTestCase {
    private let thread = UUID()
    private let account = UUID()

    private func ack(_ draft: PatientMessageDraft, crisis: Bool = false) throws -> PatientMessageAck {
        let support = crisis ? #","crisis_resources":{}"# : ""
        return try JSONDecoder().decode(PatientMessageAck.self, from: Data("""
        {"message":{"id":"\(UUID())","thread_id":"\(draft.threadID)","body":"Reply",
        "client_message_id":"\(draft.id)","sender_type":"patient","message_type":"text"}\(support)}
        """.utf8))
    }

    func testReplyUsesOnlySelectedServerIdentifiersAndRejectsInvalidText() throws {
        let id = UUID()
        let prompt = try JSONDecoder().decode(PatientMessage.self, from: Data("""
        {"id":"\(id)","thread_id":"\(thread)","sender_type":"clinician","message_type":"checkin_prompt",
        "body":"How are you?","structured_data":{"quick_replies":[{"id":"same","label":"Same"}]}}
        """.utf8))
        let draft = try PatientMessageDraft(threadID: thread, text: "", selection: (id, try XCTUnwrap(prompt.options.first)))
        XCTAssertEqual(draft.payload.body, "Same")
        XCTAssertEqual(draft.payload.message_type, "checkin_response")
        XCTAssertEqual(draft.payload.structured_data?.prompt_message_id, id)
        XCTAssertEqual(draft.payload.structured_data?.quick_reply_id, "same")
        XCTAssertThrowsError(try PatientMessageDraft(threadID: thread, text: "  "))
        XCTAssertThrowsError(try PatientMessageDraft(threadID: thread, text: String(repeating: "🌱", count: 2501)))
    }

    func testNewThreadAckUsesServerThreadAndKeepsBodyOutOfSubject() throws {
        let draft = try PatientMessageDraft(newConversationFor: account, text: "private first message")
        XCTAssertEqual(draft.payload.patient_id, account.uuidString.lowercased())
        XCTAssertEqual(draft.payload.subject, "Message to care team")
        XCTAssertFalse(try ack(draft).confirms(draft))
        let result = try JSONDecoder().decode(PatientMessageAck.self, from: Data("""
        {"thread":{"id":"\(thread)","patient_id":"\(account)","subject":"Message to care team","status":"active",
        "response_expectation_copy":"Later"},"message":{"id":"\(UUID())","thread_id":"\(thread)","body":"Reply",
        "client_message_id":"\(draft.id)","sender_type":"patient","message_type":"text",
        "crisis_language_detected":true},"idempotent_replay":true}
        """.utf8))
        XCTAssertTrue(result.confirms(draft))
        XCTAssertTrue(result.needsSupport)
    }

    func testReadHighWaterAndExplicitAcknowledgement() throws {
        let first = UUID(), last = UUID()
        let history = try JSONDecoder().decode(PatientMessageHistory.self, from: Data("""
        {"thread":{"id":"\(thread)","patient_id":"\(account)","subject":"Hello","status":"active",
        "response_expectation_copy":"Later"},"has_next":false,"messages":[
        {"id":"\(first)","thread_id":"\(thread)","sender_type":"patient","message_type":"text","body":"a"},
        {"id":"\(last)","thread_id":"\(thread)","sender_type":"patient","message_type":"text","body":"b"},
        {"id":"\(UUID())","thread_id":"\(thread)","sender_type":"patient","message_type":"text",
        "body":"c","acknowledged_at":"2026-01-02T00:00:00Z"}],"read_receipts":[
        {"reader_type":"patient","last_read_message_id":"\(last)"},
        {"reader_type":"clinician","last_read_message_id":"\(first)"}]}
        """.utf8))
        XCTAssertEqual(history.messages.map(history.state(of:)), [.read, .sent, .acknowledged])
    }

    func testEncryptedOutboxReopensWithSameIDAndRequiresMatchingAck() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let key = LocalEncryptionKeyStore(service: UUID().uuidString, account: "message-test")
        defer {
            try? key.deleteKey()
            try? FileManager.default.removeItem(at: root)
        }
        func openDisk() -> DailyEntryDraftStore {
            DailyEntryDraftStore(secureStore: EncryptedLocalFileStore(keyStore: key), baseDirectory: root)
        }
        let disk = openDisk()
        let draft = try PatientMessageDraft(threadID: thread, text: "private test message")
        try await disk.enqueueMessage(draft, for: account)
        let url = try await disk.storageDirectory().appendingPathComponent("messages-\(account.uuidString).json")
        XCTAssertNil(try Data(contentsOf: url).range(of: Data(draft.payload.body.utf8)))
        let next = openDisk()
        try await next.enqueueMessage(draft, for: account)
        let other = try await next.queuedMessages(for: UUID())
        XCTAssertTrue(other.isEmpty)
        do {
            let wrong = try ack(PatientMessageDraft(threadID: thread, text: "Another message"))
            try await next.finishMessage(draft, ack: wrong, for: account)
            XCTFail("Mismatched receipt removed a queued message")
        } catch PatientMessageError.unconfirmed {}
        let queued = try await next.queuedMessages(for: account)
        XCTAssertEqual(queued.map(\.id), [draft.id])
        let confirmation = try ack(draft, crisis: true)
        XCTAssertTrue(confirmation.needsSupport)
        try await next.finishMessage(draft, ack: confirmation, for: account)
        let final = try await openDisk().queuedMessages(for: account)
        XCTAssertTrue(final.isEmpty)
    }
}
