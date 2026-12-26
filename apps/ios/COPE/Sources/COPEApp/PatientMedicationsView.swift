import SwiftUI

struct PatientMedication: Identifiable, Decodable {
    let id: UUID
    let medication_name: String
    let dose: Dose?
    let dose_unit: String?
    let frequency: String?
    let frequency_other: String?
    let instructions: String?
    var taken: Bool?
    var taken_at: String?
    var log_notes: String?

    // PostgreSQL numeric values can be returned as JSON strings.
    struct Dose: Decodable {
        let text: String
        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            if let raw = try? value.decode(String.self) { text = raw }
            else { text = try value.decode(Decimal.self).description }
        }
    }

    var details: String {
        let quantity = dose.map { [$0.text, dose_unit].compactMap { $0 }.joined(separator: " ") }
        let schedule = frequency == "other" ? frequency_other : frequency?.replacingOccurrences(of: "_", with: " ")
        return [quantity, schedule].compactMap { $0 }.joined(separator: " · ")
    }

    var status: String {
        switch taken {
        case true: "Taken today"
        case false: "Skipped today"
        case nil: "No entry yet"
        }
    }
}

enum MedicationLogError: Error { case invalidNote, invalidResponse, dayChanged }

struct PatientMedicationLog: Encodable {
    let entry_date: String
    let taken: Bool
    let taken_at: String?
    let notes: String?

    init(medication: PatientMedication, day: String, taken: Bool, note: String) throws {
        guard note.utf16.count <= 500 else { throw MedicationLogError.invalidNote }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        entry_date = day
        self.taken = taken
        taken_at = taken && medication.taken == true ? medication.taken_at : nil
        notes = trimmed.isEmpty ? nil : trimmed
    }

    struct Receipt: Decodable {
        let id: UUID
        let entry_date: String
        let taken: Bool
        let taken_at: String?
        let notes: String?
    }

    func applying(_ receipt: Receipt, to item: PatientMedication) throws -> PatientMedication {
        guard receipt.entry_date == entry_date, receipt.taken == taken, receipt.notes == notes
        else { throw MedicationLogError.invalidResponse }
        var updated = item
        updated.taken = receipt.taken
        updated.taken_at = receipt.taken_at
        updated.log_notes = receipt.notes
        return updated
    }

    static func day(_ date: Date, timezone: String) throws -> String {
        guard let zone = TimeZone(identifier: timezone) else { throw MedicationLogError.dayChanged }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", components.year ?? 0, components.month ?? 0, components.day ?? 0)
    }
}

protocol PatientMedicationAPI: Sendable {
    func patientMedicationList() async throws -> [PatientMedication]
    func logMedication(_ id: UUID, log: PatientMedicationLog) async throws -> PatientMedicationLog.Receipt
}

/// Decodes `/api/v1/medications/today` whether the server returns a canonical JSON array
/// or a legacy object wrapper (`{ items / medications }` or indexed-key dictionary).
struct PatientMedicationListResponse: Decodable {
    let items: [PatientMedication]

    private struct DynamicKey: CodingKey {
        var stringValue: String
        var intValue: Int?
        init?(stringValue: String) {
            self.stringValue = stringValue
            self.intValue = Int(stringValue)
        }
        init?(intValue: Int) {
            self.stringValue = String(intValue)
            self.intValue = intValue
        }
    }

    init(from decoder: Decoder) throws {
        if let direct = try? decoder.singleValueContainer().decode([PatientMedication].self) {
            items = direct
            return
        }
        let container = try decoder.container(keyedBy: DynamicKey.self)
        if let key = DynamicKey(stringValue: "items"), container.contains(key) {
            items = try container.decode([PatientMedication].self, forKey: key)
            return
        }
        if let key = DynamicKey(stringValue: "medications"), container.contains(key) {
            items = try container.decode([PatientMedication].self, forKey: key)
            return
        }
        let indexed = container.allKeys
            .compactMap { key -> (Int, DynamicKey)? in
                guard let idx = Int(key.stringValue) else { return nil }
                return (idx, key)
            }
            .sorted { $0.0 < $1.0 }
        if !indexed.isEmpty {
            items = try indexed.map { try container.decode(PatientMedication.self, forKey: $0.1) }
            return
        }
        if container.allKeys.isEmpty {
            items = []
            return
        }
        throw DecodingError.typeMismatch(
            [PatientMedication].self,
            DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "Unsupported medications/today payload shape")
        )
    }
}

extension APIClient: PatientMedicationAPI {
    func patientMedicationList() async throws -> [PatientMedication] {
        try await liveRequest(path: "/api/v1/medications/today", as: PatientMedicationListResponse.self).items
    }

    func logMedication(_ id: UUID, log: PatientMedicationLog) async throws -> PatientMedicationLog.Receipt {
        try await liveRequest(path: "/api/v1/medications/\(id.uuidString.lowercased())/logs", method: "POST",
                              body: JSONEncoder().encode(log), as: PatientMedicationLog.Receipt.self)
    }
}

