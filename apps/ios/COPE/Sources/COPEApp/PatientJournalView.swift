import SwiftUI
import SQLite3
import DesignSystem
import FeatureToday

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
    private typealias Palette = DesignSystem.CopeColor
    private enum Field { case entry, search }

    @StateObject private var model: JournalModel
    @State private var listening = false
    @State private var query = ""
    @State private var confirmShare = false
    @State private var confirmEdit = false
    @State private var discard = false
    @FocusState private var field: Field?
    @ScaledMetric(relativeTo: .body) private var writingHeight: CGFloat = 144
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.dynamicTypeSize) private var typeSize

    init(api: APIClient, account: UUID, timezone: String) {
        _model = StateObject(wrappedValue: JournalModel(api: api, account: account, timezone: timezone))
    }

    private var shared: Bool { model.entry?.shared_with_clinician == true }
    private var disabled: Bool { listening || model.busy }
    private var text: Binding<String> { Binding(get: { model.text }, set: { model.edit($0) }) }
    private var tooLong: Bool { model.text.utf16.count > 10_000 }
    private var olderDraft: Bool { model.entry == nil && model.day != model.today }
    private var prompt: String {
        let prompts = [
            "What felt good, or took a little extra effort?",
            "What would you like to remember about this day?",
            "What helped, even a little?",
            "What felt easy or hard today?"
        ]
        return prompts[(Int(model.day.suffix(2)) ?? 0) % prompts.count]
    }

    var body: some View {
        ScrollViewReader { reader in
            PatientLogPage(kind: .journal) {
                if model.busy || (!model.ready && model.notice.isEmpty) {
                    ProgressView("Checking journal")
                }
                if model.storageError {
                    Label("Couldn’t save on this device. Keep the journal open and try again.", systemImage: "exclamationmark.circle")
                        .font(CopeFont.bodyStrong)
                }
                if !model.busy && ((!model.ready && !model.notice.isEmpty) || (model.ready && !model.online)) {
                    Text(model.notice.isEmpty ? "Reconnect to check sharing and save to COPE." : model.notice)
                        .font(CopeFont.callout)
                    Button("Retry") {
                        field = nil
                        Task {
                            if model.ready { await model.open(model.day) }
                            else { await model.start() }
                        }
                    }
                    .buttonStyle(.copeSecondary)
                    .disabled(disabled)
                }
                if model.ready && (!model.busy || model.online) {
                    editor
                }
                if model.online && !model.notice.isEmpty {
                    Text(model.notice).font(CopeFont.callout)
                }
                if model.ready { history(reader) }
            }
        }
        .safeAreaInset(edge: .bottom) {
            if field == .entry {
                HStack(spacing: 12) {
                    Button { field = nil } label: {
                        Image(systemName: "keyboard.chevron.compact.down")
                            .font(.title3)
                            .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                    }
                    .accessibilityLabel("Hide keyboard")
                    if !model.conflict && !olderDraft && model.online {
                        saveButton
                    } else {
                        Text("Drafts stay on this iPhone.").font(CopeFont.callout)
                    }
                }
                .frame(maxWidth: 620)
                .padding(.horizontal, CopeSpacing.screenH)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .background(Palette.canvas)
            }
        }
        .task { await model.start() }
        .onChange(of: listening) { _, active in if active { field = nil } }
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

    private var editor: some View {
        CopeCard {
            VStack(alignment: .leading, spacing: 12) {
                ViewThatFits(in: .horizontal) {
                    HStack { dayHeading; Spacer(); visibility }
                    VStack(alignment: .leading, spacing: 8) { dayHeading; visibility }
                }
                if model.online {
                    Text(shared
                         ? "Your care team can read the saved entry. Edits stay here until you save."
                         : "Saving adds this to your COPE account. Your care team can only read it if you share.")
                        .font(CopeFont.callout).foregroundStyle(Palette.ink2)
                }
                if typeSize.isAccessibilitySize && model.text.isEmpty {
                    Text(prompt).foregroundStyle(Palette.ink2).accessibilityHidden(true)
                }
                writingArea
                DictationControl(text: text, isActive: $listening, field: "journal")
                    .disabled(model.busy)
                if model.draft != nil {
                    if !model.storageError {
                        Label("Draft on this iPhone only", systemImage: "iphone")
                            .font(CopeFont.callout).foregroundStyle(Palette.ink2)
                    }
                    if tooLong { Text("Shorten this entry to 10,000 characters.").font(CopeFont.bodyStrong) }
                }
                if model.conflict {
                    Divider()
                    Text("The saved entry changed. Review the saved version below.")
                        .font(CopeFont.bodyStrong)
                    Text(verbatim: model.entry?.body ?? "")
                    Button("Keep my draft for review") { field = nil; model.resolve(keep: true) }
                        .buttonStyle(.copeSecondary).disabled(disabled)
                } else if olderDraft {
                    Text("This older draft is available only on this iPhone.").font(CopeFont.callout)
                } else if field != .entry {
                    saveButton
                }
                if model.entry != nil && model.online {
                    Button(shared ? "Stop sharing" : "Share with care team") {
                        field = nil
                        if shared { Task { await model.submit(sharing: false) } }
                        else { confirmShare = true }
                    }
                    .buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("journal.share")
                    .disabled(disabled || (!shared && model.draft != nil) || model.entry?.updated_at == nil)
                }
                if model.draft != nil {
                    Button("Discard local draft", role: .destructive) { field = nil; discard = true }
                        .font(CopeFont.callout)
                        .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget)
                        .disabled(disabled)
                }
            }
        }
    }

    private var dayHeading: some View {
        Text(model.day == model.today ? "Today" : model.day)
            .font(CopeFont.sectionTitle).accessibilityAddTraits(.isHeader)
    }

    private var visibility: some View {
        let state = !model.online ? "Sharing unverified" : shared ? "Shared" : "Private"
        return HStack(spacing: 6) {
            Image(systemName: !model.online ? "icloud.slash" : shared ? "person.2.fill" : "lock.fill")
                .accessibilityHidden(true)
            Text(state).accessibilityIdentifier("journal.visibility")
        }
        .font(CopeFont.label)
        .foregroundStyle(shared || !model.online ? Palette.ink : Palette.brandInk)
        .padding(.horizontal, 12).padding(.vertical, 7)
        .background(shared || !model.online ? Palette.claySoft : Palette.brandSoft, in: Capsule())
    }

    private var writingArea: some View {
        TextEditor(text: text)
            .font(CopeFont.body)
            .scrollContentBackground(.hidden)
            .frame(height: min(writingHeight, 280))
            .overlay(alignment: .topLeading) {
                if !typeSize.isAccessibilitySize && model.text.isEmpty {
                    Text(prompt)
                        .font(CopeFont.body).foregroundStyle(Palette.ink2)
                        .padding(.horizontal, 5).padding(.vertical, 8)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .padding(8)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: CopeRadius.button))
            .overlay {
                RoundedRectangle(cornerRadius: CopeRadius.button)
                    .strokeBorder(field == .entry ? Palette.brandInk : contrast == .increased ? Palette.ink2 : Palette.line,
                                  lineWidth: field == .entry ? 2 : 1)
            }
            .autocorrectionDisabled().textInputAutocapitalization(.sentences)
            .focused($field, equals: .entry)
            .accessibilityLabel("Journal entry")
            .accessibilityHint(model.text.isEmpty ? prompt : "")
            .accessibilityIdentifier("journal.body")
            .disabled(disabled)
    }

    private var saveButton: some View {
        Button(shared ? "Save shared changes" : "Save private entry") {
            field = nil
            if shared { confirmEdit = true } else { Task { await model.submit() } }
        }
        .buttonStyle(.copePrimary)
        .accessibilityIdentifier("journal.save")
        .disabled(disabled || !model.online || model.draft == nil || tooLong ||
                  model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private func history(_ reader: ScrollViewProxy) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Entries").font(CopeFont.sectionTitle).accessibilityAddTraits(.isHeader)
            CopeCard(padding: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").accessibilityHidden(true)
                        TextField("Search entries and drafts", text: $query)
                            .font(CopeFont.callout)
                            .focused($field, equals: .search)
                            .submitLabel(.search).onSubmit { field = nil }
                            .autocorrectionDisabled().textInputAutocapitalization(.never)
                            .accessibilityLabel("Search opened entries and drafts on this iPhone")
                            .accessibilityIdentifier("journal.search")
                            .onChange(of: query) { _, input in
                                let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
                                do { model.matches = value.isEmpty ? nil : try model.cache.search(String(value.prefix(100))) }
                                catch { model.notice = "Local search unavailable."; model.matches = [] }
                            }
                        if !query.isEmpty {
                            Button { query = "" } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                            }.accessibilityLabel("Clear search")
                        }
                    }
                    .frame(minHeight: CopeLayout.minTarget)
                    .padding(.horizontal, 10)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: CopeRadius.button))
                    .dictationInput(text: $query, isActive: $listening, field: "journal search")
                    .disabled(model.busy)
                    if field == .search || !query.isEmpty {
                        Text("Search covers drafts and entries you’ve opened on this iPhone.")
                            .font(CopeFont.callout).foregroundStyle(Palette.ink2)
                    }
                    if model.days.isEmpty { Text("No local matches.").font(CopeFont.callout) }
                    ForEach(model.days, id: \.self) { day in
                        Button {
                            field = nil
                            query = ""
                            reader.scrollTo(PatientLogKind.journal, anchor: .top)
                            Task { await model.open(day) }
                        } label: {
                            let layout = typeSize.isAccessibilitySize
                                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                                : AnyLayout(HStackLayout(spacing: 10))
                            layout {
                                Text(day == model.today ? "Today" : day).font(CopeFont.bodyStrong)
                                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                                if model.cache.drafts[day] != nil { Text("Draft") }
                                if let row = model.rows.first(where: { $0.day == day }) {
                                    Text(!model.online ? "Unverified" : row.shared_with_clinician ? "Shared" : "Private")
                                }
                                if !typeSize.isAccessibilitySize {
                                    Image(systemName: "chevron.forward").accessibilityHidden(true)
                                }
                            }
                            .font(CopeFont.callout).foregroundStyle(Palette.brandInk)
                            .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).disabled(disabled)
                    }
                    if model.next != nil {
                        Button("Load older entries") { Task { await model.more() } }
                            .buttonStyle(.copeSecondary).disabled(disabled)
                    }
                }
            }
        }
    }
}

