import Foundation
import Combine

struct PatientMessageThread: Codable, Identifiable, Sendable {
    let id: UUID
    let patient_id: UUID
    let subject: String
    let status: String
    let response_expectation_copy: String
    let unread_count: Int?
}

struct PatientMessageReply: Codable, Equatable, Identifiable, Sendable {
    let id: String
    let label: String
}

struct PatientMessage: Codable, Identifiable, Sendable {
    struct Structure: Codable, Sendable {
        let quick_replies: [PatientMessageReply]?
        let prompt_message_id: UUID?
    }
    let id: UUID
    let thread_id: UUID
    let sender_type: String
    let message_type: String
    let body: String
    let structured_data: Structure?
    let client_message_id: UUID?
    let crisis_language_detected: Bool?
    let acknowledged_at: String?
    let created_at: String?

    var options: [PatientMessageReply] {
        guard sender_type == "clinician", message_type == "checkin_prompt" else { return [] }
        return structured_data?.quick_replies ?? []
    }
}

enum PatientMessageState: String {
    case queued = "Queued"
    case sent = "Sent"
    case read = "Read"
    case acknowledged = "Acknowledged"
}

struct PatientMessageHistory: Codable, Sendable {
    struct Receipt: Codable, Sendable {
        let reader_type: String
        let last_read_message_id: UUID?
    }
    let thread: PatientMessageThread
    var messages: [PatientMessage]
    let read_receipts: [Receipt]
    let has_next: Bool

    func state(of message: PatientMessage) -> PatientMessageState {
        if let stamp = message.acknowledged_at, !stamp.isEmpty { return .acknowledged }
        // The API's receipt is an inclusive position, not a wall clock.
        // Never infer a clinician read from the patient's own receipt or a reply.
        let markers = Set(read_receipts.filter { $0.reader_type == "clinician" }.compactMap(\.last_read_message_id))
        if let index = messages.firstIndex(where: { $0.id == message.id }),
           messages[index...].contains(where: { markers.contains($0.id) }) { return .read }
        return .sent
    }

    func answered(_ prompt: UUID) -> Bool {
        messages.contains { $0.sender_type == "patient" && $0.message_type == "checkin_response"
            && $0.structured_data?.prompt_message_id == prompt }
    }
}

struct PatientMessageDraft: Codable, Identifiable, Sendable {
    struct Response: Codable, Sendable {
        let prompt_message_id: UUID
        let quick_reply_id: String
    }
    struct Payload: Codable, Sendable {
        let client_message_id: UUID
        let body: String
        let structured_data: Response?
        let message_type: String
        let subject: String?
        let patient_id: String?
    }
    let threadID: UUID
    let payload: Payload
    var id: UUID { payload.client_message_id }

    init(threadID: UUID, text: String, selection: (UUID, PatientMessageReply)? = nil) throws {
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = content.isEmpty ? selection?.1.label ?? "" : content
        guard !body.isEmpty, body.utf16.count <= 5000 else { throw PatientMessageError.invalid }
        self.threadID = threadID
        payload = Payload(client_message_id: UUID(), body: body,
            structured_data: selection.map { Response(prompt_message_id: $0.0, quick_reply_id: $0.1.id) },
            message_type: selection == nil ? "text" : "checkin_response", subject: nil, patient_id: nil)
    }

    init(newConversationFor account: UUID, text: String) throws {
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty, content.utf16.count <= 5000 else { throw PatientMessageError.invalid }
        // Provisional grouping key, never sent. Keep free text out of unencrypted thread metadata.
        threadID = UUID()
        payload = Payload(client_message_id: UUID(), body: content, structured_data: nil, message_type: "text",
                          subject: "Message to care team", patient_id: account.uuidString.lowercased())
    }
}

enum PatientMessageError: Error { case invalid, unconfirmed }