@MainActor
final class PatientMedicationStore: ObservableObject {
    let api: any PatientMedicationAPI
    let timezone: String
    private var day: String?
    @Published private(set) var items: [PatientMedication]?
    @Published var notes: [UUID: String] = [:]
    @Published private(set) var busy = false
    @Published private(set) var error: String?
    @Published private(set) var saving: UUID?

    init(api: any PatientMedicationAPI, timezone: String) {
        self.api = api
        self.timezone = timezone
    }

    func load() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        error = nil
        do {
            let date = try PatientMedicationLog.day(.now, timezone: timezone)
            let rows = try await api.patientMedicationList()
            guard date == (try PatientMedicationLog.day(.now, timezone: timezone)),
                  Set(rows.map(\.id)).count == rows.count else { throw MedicationLogError.invalidResponse }
            day = date
            items = rows
            notes = Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0.log_notes ?? "") })
        } catch {
            items = nil
            self.error = "We couldn’t load today’s medications. Please try again."
        }
    }

    func checkDate() async {
        if let day, day != (try? PatientMedicationLog.day(.now, timezone: timezone)) { await load() }
    }

    func save(_ item: PatientMedication, taken: Bool) async {
        guard !busy, let day, let index = items?.firstIndex(where: { $0.id == item.id }) else { return }
        busy = true
        saving = item.id
        defer { busy = false; saving = nil }
        error = nil
        do {
            guard day == (try PatientMedicationLog.day(.now, timezone: timezone)) else {
                throw MedicationLogError.dayChanged
            }
            let log = try PatientMedicationLog(medication: item, day: day, taken: taken, note: notes[item.id] ?? "")
            let receipt = try await api.logMedication(item.id, log: log)
            let updated = try log.applying(receipt, to: item)
            items?[index] = updated
            notes[item.id] = updated.log_notes ?? ""
        } catch MedicationLogError.dayChanged {
            items = nil
            self.error = "A new day has started. Reload your medications before logging."
        } catch {
            self.error = "We couldn’t confirm the change. Your note is still here. Choose a status to retry."
        }
    }
}

struct PatientMedicationsView: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var store: PatientMedicationStore

    init(api: APIClient, timezone: String) {
        _store = StateObject(wrappedValue: PatientMedicationStore(api: api, timezone: timezone))
    }

    var body: some View {
        Form {
            if let items = store.items {
                if items.isEmpty {
                    ContentUnavailableView("No medications listed", systemImage: "pills",
                                           description: Text("Your care team can add medications here."))
                } else {
                    Text("Each medication has one daily entry. Choose a status to save or update it and any note. You can leave it blank.")
                    ForEach(items) { item in medicationSection(item) }
                }
            } else if store.busy {
                ProgressView("Loading medications")
            } else if let error = store.error {
                Text(error)
                Button("Reload medications") { Task { await store.load() } }
            }
        }
        .navigationTitle("Medications")
        .navigationBarTitleDisplayMode(.inline)
        .task { await store.load() }
        .onChange(of: phase) { _, phase in
            if phase == .active { Task { await store.checkDate() } }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)) { _ in
            Task { await store.checkDate() }
        }
        .safeAreaInset(edge: .bottom) {
            if store.items != nil, let error = store.error {
                Text(error).padding().frame(maxWidth: .infinity).background(.regularMaterial)
            }
        }
    }

    @ViewBuilder
    private func medicationSection(_ item: PatientMedication) -> some View {
        let note = store.notes[item.id] ?? ""
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(verbatim: item.medication_name).font(.headline).accessibilityAddTraits(.isHeader)
                if !item.details.isEmpty { Text(verbatim: item.details) }
                if let instructions = item.instructions, !instructions.isEmpty { Text(verbatim: instructions) }
                Text(item.status).font(.subheadline.bold())
                    .padding(.horizontal, 10).padding(.vertical, 6).background(.quaternary, in: Capsule())
            }
            TextField("Side effects or notes (optional)", text: Binding(get: { store.notes[item.id] ?? "" }, set: { store.notes[item.id] = $0 }))
                .autocorrectionDisabled()
                .accessibilityIdentifier("meds.note")
            if note.utf16.count > 500 { Text("Shorten this note to 500 characters.") }
            if store.saving == item.id { ProgressView("Saving entry") }
            else {
                HStack {
                    ForEach([true, false], id: \.self) { taken in
                        Button {
                            Task { await store.save(item, taken: taken) }
                        } label: {
                            Text(taken ? "Taken" : "Skipped").frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .accessibilityHint("Save today's entry for \(item.medication_name)")
                        .accessibilityIdentifier(taken ? "meds.taken" : "meds.skipped")
                    }
                }
                .disabled(note.utf16.count > 500)
            }
        }.disabled(store.busy)
    }
}
