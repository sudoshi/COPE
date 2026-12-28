import SwiftUI
import FeatureToday
import DesignSystem

private typealias MessageColor = DesignSystem.CopeColor

struct PatientMessagesView: View {
    @StateObject private var store: PatientMessageStore
    @State private var selected: PatientMessageThread?
    @Environment(\.scenePhase) private var phase

    private let account: UUID
    @State private var newText = ""
    @State private var composing = false
    @State private var saving = false
    @State private var isDictating = false
    @State private var help = false

    init(api: APIClient, account: UUID) {
        self.account = account
        _store = StateObject(wrappedValue: PatientMessageStore(api: api, account: account))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Care team messages").font(CopeFont.sectionTitle).accessibilityAddTraits(.isHeader)
            MessageBanner(store: store, thread: nil)
            if store.loaded && store.threads.isEmpty && !store.stale {
                Text("No conversations yet. You can start a conversation below.")
            }
            DisclosureGroup("New conversation", isExpanded: $composing) {
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Message to care team", text: $newText, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("messages.newBody")
                        .dictationInput(text: $newText, isActive: $isDictating, field: "new message")
                    if newText.utf16.count > 5000 { Text("Shorten your message to 5,000 characters.") }
                    Button("Send to care team") {
                        guard let draft = try? PatientMessageDraft(newConversationFor: account, text: newText) else { return }
                        saving = true
                        Task {
                            if await store.send(draft) { newText = ""; composing = false }
                            saving = false
                        }
                    }.buttonStyle(.copePrimary)
                    .disabled(isDictating || store.loading || newText.utf16.count > 5000 ||
                              newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("messages.newSend")
                }.disabled(saving)
            }
            ForEach(store.threads) { thread in
                Button { selected = thread } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(thread.subject).font(CopeFont.bodyStrong)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.caption).accessibilityHidden(true)
                        }
                        if let count = thread.unread_count, count > 0 {
                            Text("\(count) unread").font(CopeFont.label).foregroundStyle(MessageColor.brandInk)
                        }
                        if thread.status != "active" { Text("Closed").font(CopeFont.callout) }
                        Text(thread.response_expectation_copy).font(CopeFont.callout).foregroundStyle(MessageColor.ink2)
                    }
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .padding(15)
                    .background(MessageColor.surface, in: RoundedRectangle(cornerRadius: CopeRadius.card))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(isDictating)
                .accessibilityIdentifier("messages.thread")
            }
            if !store.queue.isEmpty {
                Text("\(store.queue.count) queued. Delivery is unconfirmed.")
                ForEach(store.queue.filter { item in !store.threads.contains { $0.id == item.threadID } }) {
                    QueuedMessage(store: store, item: $0)
                }
            }
        }
        .font(CopeFont.body)
        .foregroundStyle(MessageColor.ink)
        .privacySensitive()
        .task(id: phase) {
            if phase == .active && selected == nil { await store.refresh() }
        }
        .onChange(of: store.crisis) { _, needed in
            if selected == nil && needed { help = true; store.crisis = false }
        }
        .sheet(isPresented: $help) { SafetyPlanView() }
        .sheet(item: $selected, onDismiss: { Task { await store.refresh() } }) { thread in
            PatientConversation(store: store, thread: thread)
        }
    }
}

private struct MessageBanner: View {
    @ObservedObject var store: PatientMessageStore
    let thread: UUID?

    var body: some View {
        Text("For non-urgent messages only. Nobody monitors this beta. Use fictional details.")
            .font(CopeFont.callout)
            .foregroundStyle(MessageColor.ink)
            .fixedSize(horizontal: false, vertical: true)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(MessageColor.claySoft, in: RoundedRectangle(cornerRadius: 14))
        if store.stale { Text("Couldn’t refresh. Saved messages may be out of date.") }
        if let warning = store.warning { Text(warning) }
        if store.loading { ProgressView("Updating messages") }
        Button {
            Task { await store.refresh(thread: thread) }
        } label: {
            Label(store.queue.isEmpty ? "Refresh messages" : "Refresh and retry queued messages",
                  systemImage: "arrow.clockwise")
                .frame(minHeight: 44)
                .font(CopeFont.bodyStrong)
        }
        .disabled(store.loading)
    }
}

private struct QueuedMessage: View {
    @ObservedObject var store: PatientMessageStore
    let item: PatientMessageDraft
    @State private var confirming = false

    var body: some View {
        VStack(alignment: .leading) {
            Text(item.payload.body)
            Text(PatientMessageState.queued.rawValue).font(.caption.bold())
            Button("Stop retrying") { confirming = true }
                .disabled(store.loading)
                .confirmationDialog("Removing this copy cannot retract a message already delivered.",
                                    isPresented: $confirming, titleVisibility: .visible) {
                    Button("Remove from queue", role: .destructive) { Task { await store.discard(item) } }
                }
        }
    }
}

