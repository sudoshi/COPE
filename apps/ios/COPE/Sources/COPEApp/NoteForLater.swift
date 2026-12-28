import SwiftUI
import DesignSystem
import FeatureToday

/// One private, device-local letter. It is never a journal entry, a queued
/// submission, a notification payload or a source for clinical insights.
extension DailyEntryDraftStore {
    private func letterURL(_ account: UUID) throws -> URL {
        var directory = try storageDirectory().appendingPathComponent("Letters", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
        return directory.appendingPathComponent(account.uuidString)
    }

    func letter(for account: UUID) throws -> String? {
        try secureStore.load(String.self, from: letterURL(account), allowPlaintextMigration: false)
    }

    /// The invitation needs only the presence of a sealed file. Decryption
    /// waits until the reader opens it.
    func hasLetter(for account: UUID) throws -> Bool {
        FileManager.default.fileExists(atPath: try letterURL(account).path)
    }

    func saveLetter(_ note: String?, for account: UUID) throws {
        let url = try letterURL(account)
        guard let note else { try secureStore.deleteFile(at: url); return }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 1000 else { throw LetterError.invalid }
        try secureStore.save(trimmed, to: url)
    }

    enum LetterError: Error { case invalid }
}

struct NoteForLater: View {
    let account: UUID
    var readingOnly = false
    @State private var present = false
    @State private var saved = false

    var body: some View {
        VStack(spacing: 0) {
            if saved || !readingOnly {
                invitation
                    .padding(.bottom, readingOnly ? 12 : 0)
            }
        }
        .task(id: account) {
            saved = (try? await DailyEntryDraftStore.shared.hasLetter(for: account)) == true
        }
        .fullScreenCover(isPresented: $present) {
            LetterView(account: account, saved: $saved, readingOnly: readingOnly).id(account)
        }
    }

