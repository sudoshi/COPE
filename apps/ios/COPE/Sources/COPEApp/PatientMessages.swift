import SwiftUI
import FeatureToday

struct PatientMessagesView: View {
    @StateObject private var store: PatientMessageStore
    @State private var selected: PatientMessageThread?
    @Environment(\.scenePhase) private var phase

    private let account: UUID
    @State private var newText = ""
    @State private var composing = false
    @State private var saving = false
    @State private var help = false

    init(api: APIClient, account: UUID) {
        self.account = account
        _store = StateObject(wrappedValue: PatientMessageStore(api: api, account: account))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Care team messages").font(.title2.bold()).accessibilityAddTraits(.isHeader)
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
                    if newText.utf16.count > 5000 { Text("Shorten your message to 5,000 characters.") }
                    Button("Send to care team") {
                        guard let draft = try? PatientMessageDraft(newConversationFor: account, text: newText) else { return }
                        saving = true
                        Task {
                            if await store.send(draft) { newText = ""; composing = false }
                            saving = false
                        }
                    }.buttonStyle(.borderedProminent)
                    .disabled(store.loading || newText.utf16.count > 5000 ||
                              newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("messages.newSend")
                }.disabled(saving)
            }
            ForEach(store.threads) { thread in
                Button { selected = thread } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(thread.subject).font(.headline)
                        if let count = thread.unread_count, count > 0 { Text("\(count) unread") }
                        if thread.status != "active" { Text("Closed") }
                        Text(thread.response_expectation_copy).font(.subheadline).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .accessibilityIdentifier("messages.thread")
                Divider()
            }
            if !store.queue.isEmpty {
                Text("\(store.queue.count) queued. Delivery is unconfirmed.")
                ForEach(store.queue.filter { item in !store.threads.contains { $0.id == item.threadID } }) {
                    QueuedMessage(store: store, item: $0)
                }
            }
        }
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
            .font(.callout.bold())
        if store.stale { Text("Couldn’t refresh. Saved messages may be out of date.") }
        if let warning = store.warning { Text(warning) }
        if store.loading { ProgressView("Updating messages") }
        Button("Refresh and retry queued messages") {
            Task { await store.refresh(thread: thread) }
        }
        .disabled(store.loading)
        .frame(minHeight: 44)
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
    private var history: PatientMessageHistory? { store.histories[thread.id] }
    private var pending: [PatientMessageDraft] { store.queue.filter { $0.threadID == thread.id } }
    private var current: PatientMessageThread { history?.thread ?? thread }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    Text(current.response_expectation_copy)
                    MessageBanner(store: store, thread: thread.id)
                    if let history {
                        if history.messages.isEmpty { Text("No messages yet.") }
                        ForEach(history.messages) { message in
                            messageRow(message, history)
                            Divider()
                        }
                        if !history.messages.isEmpty && !store.stale {
                            Button("Mark conversation as read") { Task { await store.markRead(thread.id) } }
                        }
                    }
                    ForEach(pending) { QueuedMessage(store: store, item: $0) }
                    if current.status != "active" { Text("This conversation is closed.") }
                    else if history != nil { composer }
                    else if store.stale { Text("Refresh to open this conversation before replying.") }
                    CrisisResources()
                }.padding()
            }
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
        VStack(alignment: .leading, spacing: 6) {
            Text(message.sender_type == "patient" ? "You" : message.sender_type == "clinician" ? "Care team" : "System").font(.headline)
            if let stamp = message.created_at,
               let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(stamp) {
                Text(date.formatted()).font(.caption)
            }
            Text(message.body)
            if message.sender_type == "patient" {
                Text(history.state(of: message).rawValue).font(.caption.bold())
                if message.crisis_language_detected == true { CrisisResources() }
            }
            if current.status == "active", !history.answered(message.id),
               !pending.contains(where: { $0.payload.structured_data?.prompt_message_id == message.id }) {
                ForEach(message.options) { option in
                    Button(option.label) { selection = (message.id, option) }
                        .buttonStyle(.bordered)
                        .disabled(sending)
                        .accessibilityIdentifier("messages.reply.\(option.id)")
                }
            }
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let selection {
                Text("Selected reply: \(selection.1.label)")
                Button("Clear selection") { self.selection = nil }
            }
            TextField("Message", text: $text, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .accessibilityIdentifier("messages.body")
            if text.utf16.count > 5000 { Text("Shorten your message to 5,000 characters.") }
            Button("Send") {
                guard let draft = try? PatientMessageDraft(threadID: thread.id, text: text, selection: selection) else { return }
                sending = true
                Task {
                    if await store.send(draft) { text = ""; selection = nil }
                    sending = false
                }
            }
            .buttonStyle(.borderedProminent)
            .disabled(store.loading || text.utf16.count > 5000 ||
                (selection == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
            .accessibilityIdentifier("messages.send")
        }.disabled(sending)
    }
}