private struct PatientConversation: View {
    @ObservedObject var store: PatientMessageStore
    let thread: PatientMessageThread
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var selection: (UUID, PatientMessageReply)?
    @State private var text = ""
    @State private var help = false
    @State private var sending = false
    @State private var isDictating = false
    private var history: PatientMessageHistory? { store.histories[thread.id] }
    private var pending: [PatientMessageDraft] { store.queue.filter { $0.threadID == thread.id } }
    private var current: PatientMessageThread { history?.thread ?? thread }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    Text(current.response_expectation_copy)
                        .font(CopeFont.bodyStrong)
                    MessageBanner(store: store, thread: thread.id)
                    if let history {
                        if history.messages.isEmpty { Text("No messages yet.") }
                        ForEach(history.messages) { message in
                            messageRow(message, history)
                        }
                        if !history.messages.isEmpty && !store.stale {
                            Button("Mark conversation as read") { Task { await store.markRead(thread.id) } }
                                .frame(minHeight: 44)
                        }
                    }
                    ForEach(pending) { QueuedMessage(store: store, item: $0) }
                    if current.status != "active" { Text("This conversation is closed.") }
                    else if history != nil { composer }
                    else if store.stale { Text("Refresh to open this conversation before replying.") }
                    CrisisResources()
                }.frame(maxWidth: 580).padding(CopeSpacing.screenH).frame(maxWidth: .infinity)
            }
            .background(MessageColor.canvas.ignoresSafeArea())
            .font(CopeFont.body)
            .foregroundStyle(MessageColor.ink)
            .privacySensitive()
            .navigationTitle(thread.subject)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button("Crisis help") { help = true } }
            }
            .sheet(isPresented: $help) { SafetyPlanView() }
            .onChange(of: store.crisis, initial: true) { _, needed in
                if needed { help = true; store.crisis = false }
            }
            .task(id: phase) {
                guard phase == .active else { return }
                while !Task.isCancelled {
                    if !store.loading {
                        await store.refresh(thread: thread.id)
                        try? await Task.sleep(for: .seconds(60))
                    } else {
                        try? await Task.sleep(for: .seconds(1))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func messageRow(_ message: PatientMessage, _ history: PatientMessageHistory) -> some View {
        let mine = message.sender_type == "patient"
        VStack(alignment: .leading, spacing: 8) {
            Text(mine ? "You" : message.sender_type == "clinician" ? "Care team" : "System")
                .copeSectionLabel(MessageColor.brandInk)
            if let stamp = message.created_at,
               let date = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(stamp))
                ?? (try? Date.ISO8601FormatStyle().parse(stamp)) {
                Text(date.formatted()).font(CopeFont.caption).foregroundStyle(MessageColor.ink2)
            }
            Text(verbatim: message.body).fixedSize(horizontal: false, vertical: true)
            if mine {
                let state = history.state(of: message)
                Text(state.rawValue).font(CopeFont.label).foregroundStyle(MessageColor.brandInk)
                if state == .acknowledged {
                    Text("A member of your care team marked this message as seen.")
                        .font(CopeFont.callout).foregroundStyle(MessageColor.ink2)
                        .accessibilityIdentifier("messages.acknowledged")
                }
                if message.crisis_language_detected == true { CrisisResources() }
            }
            if current.status == "active", !history.answered(message.id),
               !pending.contains(where: { $0.payload.structured_data?.prompt_message_id == message.id }) {
                ForEach(message.options) { option in
                    Button(option.label) { selection = (message.id, option) }
                        .buttonStyle(.copeSecondary)
                        .disabled(sending || isDictating)
                        .accessibilityIdentifier("messages.reply.\(option.id)")
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(mine ? MessageColor.brandSoft : MessageColor.surface,
                    in: RoundedRectangle(cornerRadius: CopeRadius.card))
        .padding(mine ? .leading : .trailing, 16)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let selection {
                Text("Selected reply: \(selection.1.label)")
                Button("Clear selection") { self.selection = nil }
                    .disabled(isDictating)
            }
            TextField("Message", text: $text, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .accessibilityIdentifier("messages.body")
                .dictationInput(text: $text, isActive: $isDictating, field: "reply")
            if text.utf16.count > 5000 { Text("Shorten your message to 5,000 characters.") }
            Button("Send") {
                guard let draft = try? PatientMessageDraft(threadID: thread.id, text: text, selection: selection) else { return }
                sending = true
                Task {
                    if await store.send(draft) { text = ""; selection = nil }
                    sending = false
                }
            }
            .buttonStyle(.copePrimary)
            .disabled(isDictating || store.loading || text.utf16.count > 5000 ||
                (selection == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier("messages.send")
        }.disabled(sending)
    }
}
