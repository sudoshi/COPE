import SwiftUI
import UniformTypeIdentifiers

struct PatientTrustView: View {
    let api: APIClient
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                NavigationLink("Patient access log") { PatientLogView(api: api) }
                    .accessibilityIdentifier("trust.access")
                NavigationLink("Consent settings") { PatientConsentsView(api: api) }
                    .accessibilityIdentifier("trust.consents")
                NavigationLink("Export my data") { PatientExportView(api: api) }
                    .accessibilityIdentifier("trust.export")
                NavigationLink("Delete my account") { PatientDeletionView(api: api) }
                    .accessibilityIdentifier("trust.delete")
            }
            .navigationTitle("Privacy and data")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
    }
}

private func trustDate(_ value: String) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions.insert(.withFractionalSeconds)
    guard let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    else { return "Date unavailable" }
    return date.formatted(date: .abbreviated, time: .shortened)
}

private struct PatientLogView: View {
    let api: APIClient
    @State private var rows: [PatientAccessPage.Entry] = []
    @State private var next: Int? = 1
    @State private var failedPage: Int?
    @State private var busy = false

    var body: some View {
        List {
            ForEach(rows) { row in
                VStack(alignment: .leading, spacing: 5) {
                    Text(row.actorDisplay).font(.headline)
                    Text([row.actorRole, row.action, row.surface].joined(separator: " · "))
                    Text(trustDate(row.occurredAt)).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            if busy {
                ProgressView("Loading activity")
            } else if let failedPage {
                Text("We couldn’t update your access log.")
                Button("Try again") { Task { await fetch(failedPage) } }
            } else if let next {
                Button("Load more") { Task { await fetch(next) } }
            } else if rows.isEmpty {
                Text("There are no recorded accesses to show.")
            }
        }
        .navigationTitle("Patient access log")
        .task { await fetch(1) }
        .refreshable { await fetch(1) }
    }

    private func fetch(_ page: Int) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let result = try await api.accessLog(page: page)
            rows = result.appending(to: page == 1 ? [] : rows)
            next = result.hasNext ? page + 1 : nil
            failedPage = nil
        } catch { failedPage = page }
    }
}

private struct PatientConsentsView: View {
    let api: APIClient
    @State private var records: [ConsentRecord]?
    @State private var busy = false
    @State private var failed = false

