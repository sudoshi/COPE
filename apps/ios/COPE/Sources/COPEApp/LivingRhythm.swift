import SwiftUI
import FeatureToday
import DesignSystem

enum RhythmEvent: String, Encodable, Sendable {
    case checkInCompleted = "check_in_completed"
    case heavyDayCompleted = "heavy_day_completed"
    case badDayReturned = "bad_day_returned"
    case preVisitShared = "pre_visit_shared"
    case microSanctuaryUsed = "micro_sanctuary_used"
    case reminderMuted = "reminder_muted"
    case reminderAutoTapered = "reminder_auto_tapered"
}

struct RhythmMetric: Encodable {
    let event_type: RhythmEvent
    let check_in_mode: CheckInMode?
    let duration_ms: Int?
    init(_ event: RhythmEvent, mode: CheckInMode? = nil, durationMS: Int? = nil) {
        event_type = event
        check_in_mode = mode
        duration_ms = durationMS.map { min(max($0, 0), 600_000) }
    }
}

extension APIClient {
    func recordEvent(_ event: RhythmEvent, mode: CheckInMode? = nil, durationMS: Int? = nil) async {
        struct Receipt: Decodable { let recorded: Bool }
        guard let data = try? JSONEncoder().encode(RhythmMetric(event, mode: mode, durationMS: durationMS)) else { return }
        _ = try? await liveRequest(path: "/api/v1/metrics/stickiness/event", method: "POST", body: data, as: Receipt.self)
    }
}

extension TrackingProfile {
    var pausedUntil: Date? {
        guard let raw = remindersPausedUntil else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions.insert(.withFractionalSeconds)
        return f.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
    }

    enum RhythmChange {
        case split(Bool), pause(Date?)
        func data(revision: Int) throws -> Data {
            var patch: [String: Any] = ["base_revision": revision]
            switch self {
            case .split(let enabled): patch["am_pm_split_enabled"] = enabled
            case .pause(let date):
                if let date { patch["reminders_paused_until"] = ISO8601DateFormatter().string(from: date) }
                else { patch["reminders_paused_until"] = NSNull() }
            }
            return try JSONSerialization.data(withJSONObject: ["tracking_profile": patch])
        }
    }
}

struct RhythmSnapshot: Equatable {
    var days = Array(repeating: false, count: 14)
    var returning = false
    var afterLowMood = false
    var highAnxiety = false
    var lowMood = false
    var protectSleep = false
    var count: Int { days.filter { $0 }.count }

    init?(report: PatientInsights, now: Date, zone: TimeZone, bipolar: Bool, lastCheckin: String?) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let today = calendar.startOfDay(for: now)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        func age(_ date: Date) -> Int {
            calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: today).day ?? -1
        }
        var records: [Int: PatientInsights.Row] = [:]
        for row in report.mood_trend {
            guard let date = formatter.date(from: String(row.entry_date.prefix(10))) else { return nil }
            let offset = age(date)
            guard offset >= 0, records[offset] == nil else { return nil }
            records[offset] = row
            if offset < 14 { days[13 - offset] = true }
        }
        guard report.summary.check_in_days == records.count else { return nil }
        if let previous = records.keys.filter({ $0 > 0 }).min() {
            returning = previous >= 4 // three whole calendar days away
            afterLowMood = (records[previous]?.mood ?? 10) <= 3
        } else if let lastCheckin {
            // Entry dates are patient-local civil days. Profile timestamps are instants
            // and may cross midnight when converted from UTC to the patient's zone.
            let date = lastCheckin.count == 10
                ? formatter.date(from: lastCheckin)
                : (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(lastCheckin))
                    ?? (try? Date.ISO8601FormatStyle().parse(lastCheckin))
            if let date { returning = age(date) >= 4 }
        }
        let current = records[0]
        highAnxiety = (current?.anxiety_score ?? 0) >= 7
        lowMood = (current?.mood ?? 10) <= 3 || (current?.anhedonia_score ?? 0) >= 7
        let nights = (1...14).compactMap { records[$0]?.sleep_minutes }.filter { (0...1440).contains($0) }.sorted()
        if let sleep = current?.sleep_minutes, (0...1440).contains(sleep), !nights.isEmpty {
            let median = Double(nights[(nights.count - 1)/2] + nights[nights.count/2]) / 2
            protectSleep = median - Double(sleep) >= 120
        }
        if bipolar && (current?.mania_score ?? 0) >= 7 { protectSleep = true }
    }
}

extension DailyEntryDraftStore {
    func claimReturn(_ day: String, account: UUID) throws -> Bool {
        let url = try storageDirectory().appendingPathComponent("return-" + account.uuidString)
        guard try secureStore.load(String.self, from: url, allowPlaintextMigration: false) != day else { return false }
        try secureStore.save(day, to: url)
        return true
    }
}

struct RhythmRibbon: View {
    private typealias Palette = DesignSystem.CopeColor
    let snapshot: RhythmSnapshot?
    let pausedUntil: Date?
    let adjust: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            if let snapshot {
                Text("Last 14 days").copeSectionLabel(Palette.brandInk)
                Text(snapshot.count == 0 ? "Start whenever you’re ready." :
                    snapshot.count == 1 ? "One day recorded" : "\(snapshot.count) days recorded")
                    .font(CopeFont.sectionTitle).accessibilityIdentifier("rhythm.count")
                if snapshot.count > 0 {
                    HStack(spacing: 5) {
                        ForEach(snapshot.days.indices, id: \.self) { index in
                            Capsule()
                                .fill(snapshot.days[index] ? Palette.brandInk : Palette.line)
                                .frame(maxWidth: 18)
                                .frame(height: snapshot.days[index] ? 12 : 3)
                        }
                    }.accessibilityHidden(true)
                }
                Text("Use COPE when it helps. There’s nothing to make up.").font(CopeFont.callout)
            } else {
                Text("Your 14-day rhythm is unavailable right now.").font(.footnote)
            }
            Button {
                adjust()
            } label: {
                if let date = pausedUntil, date > .now {
                    Text("Taking a breather until \(date.formatted(date: .abbreviated, time: .shortened))")
                } else { Text("Adjust or pause reminders") }
            }.font(CopeFont.bodyStrong).foregroundStyle(Palette.brandInk)
                .frame(minHeight: 44).accessibilityIdentifier("rhythm.settings")
        }
        .foregroundStyle(DesignSystem.CopeColor.ink)
        .frame(maxWidth: .infinity, alignment: .leading)
        .copeCard(padding: 14)
    }
}