struct PatientMessageAck: Decodable, Sendable {
    let message: PatientMessage
    let thread: PatientMessageThread?
    private enum Keys: String, CodingKey { case message, crisis_resources, thread }
    let needsSupport: Bool

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: Keys.self)
        thread = try box.decodeIfPresent(PatientMessageThread.self, forKey: .thread)
        message = try box.decode(PatientMessage.self, forKey: .message)
        needsSupport = message.crisis_language_detected == true ||
            (box.contains(.crisis_resources) && (try? box.decodeNil(forKey: .crisis_resources)) == false)
    }

    func confirms(_ draft: PatientMessageDraft) -> Bool {
        message.client_message_id == draft.id &&
            message.thread_id == (draft.payload.subject == nil ? draft.threadID : thread?.id) &&
            message.sender_type == "patient" && message.message_type == draft.payload.message_type
    }
}

private struct PatientMessageCache: Codable {
    var threads: [PatientMessageThread] = []
    var histories: [UUID: PatientMessageHistory] = [:]
    var queue: [PatientMessageDraft] = []
}

// All mutations run on the same actor as local-data wiping. The cache and
// outbox share one encrypted, atomic file per patient. Never import plaintext.
extension DailyEntryDraftStore {
    private func messageFile(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("messages-\(account.uuidString).json")
    }

    fileprivate func messageCache(_ account: UUID) throws -> PatientMessageCache {
        try secureStore.load(PatientMessageCache.self, from: messageFile(account), allowPlaintextMigration: false)
            ?? PatientMessageCache()
    }

    fileprivate func cacheThreads(_ threads: [PatientMessageThread], for account: UUID) throws {
        guard threads.allSatisfy({ $0.patient_id == account }) else { throw PatientMessageError.invalid }
        var state = try messageCache(account)
        state.threads = threads
        state.histories = state.histories.filter { id, _ in threads.contains { $0.id == id } }
        try secureStore.save(state, to: messageFile(account))
    }

    fileprivate func cacheHistory(_ history: PatientMessageHistory, for account: UUID) throws {
        guard history.thread.patient_id == account,
              history.messages.allSatisfy({ $0.thread_id == history.thread.id }) else { throw PatientMessageError.invalid }
        var state = try messageCache(account)
        state.histories[history.thread.id] = history
        try secureStore.save(state, to: messageFile(account))
    }

    func queuedMessages(for account: UUID) throws -> [PatientMessageDraft] {
        try messageCache(account).queue
    }

    func enqueueMessage(_ draft: PatientMessageDraft, for account: UUID) throws {
        var state = try messageCache(account)
        guard !state.queue.contains(where: { $0.id == draft.id }) else { return }
        state.queue.append(draft)
        try secureStore.save(state, to: messageFile(account))
    }

    func finishMessage(_ draft: PatientMessageDraft, ack: PatientMessageAck?, for account: UUID) throws {
        var state = try messageCache(account)
        guard state.queue.contains(where: { $0.id == draft.id }) else { return }
        if let ack {
            guard ack.confirms(draft) else { throw PatientMessageError.unconfirmed }
            if draft.payload.subject != nil {
                guard let thread = ack.thread, thread.patient_id == account else { throw PatientMessageError.unconfirmed }
                if !state.threads.contains(where: { $0.id == thread.id }) { state.threads.insert(thread, at: 0) }
                if state.histories[thread.id] == nil {
                    state.histories[thread.id] = PatientMessageHistory(thread: thread, messages: [ack.message],
                                                                      read_receipts: [], has_next: false)
                }
            } else if var history = state.histories[draft.threadID],
               !history.messages.contains(where: { $0.id == ack.message.id }) {
                history.messages.append(ack.message)
                state.histories[draft.threadID] = history
            }
        }
        state.queue.removeAll { $0.id == draft.id }
        try secureStore.save(state, to: messageFile(account))
    }
}

@MainActor
final class PatientMessageStore: ObservableObject {
    private struct Page: Decodable, Sendable {
        let items: [PatientMessageThread]
        let has_next: Bool
    }

