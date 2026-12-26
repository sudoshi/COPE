import SwiftUI
import SQLite3
import struct DesignSystem.DictationControl

struct PatientJournalRow: Codable, Identifiable, Equatable {
    let id: UUID
    let entry_date: String
    let shared_with_clinician: Bool
    let word_count: Int
    var body: String?
    var updated_at: String?

    var day: String { String(entry_date.prefix(10)) }
    var path: String { "/api/v1/journal/" + id.uuidString.lowercased() }
}

struct PatientJournalDraft: Codable, Equatable {
    let text: String
    let original: PatientJournalRow?

    func matches(_ latest: PatientJournalRow?) -> Bool {
        original?.id == latest?.id && original?.body == latest?.body &&
        original?.updated_at == latest?.updated_at &&
        original?.shared_with_clinician == latest?.shared_with_clinician
    }
}

struct PatientJournalCache: Codable, Equatable {
    var entries: [String: PatientJournalRow] = [:]
    var drafts: [String: PatientJournalDraft] = [:]

    // SQLite has no file path. Build the index only while searching from
    // encrypted, previously opened entries. Never send queries to the server.
    func search(_ query: String) throws -> Set<String> {
        var db: OpaquePointer?
        guard sqlite3_open(":memory:", &db) == SQLITE_OK else {
            sqlite3_close(db)
            throw LiveRequestError.invalidResponse
        }
        defer { sqlite3_close(db) }
        func run(_ sql: String) throws {
            guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw LiveRequestError.invalidResponse }
        }
        try run("PRAGMA temp_store=MEMORY; CREATE VIRTUAL TABLE journal USING fts5(day, content)")
        func statement(_ sql: String) throws -> OpaquePointer {
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt else { throw LiveRequestError.invalidResponse }
            return stmt
        }
        let append = try statement("INSERT INTO journal(day,content) VALUES (?,?)")
        defer { sqlite3_finalize(append) }
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        for day in Set(entries.keys).union(drafts.keys) {
            let text = [entries[day]?.body, drafts[day]?.text].compactMap { $0 }.joined(separator: " ")
            guard sqlite3_bind_text(append, 1, day, -1, transient) == SQLITE_OK,
                  sqlite3_bind_text(append, 2, text, -1, transient) == SQLITE_OK,
                  sqlite3_step(append) == SQLITE_DONE else { throw LiveRequestError.invalidResponse }
            sqlite3_reset(append)
        }
        let find = try statement("SELECT day FROM journal WHERE journal MATCH ?")
        defer { sqlite3_finalize(find) }
        let phrase = "\"" + query.replacingOccurrences(of: "\"", with: "\"\"") + "\"*"
        guard sqlite3_bind_text(find, 1, phrase, -1, transient) == SQLITE_OK else { throw LiveRequestError.invalidResponse }
        var result = Set<String>()
        while true {
            switch sqlite3_step(find) {
            case SQLITE_ROW: result.insert(String(cString: sqlite3_column_text(find, 0)))
            case SQLITE_DONE: return result
            default: throw LiveRequestError.invalidResponse
            }
        }
    }
}

extension DailyEntryDraftStore {
    func journalURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("journal-" + account.uuidString)
    }

    func journalCache(_ account: UUID) throws -> PatientJournalCache {
        try secureStore.load(PatientJournalCache.self, from: journalURL(account), allowPlaintextMigration: false) ?? .init()
    }

    func saveJournalCache(_ cache: PatientJournalCache, for account: UUID) throws {
        try Task.checkCancellation()
        try secureStore.save(cache, to: journalURL(account))
    }
}

struct PatientJournalWrite: Encodable {
    let body: String
    let is_shared_with_care_team: Bool?
    let create_only: Bool?
    let expected_updated_at: String?
    init(text: String, creating: Bool, expected: String? = nil) {
        create_only = creating ? true : nil
        expected_updated_at = creating ? nil : expected
        body = text
        is_shared_with_care_team = creating ? false : nil
    }
}

