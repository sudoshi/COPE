import SwiftUI
import UniformTypeIdentifiers
import CoreText

struct PatientVisit: Decodable, Sendable {
    struct Assessment: Decodable, Sendable {
        let scale: String
        let total_score: Double?
        let completed_at: String?
    }

    struct Summary: Decodable, Sendable {
        let window_days, days_present, heavy_day_count, sleep_drop_nights: Int
        let avg_mood, mood_min, mood_max, avg_anxiety, avg_sleep_hours, medication_adherence_pct: Double?
        let notable_shifts: [String]
        let latest_assessments: [Assessment]

        var lines: [String] {
            var lines = [String]()
            if days_present == 0 {
                lines.append("No check-ins yet. You can still prepare questions for your visit.")
            } else {
                lines.append("Check-in days: \(days_present)  ·  Heavy days: \(heavy_day_count)")
                if let avg_mood { lines.append("Average mood: \(avg_mood.formatted())") }
                if let mood_min, let mood_max { lines.append("Mood range: \(mood_min.formatted())–\(mood_max.formatted())") }
                if let avg_anxiety { lines.append("Average anxiety: \(avg_anxiety.formatted())") }
                if let avg_sleep_hours {
                    lines.append("Average sleep: \(avg_sleep_hours.formatted()) hours")
                    lines.append("Nights with a sleep drop: \(sleep_drop_nights)")
                }
                lines += notable_shifts
            }
            if let medication_adherence_pct {
                lines.append("Medication marked taken: \(medication_adherence_pct.formatted())% of logs")
            }
            for result in latest_assessments {
                guard let score = result.total_score else { continue }
                let date = result.completed_at.map { " (\($0.prefix(10)))" } ?? ""
                lines.append("Latest \(result.scale.uppercased())\(date): \(score.formatted())")
            }
            return lines
        }
    }

    struct Item: Codable, Identifiable, Equatable, Sendable {
        let id: String
        var text: String
        var included: Bool
        var source: String
    }

    struct Agenda: Decodable, Equatable, Sendable {
        var items: [Item]
        var shared_with_care_team: Bool
        let revision: Int
        var included: [String] { items.filter(\.included).map(\.text) }
        var valid: Bool {
            items.count <= 20 && Set(items.map(\.id)).count == items.count &&
            items.allSatisfy { Self.validText($0.text) }
        }
        static func validText(_ text: String) -> Bool {
            !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && text.utf16.count <= 240
        }
        mutating func add(_ question: String) {
            guard items.count < 20, Self.validText(question) else { return }
            items.append(Item(id: UUID().uuidString, text: question.trimmingCharacters(in: .whitespacesAndNewlines),
                              included: true, source: "patient"))
        }
        func payload() throws -> Data {
            struct Request: Encodable {
                let items: [Item]
                let shared_with_care_team: Bool
                let base_revision: Int
            }
            guard valid else { throw LiveRequestError.invalidResponse }
            return try JSONEncoder().encode(Request(items: items, shared_with_care_team: shared_with_care_team,
                                                    base_revision: revision))
        }
    }

    let summary: Summary
    var agenda: Agenda
}

protocol VisitAPI: Sendable {
    func visitStory() async throws -> PatientVisit
    func saveVisit(_ agenda: PatientVisit.Agenda) async throws -> PatientVisit.Agenda
}

extension APIClient: VisitAPI {
    func visitStory() async throws -> PatientVisit {
        try await liveRequest(path: "/api/v1/pre-visit/current", as: PatientVisit.self)
    }
    func saveVisit(_ agenda: PatientVisit.Agenda) async throws -> PatientVisit.Agenda {
        try await liveRequest(path: "/api/v1/pre-visit/current/agenda", method: "PUT",
                              body: agenda.payload(), as: PatientVisit.Agenda.self)
    }
}

@MainActor
final class VisitStore: ObservableObject {
    private let api: any VisitAPI
    @Published var visit: PatientVisit?
    @Published private(set) var saved: PatientVisit.Agenda?
    @Published private(set) var previous: PatientVisit.Agenda?
    @Published private(set) var busy = false
    @Published private(set) var notice: String?
    @Published private(set) var needsRefresh = false