    var body: some View {
        Form {
            if busy { ProgressView("Checking consent") }
            if failed {
                Text("We couldn’t verify your choices. Refresh to check what was saved.")
                Button("Refresh") { Task { await refresh() } }
            }
            if let records {
                Section("Optional choices") {
                    ForEach(PatientConsentType.allCases.filter { type in
                        !PatientConsentType.requiredOnboardingConsents.contains(type) &&
                        (PatientConsentType.appControls.contains(type) || records.contains { $0.type == type })
                    }) { type in
                        Toggle(isOn: Binding(
                            get: { active(type, in: records) },
                            set: { value in Task { await refresh(change: (type, value)) } }
                        )) {
                            VStack(alignment: .leading) {
                                Text(type.title)
                                Text(type.subtitle).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        .copeSwitch()
                        .accessibilityIdentifier("trust.consent." + type.rawValue)
                    }
                }.disabled(busy)
                Section("Required agreements") {
                    ForEach(PatientConsentType.requiredOnboardingConsents) { type in
                        LabeledContent(type.title, value: active(type, in: records) ? "Accepted" : "Not active")
                    }
                }
            }
        }
        .navigationTitle("Consent settings")
        .task { await refresh() }
        .interactiveDismissDisabled(busy)
    }

    private func active(_ type: PatientConsentType, in records: [ConsentRecord]) -> Bool {
        guard let record = records.filter({ $0.type == type }).max(by: { $0.grantedAt < $1.grantedAt })
        else { return false }
        return record.granted && record.revokedAt == nil && (record.expiresAt ?? .distantFuture) > Date()
    }

    private func refresh(change: (PatientConsentType, Bool)? = nil) async {
        guard !busy else { return }
        busy = true
        failed = false
        defer { busy = false }
        do {
            if let (type, granted) = change { try await api.updateConsent(type: type, granted: granted) }
            records = try await api.consentRecords()
        } catch {
            records = nil
            failed = true
        }
    }
}

private struct PatientExportDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data

    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else { throw PatientTrustError.invalidResponse }
        data = bytes
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private struct PatientExportView: View {
    let api: APIClient
    @State private var document: PatientExportDocument?
    @State private var saving = false
    @State private var busy = false
    @State private var history = ""
    @State private var message = ""

    var body: some View {
        Form {
            Text("Your JSON file includes profile details, up to 365 recent check-ins, medications, consent records and available safety plan details.")
            Text("The file contains sensitive information. Choose a private location. COPE cannot protect the saved copy.")
            if !history.isEmpty { Text(history) }
            if busy { ProgressView("Preparing export") }
            if !message.isEmpty { Text(message) }
            Button("Create and save export") {
                Task {
                    guard !busy else { return }
                    busy = true
                    defer { busy = false }
                    message = ""
                    do {
                        let data = try await api.createPatientExport()
                        document = PatientExportDocument(data: data)
                        history = "Export created. Choose where to save it."
                        saving = true
                    } catch { message = "We couldn’t create a file. Please try again." }
                }
            }
            .disabled(busy)
            .accessibilityIdentifier("trust.export.create")
        }
        .navigationTitle("Export my data")
        .task {
            busy = true
            defer { busy = false }
            do {
                if let last = try await api.latestExport() {
                    history = "Last export request · " + last.status.rawValue + (last.requestedAt.map { " · " + trustDate($0) } ?? "")
                } else { history = "No previous export requests." }
            } catch { history = "Export history unavailable." }
        }
        .fileExporter(isPresented: $saving, document: document, contentType: .json, defaultFilename: "COPE-export") { result in
            document = nil
            history = ""
            switch result {
            case .success: message = "Export saved."
            case .failure: message = "The file could not be saved."
            }
        }
        .onChange(of: saving) { _, shown in
            if !shown { document = nil; history = "" }
        }
    }
}

private struct PatientDeletionView: View {
    let api: APIClient
    @EnvironmentObject private var session: SessionViewModel
    @State private var status: PatientDataRequest?
    @State private var busy = false
    @State private var confirm = false
    @State private var failed = false
    @State private var submitting = false

    var body: some View {
        Form {
            if busy { ProgressView("Checking deletion request") }
            if failed {
                Text("We couldn’t confirm your request status. Check again before submitting another request.")
                Button("Check again") { Task { await check() } }
            }
            if let status {
                LabeledContent("Request status", value: status.status.rawValue.capitalized)
                if let date = status.requestedAt { Text(trustDate(date)) }
                if status.accepted {
                    ProgressView("Signing out")
                } else if status.canRequestDeletion {
                    Text("Requesting deletion immediately deactivates your account and signs you out. Required audit records are retained. Save any export you want to keep first.")
                    Button("Request deletion", role: .destructive) { confirm = true }
                        .accessibilityIdentifier("trust.delete.request")
                }
            }
        }
        .disabled(busy)
        .navigationTitle("Delete my account")
        .navigationBarBackButtonHidden(submitting || status?.accepted == true)
        .interactiveDismissDisabled(submitting || status?.accepted == true)
        .task { await check() }
        .alert("Delete my account?", isPresented: $confirm) {
            Button("Cancel", role: .cancel) {}
            Button("Request deletion", role: .destructive) { Task { await check(submit: true) } }
        } message: {
            Text("You will lose access immediately. You cannot undo this request in the app.")
        }
    }

    private func check(submit: Bool = false) async {
        guard !busy, !submit || status?.canRequestDeletion == true else { return }
        busy = true
        submitting = submit
        failed = false
        defer { busy = false; submitting = false }
        do {
            if submit { status = try await api.requestPatientDeletion() }
            else { status = try await api.deletionStatus() }
            if let status, status.accepted {
                await session.signOut()
                guard !session.signOutFailed else { return }
                session.deletionReceipt = status.retentionNotice ?? "Your request was received. You have been signed out."
            }
        } catch {
            status = nil
            failed = true
        }
    }
}