    @Published private(set) var threads: [PatientMessageThread] = []
    @Published private(set) var queue: [PatientMessageDraft] = []
    @Published private(set) var histories: [UUID: PatientMessageHistory] = [:]
    @Published private(set) var loading = false
    @Published private(set) var loaded = false
    @Published private(set) var stale = false
    @Published private(set) var warning: String?
    @Published var crisis = false
    private let api: APIClient
    private let account: UUID
    private let disk = DailyEntryDraftStore.shared
    private let base = "/api/v1/messages"

    init(api: APIClient, account: UUID) {
        self.api = api
        self.account = account
    }

    private func restore() async throws {
        let state = try await disk.messageCache(account)
        threads = state.threads
        queue = state.queue
        histories = state.histories
    }

    func refresh(thread: UUID? = nil) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        warning = nil
        do {
            try await restore()
            try await replay()
            if let thread {
                try await detail(thread)
            } else {
                var items: [PatientMessageThread] = []
                var page = 1
                while true {
                    try Task.checkCancellation()
                    let data = try await api.liveRequest(path: "\(base)?limit=100&page=\(page)", method: "GET", body: nil, as: Page.self)
                    guard !data.has_next || !data.items.isEmpty else { throw PatientMessageError.invalid }
                    items += data.items.filter { row in !items.contains { $0.id == row.id } }
                    if !data.has_next { break }
                    page += 1
                }
                try Task.checkCancellation()
                try await disk.cacheThreads(items, for: account)
                threads = items
                loaded = true
            }
            stale = false
        } catch {
            stale = true
        }
    }

    private func detail(_ id: UUID) async throws {
        var page = 1
        var messages = [PatientMessage]()
        let url = "\(base)/\(id.uuidString.lowercased())"
        while true {
            try Task.checkCancellation()
            var data = try await api.liveRequest(path: "\(url)?limit=100&page=\(page)", method: "GET", body: nil, as: PatientMessageHistory.self)
            guard data.thread.id == id, data.thread.patient_id == account,
                  !data.has_next || !data.messages.isEmpty else { throw PatientMessageError.invalid }
            messages += data.messages
            if data.has_next { page += 1; continue }
            data.messages = messages
            try Task.checkCancellation()
            try await disk.cacheHistory(data, for: account)
            histories[id] = data
            return
        }
    }

    func markRead(_ id: UUID) async {
        guard let last = histories[id]?.messages.last?.id else { return }
        do {
            _ = try await api.liveRequest(path: "\(base)/\(id.uuidString.lowercased())/read", method: "POST",
                body: JSONEncoder().encode(["last_read_message_id": last]), as: PatientMessageHistory.Receipt.self)
        } catch { warning = "Couldn’t update your read receipt." }
    }

    // Return true once safely queued, even if the network response is lost.
    func send(_ draft: PatientMessageDraft) async -> Bool {
        guard !loading else { return false }
        loading = true
        defer { loading = false }
        warning = nil
        do {
            try await disk.enqueueMessage(draft, for: account)
        } catch {
            warning = "Couldn’t save this message on this iPhone. Keep your text here and try again."
            return false
        }
        queue.append(draft)
        do { try await replay() }
        catch { warning = "Delivery unconfirmed. Check your connection and retry." }
        return true
    }

    func discard(_ item: PatientMessageDraft) async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        do {
            try await disk.finishMessage(item, ack: nil, for: account)
            queue.removeAll { $0.id == item.id }
        } catch { warning = "Couldn’t remove the queued message." }
    }

    private func replay() async throws {
        // Preserve order within each thread without blocking unrelated threads.
        var blocked = Set<UUID>()
        for item in queue {
            try Task.checkCancellation()
            if blocked.contains(item.threadID) { continue }
            do {
                let path = item.payload.subject == nil ? "\(base)/\(item.threadID.uuidString.lowercased())/messages" : base
                let ack = try await api.liveRequest(path: path,
                    method: "POST", body: JSONEncoder().encode(item.payload), as: PatientMessageAck.self)
                if ack.needsSupport { crisis = true }
                try await disk.finishMessage(item, ack: ack, for: account)
                try await restore()
            } catch {
                blocked.insert(item.threadID)
                warning = "Delivery unconfirmed. Queued messages retry when you refresh or reopen Care."
            }
        }
    }
}