    init(api: any VisitAPI) { self.api = api }

    func refresh() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        await fetch()
    }

    private func fetch() async {
        do {
            let latest = try await api.visitStory()
            visit = latest
            saved = latest.agenda
            needsRefresh = false
            notice = previous == nil ? nil : "Another device changed your agenda. Review the latest version before saving."
        } catch {
            notice = "Couldn’t refresh your story. Check your connection and try again."
            needsRefresh = true
        }
    }

    func save() async {
        guard let agenda = visit?.agenda, !busy, !needsRefresh, agenda.valid else { return }
        busy = true
        defer { busy = false }
        do {
            let updated = try await api.saveVisit(agenda)
            guard updated.revision > agenda.revision else { throw LiveRequestError.invalidResponse }
            visit?.agenda = updated
            saved = updated
            previous = nil
            notice = "Agenda saved."
        } catch LiveRequestError.status(409) {
            previous = agenda
            await fetch()
        } catch {
            notice = "Save unconfirmed. Your edits are still here. Try again."
        }
    }
}

struct PatientPreVisitView: View {
    @StateObject private var store: VisitStore
    @State private var question = ""
    @State private var export: VisitPDF?
    @State private var exporting = false
    @State private var exportMessage: String?

    init(api: APIClient) { _store = StateObject(wrappedValue: VisitStore(api: api)) }

    var body: some View {
        Form {
            if store.busy { ProgressView("Updating your story") }
            if let notice = store.notice { Text(notice) }
            if store.needsRefresh {
                Button("Try again") { Task { await store.refresh() } }
            }
            if let visit = Binding($store.visit) {
                let summary = visit.wrappedValue.summary
                Section("Last \(summary.window_days) days") {
                    ForEach(Array(summary.lines.enumerated()), id: \.offset) { line in Text(verbatim: line.element) }
                }
                if let previous = store.previous {
                    DisclosureGroup("Review my unsaved topics") {
                        ForEach(previous.items) { item in
                            Button {
                                question = item.text
                            } label: {
                                Label(item.text, systemImage: "plus.circle")
                            }.disabled(!question.isEmpty)
                        }
                    }
                }
                editor(visit.agenda).disabled(store.needsRefresh || store.busy)
                Section {
                    Button("Export visit PDF") {
                        do {
                            exportMessage = nil
                            export = try VisitPDF(visit.wrappedValue)
                            exporting = true
                        } catch { exportMessage = "Couldn’t prepare your PDF. Please try again." }
                    }
                    .disabled(!question.isEmpty || !visit.wrappedValue.agenda.valid || store.busy || store.needsRefresh)
                    .accessibilityIdentifier("visit.pdf")
                    if let exportMessage { Text(exportMessage) }
                } footer: {
                    Text("The PDF contains this summary and included topics, including unsaved edits. Save it somewhere private. Exporting does not share with your care team.")
                }
            }
        }
        .navigationTitle("Pre-visit story")
        .navigationBarTitleDisplayMode(.inline)
        .task { if store.visit == nil { await store.refresh() } }
        .fileExporter(isPresented: $exporting, document: export, contentType: .pdf, defaultFilename: "Visit") { result in
            switch result {
            case .success: exportMessage = "PDF saved."
            case .failure: exportMessage = "Couldn’t save your PDF."
            }
        }
        .onChange(of: exporting) { _, shown in if !shown { export = nil } }
    }

