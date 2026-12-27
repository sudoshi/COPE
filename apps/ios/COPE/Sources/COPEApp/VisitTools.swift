import SwiftUI
import DesignSystem

extension ConsentRecord {
    static func activeTypes(_ records: [ConsentRecord], now: Date = .now) -> Set<PatientConsentType> {
        Set(Dictionary(grouping: records, by: \.rawType).values.compactMap { group in
            guard let latest = group.max(by: { $0.grantedAt < $1.grantedAt }),
                  latest.grantedAt <= now,
                  group.filter({ $0.grantedAt == latest.grantedAt }).allSatisfy({
                      $0.granted && $0.revokedAt == nil && ($0.expiresAt ?? .distantFuture) > now
                  }) else { return nil }
            return latest.type
        })
    }
}

struct FirstWeek: Codable {
    let started: Date
    var dismissed = Set<Int>()

    func day(at date: Date, zone: TimeZone) -> Int? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        guard let offset = calendar.dateComponents([.day], from: calendar.startOfDay(for: started),
                                                  to: calendar.startOfDay(for: date)).day,
              (0..<7).contains(offset), !dismissed.contains(offset + 1) else { return nil }
        return offset + 1
    }
}

extension DailyEntryDraftStore {
    private func weekURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("week-" + account.uuidString)
    }

    func beginWeek(account: UUID) throws {
        try secureStore.save(FirstWeek(started: Date()), to: weekURL(account))
    }

    func week(_ account: UUID) throws -> FirstWeek? {
        try secureStore.load(FirstWeek.self, from: weekURL(account), allowPlaintextMigration: false)
    }

    func dismissTip(_ day: Int, account: UUID) throws {
        guard var value = try week(account) else { return }
        value.dismissed.insert(day)
        try secureStore.save(value, to: weekURL(account))
    }
}

struct VisitTools: View {
    let api: APIClient
    let account: UUID
    let timezone: String
    let allowQuick: Bool
    let quick: () -> Void
    var onToolClosed: (() -> Void)? = nil
    @State private var week: FirstWeek?
    @State private var destination: Tool?
    @Environment(\.scenePhase) private var phase

    private enum Tool: String, Identifiable, CaseIterable {
        case journal, meds, assessments, visit
        var id: String { rawValue }
        var label: String {
            switch self {
            case .visit: "Prepare for a visit"
            case .assessments: "Weekly check-ins"
            case .meds: "Medications"
            case .journal: "Journal"
            }
        }
        var icon: String {
            switch self {
            case .visit: "list.clipboard"
            case .assessments: "checkmark.seal"
            case .meds: "pills"
            case .journal: "book.closed"
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            NoteForLater(account: account)
            TimelineView(.periodic(from: .now, by: 60)) { tick in
                if let day = week?.day(at: tick.date, zone: TimeZone(identifier: timezone) ?? .current),
                   day != 1 || allowQuick {
                    tip(day)
                }
            }
            Text("Your tools")
                .font(CopeFont.sectionTitle)
                .foregroundStyle(CopeColor.text)
                .accessibilityAddTraits(.isHeader)
            CopeCard {
                VStack(spacing: 0) {
                    ForEach(Tool.allCases) { tool in
                        if tool != .journal { Divider() }
                        Button {
                            destination = tool
                        } label: {
                            HStack {
                                Image(systemName: tool.icon)
                                    .foregroundStyle(CopeColor.primaryDark)
                                    .frame(width: 30)
                                    .accessibilityHidden(true)
                                Text(tool.label).font(CopeFont.bodyStrong).multilineTextAlignment(.leading)
                                Spacer()
                                Image(systemName: "chevron.forward").font(.footnote.bold()).accessibilityHidden(true)
                            }
                            .frame(minHeight: 50).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("today." + tool.rawValue)
                    }
                }
                .foregroundStyle(DesignSystem.CopeColor.ink)
            }
        }
        .task(id: phase) {
            if phase == .active { week = try? await DailyEntryDraftStore.shared.week(account) }
        }
        .sheet(item: $destination, onDismiss: { onToolClosed?() }) { tool in
            NavigationStack {
                Group {
                    switch tool {
                    case .visit: PatientPreVisitView(api: api)
                    case .assessments: AssessmentsView(apiClient: api)
                    case .meds: PatientMedicationsView(api: api, timezone: timezone)
                    case .journal: PatientJournalView(api: api, account: account, timezone: timezone)
                    }
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Done") { destination = nil }
                            .accessibilityIdentifier("tools.done")
                    }
                }
            }
        }
    }

    private func tip(_ day: Int) -> some View {
        let tips = [
            "Your first check-in can be short. You can add more detail later.",
            "In a Full check-in, you can note what was happening around a change in mood.",
            "The body map in a Full check-in lets you point to where you feel discomfort.",
            "What helped today? Write or dictate a private journal entry.",
            "You can record a taken or skipped dose and add a note about how you felt.",
            "Review your trends in Insights when you have enough check-ins.",
            "What would you like to discuss? Choose what to include in your visit agenda."
        ]
        return CopeCard {
            VStack(alignment: .leading, spacing: 8) {
                Text(tips[day - 1]).foregroundStyle(DesignSystem.CopeColor.ink)
                if day == 1 {
                    Button("Start Quick check-in") { dismiss(day); quick() }
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("week.quick")
                }
                Button("Dismiss tip") { dismiss(day) }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("week.dismiss")
            }
        }
    }

    private func dismiss(_ day: Int) {
        week?.dismissed.insert(day)
        Task { try? await DailyEntryDraftStore.shared.dismissTip(day, account: account) }
    }
}