@MainActor
private final class JournalModel: ObservableObject {
    struct Page: Decodable {
        let items: [PatientJournalRow]
        let has_next: Bool?
    }
    struct Receipt: Decodable { let id: UUID }
    struct Share: Encodable {
        let shared: Bool
        let expected_updated_at: String
    }

    let api: APIClient
    let account: UUID
    let timezone: String
    let disk = DailyEntryDraftStore.shared
    @Published var cache = PatientJournalCache()
    @Published var rows: [PatientJournalRow] = []
    @Published var day = ""
    @Published var notice = ""
    @Published var storageError = false
    @Published var busy = false
    @Published var online = false
    @Published var ready = false
    @Published var next: Int?
    @Published var matches: Set<String>?
    private var pending: Task<Void, Never>?

    init(api: APIClient, account: UUID, timezone: String) {
        self.api = api
        self.account = account
        self.timezone = timezone
    }

    var today: String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timezone) ?? .current
        let parts = calendar.dateComponents([.year,.month,.day], from: .now)
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }

    var entry: PatientJournalRow? { cache.entries[day] }
    var draft: PatientJournalDraft? { cache.drafts[day] }
    var text: String { draft?.text ?? entry?.body ?? "" }
    var conflict: Bool { online && draft?.matches(entry) == false }
    var days: [String] {
        let all = Set(rows.map(\.day)).union(cache.entries.keys).union(cache.drafts.keys).union([today])
        return (matches.map { all.intersection($0) } ?? all).sorted(by: >)
    }
    func edit(_ text: String) {
        guard !busy, ready else { return }
        let original = draft == nil ? entry : draft?.original
        cache.drafts[day] = text == (entry?.body ?? "") ? nil : PatientJournalDraft(text: text, original: original)
        notice = ""
        persist()
    }

    private func persist() {
        pending?.cancel()
        pending = Task { [cache] in
            do {
                try await disk.saveJournalCache(cache, for: account)
                if !Task.isCancelled { storageError = false }
            } catch { if !Task.isCancelled { storageError = true } }
        }
    }

    func start() async {
        guard !ready else { return }
        do {
            cache = try await disk.journalCache(account)
            ready = true
            await open(today)
        } catch { notice = "Unlock this iPhone and try again to open your drafts." }
    }

    private func list(_ page: Int) async throws {
        let result = try await api.liveRequest(path: "/api/v1/journal?page=\(page)&limit=30", as: Page.self)
        if page == 1 { rows = [] }
        rows += result.items.filter { item in !rows.contains { $0.id == item.id } }
        next = result.has_next == true && !result.items.isEmpty ? page + 1 : nil
    }

    func more() async {
        guard let next, !busy else { return }
        busy = true
        defer { busy = false }
        do { try await list(next) } catch { notice = "Couldn’t load older entries. Try again." }
    }

    private func detail(_ id: UUID) async throws -> PatientJournalRow {
        let row = try await api.liveRequest(path: "/api/v1/journal/" + id.uuidString.lowercased(), as: PatientJournalRow.self)
        guard row.id == id, row.day == day, row.body != nil else { throw LiveRequestError.invalidResponse }
        return row
    }

    private func refresh() async throws {
        if day == today || rows.isEmpty { try await list(1) }
        if let id = rows.first(where: { $0.day == day })?.id ?? entry?.id {
            cache.entries[day] = try await detail(id)
            if draft?.text == entry?.body { cache.drafts[day] = nil }
            persist()
        }
        online = true
    }

    func open(_ selected: String) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        day = selected
        online = false
        notice = ""
        do { try await refresh() }
        catch { notice = "Couldn’t refresh. Any saved copy may be out of date. You can still draft here." }
    }

    func resolve(keep: Bool) {
        cache.drafts[day] = keep ? PatientJournalDraft(text: text, original: entry) : nil
        persist()
    }

    func submit(sharing: Bool? = nil) async {
        guard !busy, ready else { return }
        busy = true
        defer { busy = false }
        notice = ""
        let before = entry
        do {
            try await refresh()
            guard !conflict, before == entry else {
                notice = "This entry changed. Review it before continuing."
                return
            }
            let ack: Receipt
            if let sharing, let entry, let version = entry.updated_at, draft == nil || !sharing {
                let request = Share(shared: sharing, expected_updated_at: version)
                ack = try await api.liveRequest(path: entry.path + "/share", method: "PATCH",
                    body: JSONEncoder().encode(request), as: Receipt.self)
            } else {
                guard sharing == nil, draft != nil, entry != nil || day == today else { return }
                guard entry == nil || entry?.updated_at != nil else { throw LiveRequestError.invalidResponse }
                let payload = PatientJournalWrite(text: text, creating: entry == nil, expected: entry?.updated_at)
                ack = try await api.liveRequest(path: entry?.path ?? "/api/v1/journal",
                    method: entry == nil ? "POST" : "PATCH", body: JSONEncoder().encode(payload), as: Receipt.self)
            }
            let confirmed = try await detail(ack.id)
            guard confirmed.id == (before?.id ?? ack.id),
                  confirmed.shared_with_clinician == (sharing ?? before?.shared_with_clinician ?? false),
                  confirmed.body == (sharing == nil ? text : before?.body) else { throw LiveRequestError.invalidResponse }
            cache.entries[day] = confirmed
            rows.removeAll { $0.id == confirmed.id }
            rows.append(confirmed)
            if sharing == false, let draft {
                cache.drafts[day] = PatientJournalDraft(text: draft.text, original: confirmed)
            } else {
                cache.drafts[day] = nil
            }
            persist()
            notice = sharing == nil ? "Entry saved." : "Sharing updated."
        } catch LiveRequestError.status(409) {
            do {
                try await refresh()
                notice = "This entry changed. Review the latest saved version before continuing."
            } catch {
                online = false
                notice = "This entry changed. Reconnect and refresh before continuing."
            }
        } catch {
            online = false
            notice = "Couldn’t confirm this change. Refresh to check the saved text and sharing status."
        }
    }
}