    @ViewBuilder
    private func editor(_ agenda: Binding<PatientVisit.Agenda>) -> some View {
        Section("What I want to cover") {
            ForEach(agenda.items) { item in
                VStack(alignment: .leading) {
                    Toggle("Include topic", isOn: item.included)
                        .accessibilityIdentifier("visit.include." + item.wrappedValue.id)
                    TextField("Topic", text: item.text, axis: .vertical)
                        .autocorrectionDisabled()
                        .onChange(of: item.wrappedValue.text) { _, _ in item.source.wrappedValue = "patient" }
                    if !PatientVisit.Agenda.validText(item.wrappedValue.text) { Text("Enter 1–240 characters.") }
                }
            }.onDelete { agenda.wrappedValue.items.remove(atOffsets: $0) }
            if agenda.wrappedValue.items.count < 20 {
                TextField("A question for my care team", text: $question, axis: .vertical)
                    .autocorrectionDisabled().accessibilityIdentifier("visit.question")
                Button("Add question") {
                    agenda.wrappedValue.add(question)
                    question = ""
                }.disabled(!PatientVisit.Agenda.validText(question)).accessibilityIdentifier("visit.add")
                if question.utf16.count > 240 { Text("Shorten this question to 240 characters.") }
            } else { Text("Up to 20 topics. Swipe a topic to remove it.") }
        }
        Section {
            Text(store.saved?.shared_with_care_team == true ? "Shared with your care team" : "Private agenda")
            Toggle("Share with my care team", isOn: agenda.shared_with_care_team)
                .accessibilityIdentifier("visit.share")
            Button(agenda.wrappedValue.shared_with_care_team ? "Save and share included topics" : "Save private agenda") {
                Task { await store.save() }
            }
            .disabled(!agenda.wrappedValue.valid || !question.isEmpty)
            .accessibilityIdentifier("visit.save")
            if store.saved != agenda.wrappedValue { Text("Unsaved changes") }
        } footer: {
            Text("Changes apply when you save. Only included agenda topics are shared. Turning sharing off cannot recall copies already seen.")
        }
    }
}

// Draw selectable text directly to memory. Each page consumes only the characters that fit.
struct VisitPDF: FileDocument {
    static let readableContentTypes = [UTType.pdf]
    let data: Data
    init(configuration: ReadConfiguration) throws { throw CocoaError(.fileReadUnsupportedScheme) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }

    @MainActor init(_ visit: PatientVisit) throws {
        let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        let path = CGPath(rect: page.insetBy(dx: 48, dy: 72), transform: nil)
        let text = NSMutableAttributedString()
        func line(_ value: String, heading: Bool = false) {
            let style = NSMutableParagraphStyle()
            style.paragraphSpacing = 9
            style.lineSpacing = 3
            let font = heading ? UIFont.boldSystemFont(ofSize: 17) : UIFont.systemFont(ofSize: 12)
            text.append(NSAttributedString(string: value + "\n", attributes: [
                .font: font, .foregroundColor: UIColor.black, .paragraphStyle: style
            ]))
        }
        line("Summary · Last \(visit.summary.window_days) days", heading: true)
        for value in visit.summary.lines { line(value) }
        line("Questions and topics", heading: true)
        if visit.agenda.included.isEmpty { line("No topics included.") }
        for (index, topic) in visit.agenda.included.enumerated() { line("\(index + 1). \(topic)") }

        let framesetter = CTFramesetterCreateWithAttributedString(text)
        var offset = 0
        let bytes = UIGraphicsPDFRenderer(bounds: page).pdfData { renderer in
            var number = 0
            while offset < text.length {
                renderer.beginPage()
                number += 1
                let title = "COPE   /   Pre-visit story      ·      \(Date().formatted(date: .abbreviated, time: .omitted))      ·      Page \(number)"
                (title as NSString).draw(at: CGPoint(x: 48, y: 35), withAttributes: [
                    .font: UIFont.boldSystemFont(ofSize: 13), .foregroundColor: UIColor.black
                ])
                let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: offset, length: 0), path, nil)
                let length = CTFrameGetVisibleStringRange(frame).length
                guard length > 0 else { break }
                let cg = renderer.cgContext
                cg.saveGState()
                cg.textMatrix = .identity
                cg.translateBy(x: 0, y: page.height)
                cg.scaleBy(x: 1, y: -1)
                CTFrameDraw(frame, cg)
                cg.restoreGState()
                offset += length
            }
        }
        guard offset == text.length else { throw CocoaError(.fileWriteUnknown) }
        data = bytes
    }
}