/// The two daily logs live inside VisitTools' sheet, which supplies Done.
enum PatientLogKind { case journal, medications }

struct PatientLogPage<Content: View>: View {
    private typealias Palette = DesignSystem.CopeColor
    let kind: PatientLogKind
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showSupport = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(kind == .journal ? "In your own words" : "Today’s log")
                            .copeSectionLabel(Palette.brandInk)
                        Text(kind == .journal ? "Journal" : "Medications")
                            .font(CopeFont.display)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                    }
                    .layoutPriority(1)
                    Spacer(minLength: 0)
                    if !typeSize.isAccessibilitySize { illustration }
                }
                .id(kind)
                content
            }
            .font(CopeFont.body)
            .foregroundStyle(Palette.ink)
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .background(Palette.canvas.ignoresSafeArea())
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Palette.canvas, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showSupport = true } label: {
                    Label("Crisis support", systemImage: "lifepreserver")
                        .labelStyle(.titleAndIcon)
                        .font(CopeFont.figtree(15, .semibold, relativeTo: .callout))
                        .foregroundStyle(Palette.brandInk)
                }
            }
        }
        .tint(Palette.brandInk)
        .privacySensitive()
        .fullScreenCover(isPresented: $showSupport) { SafetyPlanView() }
    }

    // A sunrise over an open book or a pair of young leaves.
    private var illustration: some View {
        Canvas { context, size in
            context.scaleBy(x: size.width / 76, y: size.height / 50)
            let sun = CGRect(x: 32, y: 1, width: 34, height: 34)
            context.fill(Path(ellipseIn: sun), with: .color(Palette.claySoft))
            context.fill(Path(ellipseIn: sun.insetBy(dx: 8, dy: 8)), with: .color(Palette.clay))
            for side: CGFloat in [-1, 1] {
                func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: 35 + side * x, y: y) }
                var shape = Path()
                shape.move(to: point(0, 44))
                if kind == .journal {
                    shape.addLine(to: point(0, 26))
                    shape.addQuadCurve(to: point(27, 20), control: point(12, 16))
                    shape.addLine(to: point(27, 38))
                    shape.addQuadCurve(to: point(0, 44), control: point(12, 35))
                    context.fill(shape, with: .color(Palette.canvas))
                    context.stroke(shape, with: .color(Palette.brand), lineWidth: 2)
                    shape = Path()
                    shape.move(to: point(4, 47))
                    shape.addQuadCurve(to: point(32, 43), control: point(16, 40))
                    shape.addLine(to: point(32, 25))
                } else {
                    let top: CGFloat = side < 0 ? 15 : 28
                    shape.addQuadCurve(to: point(32, top), control: point(2, top - 6))
                    shape.addQuadCurve(to: point(0, 44), control: point(26, 48))
                    context.fill(shape, with: .color(Palette.brand))
                    shape = Path()
                    shape.move(to: point(5, 42))
                    shape.addQuadCurve(to: point(24, top + 5), control: point(13, top + 7))
                }
                context.stroke(shape, with: .color(kind == .journal ? Palette.brand : Palette.canvas),
                               style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round))
            }
        }
        .frame(maxWidth: 76, maxHeight: 50)
        .aspectRatio(76 / 50, contentMode: .fit)
        .accessibilityHidden(true)
    }
}