    private var invitation: some View {
        Button { present = true } label: {
            HStack(spacing: 14) {
                Image(systemName: saved ? "envelope.fill" : "envelope.open")
                    .font(.system(size: 24, weight: .medium))
                    .foregroundStyle(CopeColor.primaryDark)
                    .frame(width: 48, height: 48).background(DesignSystem.CopeColor.brandSoft, in: Circle())
                VStack(alignment: .leading, spacing: 5) {
                    Text(saved ? "A note from you" : "A note for later")
                        .font(CopeFont.sectionTitle).foregroundStyle(CopeColor.text)
                    Text(saved ? "Open your private note" : "Leave yourself a few words for a hard day.")
                        .font(CopeFont.callout).foregroundStyle(CopeColor.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward").font(.footnote.bold()).foregroundStyle(CopeColor.primaryDark)
            }
            .multilineTextAlignment(.leading)
            .padding(16)
            .background(CopeColor.surface, in: RoundedRectangle(cornerRadius: CopeRadius.card))
            .overlay(RoundedRectangle(cornerRadius: CopeRadius.card).strokeBorder(CopeColor.border))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(readingOnly ? "checkin.letter" : "today.letter")
    }
}

private struct LetterView: View {
    let account: UUID
    @Binding var saved: Bool
    let readingOnly: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var original: String?
    @State private var draft = ""
    @State private var editing = false
    @State private var busy = true
    @State private var opened = false
    @State private var unavailable = false
    @State private var saveFailed = false
    @State private var confirmDelete = false
    @State private var confirmClose = false
    @State private var isDictating = false
    @State private var support = false
    @FocusState private var writing: Bool
    private var changed: Bool { draft != (original ?? "") }
    private var trimmed: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button {
                    if changed { confirmClose = true } else { dismiss() }
                } label: {
                    Image(systemName: "xmark").font(.headline)
                        .frame(width: 44, height: 44).background(CopeColor.surface, in: Circle())
                }
                .disabled(busy || isDictating)
                .accessibilityLabel("Close note")
                .accessibilityIdentifier("letter.close")
                Spacer()
                CrisisButton { support = true }.accessibilityIdentifier("letter.support")
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if busy { ProgressView("Opening your note") }
                    else if unavailable {
                        Text("We couldn’t open your note. Unlock this iPhone and try again.")
                        Button("Retry") { Task { await load() } }.buttonStyle(.copeSecondary)
                    } else {
                        Text(editing ? "A note for later" : "A note from you")
                            .font(CopeFont.display).accessibilityAddTraits(.isHeader)
                        if editing { editor } else if let original { reader(original) }
                        Label("Encrypted on this iPhone. Your care team can’t see this. Signing out removes the note.", systemImage: "lock")
                            .font(CopeFont.callout).foregroundStyle(CopeColor.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: 540, alignment: .leading)
                .padding(22)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .font(CopeFont.body)
        .foregroundStyle(CopeColor.text)
        .background(CopeColor.background.ignoresSafeArea())
        .privacySensitive()
        .interactiveDismissDisabled(changed || busy || isDictating)
        .task {
            // Full-screen support can make this view appear again mid-sentence.
            guard !opened else { return }
            opened = true
            await load()
        }
        .alert("Discard changes?", isPresented: $confirmClose) {
            Button("Keep writing", role: .cancel) {}
            Button("Discard changes", role: .destructive) { dismiss() }
        }
        .alert("Delete this note?", isPresented: $confirmDelete) {
            Button("Cancel", role: .cancel) {}
            Button("Delete note", role: .destructive) { Task { await save(nil) } }
        } message: { Text("The note will be removed from this iPhone.") }
        .alert("Couldn’t update your note", isPresented: $saveFailed) {
            Button("OK") {}
        } message: { Text("Your words are still here. Unlock this iPhone and try again.") }
        .fullScreenCover(isPresented: $support) { SafetyPlanView() }
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("What helps when things get difficult? Try a kind sentence, a song you like or a small thing you can do.")
                .fixedSize(horizontal: false, vertical: true)
            Text("Use fictional information only in this beta.").font(CopeFont.callout)
            TextEditor(text: $draft)
                .focused($writing)
                .accessibilityLabel("Your private note")
                .accessibilityIdentifier("letter.text")
                .autocorrectionDisabled()
                .scrollContentBackground(.hidden)
                .frame(minHeight: 150)
                .padding(12)
                .background(CopeColor.surface, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(CopeColor.border))
                .disabled(isDictating)
            DictationControl(text: $draft, isActive: $isDictating, field: "private note")
                .onChange(of: isDictating) { _, active in if active { writing = false } }
            HStack {
                Text("\(draft.count) / 1,000").font(CopeFont.caption)
                    .foregroundStyle(draft.count > 1000 ? CopeColor.danger : CopeColor.textMuted)
                Spacer()
                if writing {
                    Button("Hide keyboard") { writing = false }.frame(minHeight: 44)
                }
            }
            Button("Save on this iPhone") { Task { await save(trimmed) } }
                .buttonStyle(.copePrimary)
                .accessibilityIdentifier("letter.save")
                .disabled(isDictating || trimmed.isEmpty || draft.count > 1000 || !changed || busy)
            if let original {
                Button("Cancel edit") { draft = original; editing = false }
                    .disabled(isDictating)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
        }
    }

    private func reader(_ note: String) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 0) {
                LandscapeArt().frame(height: 164)
                Text(verbatim: note)
                    .font(CopeFont.fraunces(22, .regular, relativeTo: .title3))
                    .lineSpacing(6).fixedSize(horizontal: false, vertical: true)
                    .padding(22).accessibilityIdentifier("letter.body")
            }
            .background(CopeColor.surface)
            .clipShape(RoundedRectangle(cornerRadius: CopeRadius.card))
            if !readingOnly {
                Button("Edit note") { editing = true }.buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("letter.edit")
                Button("Delete note", role: .destructive) { confirmDelete = true }
                    .foregroundStyle(CopeColor.danger).frame(minHeight: 44)
                    .accessibilityIdentifier("letter.delete")
            }
        }
    }

    private func load() async {
        busy = true
        defer { busy = false }
        do {
            original = try await DailyEntryDraftStore.shared.letter(for: account)
            draft = original ?? ""
            saved = original != nil
            editing = !saved && !readingOnly
            unavailable = !saved && readingOnly
        } catch { unavailable = true }
    }

    private func save(_ value: String?) async {
        guard !busy, !isDictating else { return }
        writing = false
        busy = true
        defer { busy = false }
        do {
            try await DailyEntryDraftStore.shared.saveLetter(value, for: account)
            original = value
            draft = value ?? ""
            saved = value != nil
            editing = false
            if value == nil { dismiss() }
        } catch { saveFailed = true }
    }
}