struct PatientJournalView: View {
    @StateObject private var model: JournalModel
    @State private var listening = false
    @State private var query = ""
    @State private var confirmShare = false
    @State private var confirmEdit = false
    @State private var discard = false
    @Environment(\.scenePhase) private var phase

    init(api: APIClient, account: UUID, timezone: String) {
        _model = StateObject(wrappedValue: JournalModel(api: api, account: account, timezone: timezone))
    }

    private var shared: Bool { model.entry?.shared_with_clinician == true }
    private var prompts: [String] {
        ["What felt a little easier?", "What took energy today?", "What would you like to remember?", "What helped you feel supported?"]
    }
    private var disabled: Bool { listening || model.busy }

    var body: some View {
        Form {
            if model.ready && (!model.busy || model.online) { editor }
            if model.busy { ProgressView("Checking journal") }
            if model.storageError { Text("Couldn’t save on this device. Keep the journal open and try again.") }
            if !model.notice.isEmpty { Text(model.notice) }
            if model.ready { history }
            if !model.ready || !model.online {
                Button("Retry") {
                    Task {
                        if model.ready { await model.open(model.day) }
                        else { await model.start() }
                    }
                }.disabled(disabled)
            }
        }
        .navigationTitle("Journal")
        .scrollDismissesKeyboard(.interactively)
        .privacySensitive()
        .task { await model.start() }
        .onChange(of: phase) { _, value in
            if value != .active { query = ""; model.matches = nil }
        }
        .onDisappear { query = ""; model.matches = nil }
        .alert("Share this entry with your care team?", isPresented: $confirmShare) {
            Button("Share entry") { Task { await model.submit(sharing: true) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Your team can read the saved text. Stopping sharing later can’t undo a previous read.") }
        .alert("Save changes to a shared entry?", isPresented: $confirmEdit) {
            Button("Save shared changes") { Task { await model.submit() } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Your care team will be able to read these changes.") }
        .alert("Discard local draft?", isPresented: $discard) {
            Button("Discard draft", role: .destructive) { model.resolve(keep: false) }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder private var editor: some View {
        Section(model.day == model.today ? "Today" : model.day) {
            let state = !model.online ? "Sharing unverified" : shared ? "Shared" : "Private"
            Text(state)
                .font(.headline).padding(.vertical, 5).padding(.horizontal, 12)
                .background((shared ? Color.orange : Color.teal).opacity(0.16), in: Capsule())
                .accessibilityIdentifier("journal.visibility")
            if model.online {
                Text(shared ? "Your care team can read the saved entry." : "This entry isn’t shared with your care team.")
                    .font(.footnote)
            }
            if model.text.isEmpty {
                Text(prompts[(Int(model.day.suffix(2)) ?? 0) % prompts.count]).foregroundStyle(.secondary)
            }
            TextEditor(text: Binding(get: { model.text }, set: { model.edit($0) }))
                .frame(minHeight: 120).autocorrectionDisabled().textInputAutocapitalization(.sentences)
                .accessibilityLabel("Journal entry").accessibilityIdentifier("journal.body")
                .disabled(disabled)
            DictationControl(text: Binding(get: { model.text }, set: { model.edit($0) }), isActive: $listening, field: "journal")
                .disabled(model.busy)
            if model.draft != nil {
                Text("Local draft · Only on this iPhone").font(.footnote)
                if model.text.utf16.count > 10_000 { Text("Shorten this entry to 10,000 characters.") }
                Button("Discard local draft", role: .destructive) { discard = true }.disabled(disabled)
            }
            if model.conflict {
                Text("The saved entry changed. Review the saved version below.")
                Text(verbatim: model.entry?.body ?? "")
                Button("Keep my draft for review") { model.resolve(keep: true) }.disabled(disabled)
            } else if model.entry == nil && model.day != model.today {
                Text("This older draft is available only on this iPhone.")
            } else {
                Button(shared ? "Save shared changes" : "Save private entry") {
                    if shared { confirmEdit = true } else { Task { await model.submit() } }
                }
                .accessibilityIdentifier("journal.save")
                .disabled(disabled || !model.online || model.draft == nil || model.text.utf16.count > 10_000 ||
                          model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if model.entry != nil && model.online {
                Button(shared ? "Stop sharing" : "Share with care team") {
                    if shared { Task { await model.submit(sharing: false) } }
                    else { confirmShare = true }
                }
                .accessibilityIdentifier("journal.share")
                .disabled(disabled || (!shared && model.draft != nil) || model.entry?.updated_at == nil)
            }
        }
    }

    private var history: some View {
        Section("Entries") {
            TextField("Search opened entries and drafts", text: $query)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .accessibilityIdentifier("journal.search")
                .onChange(of: query) { _, input in
                    let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
                    do { model.matches = value.isEmpty ? nil : try model.cache.search(String(value.prefix(100))) }
                    catch { model.notice = "Local search unavailable."; model.matches = [] }
                }
            if model.days.isEmpty { Text("No local matches.") }
            ForEach(model.days, id: \.self) { day in
                Button {
                    query = ""
                    Task { await model.open(day) }
                } label: {
                    HStack {
                        Text(day == model.today ? "Today" : day)
                        Spacer()
                        if model.cache.drafts[day] != nil { Text("Draft") }
                        if let row = model.rows.first(where: { $0.day == day }) {
                            Text(row.shared_with_clinician ? "Shared" : "Private")
                        }
                    }.font(.subheadline)
                }.disabled(disabled)
            }
            if model.next != nil { Button("Load older entries") { Task { await model.more() } }.disabled(disabled) }
        }
    }
}
