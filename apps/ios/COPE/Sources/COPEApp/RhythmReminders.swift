import Foundation
import Combine
@preconcurrency import UserNotifications

struct RhythmOptions: Codable, Equatable {
    var daily = false
    var medication = false
    var morning = 9
    var evening = 19
    var medicine = 12
    var quietStart = 22
    var quietEnd = 8
    var cap = 2

    func allows(_ hour: Int) -> Bool {
        guard quietStart != quietEnd else { return false }
        return quietStart > quietEnd ? (quietEnd..<quietStart).contains(hour)
            : hour < quietStart || hour >= quietEnd
    }

    func validation(split: Bool) -> String? {
        if quietStart == quietEnd { return "Choose different start and end times for quiet hours." }
        if daily && split && evening - morning < 4 { return "Choose check-ins at least four hours apart." }
        let hours = (daily ? (split ? [morning, evening] : [evening]) : []) + (medication ? [medicine] : [])
        if hours.contains(where: { !allows($0) }) { return "Choose times outside quiet hours." }
        if Set(hours).count != hours.count { return "Choose a separate time for each reminder." }
        return nil
    }
}

struct RhythmMoment: Codable, Equatable {
    static let prefix = "moment."
    var id = prefix + UUID().uuidString
    let date: Date
    let medication: Bool
    var opened = false

    func request(zone: TimeZone) -> UNNotificationRequest {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.calendar, .timeZone, .year, .month, .day, .hour, .minute], from: date)
        let content = UNMutableNotificationContent()
        content.title = "COPE"
        content.body = "A quiet moment for you, whenever you’re ready."
        content.categoryIdentifier = "COPE_MOMENT"
        return UNNotificationRequest(identifier: id, content: content,
            trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false))
    }
}

struct RhythmSchedule: Codable {
    var options = RhythmOptions()
    var planned: [RhythmMoment] = []
    var recent: [RhythmMoment] = []
    var ignored = 0
    var tapered = false
    var lastCompletion: Date?
    var syncNeeded = false

    // Only a finite number of check-in requests ever exist, even if COPE is not
    // launched again. iOS has no delivery callback for a dismissed local alert.
    mutating func reconcile(now: Date, zone: TimeZone, opened: Set<String>, complete: Bool,
                            morningComplete: Bool, authorized: Bool) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let due = planned.filter { $0.date <= now }
        recent += due
        planned.removeAll()
        recent.removeAll { now.timeIntervalSince($0.date) > 48 * 3600 }
        guard authorized else { return }
        for event in due where !event.medication { ignored = min(5, ignored + 1) }
        if let latest = recent.lastIndex(where: { !$0.medication && !$0.opened && opened.contains($0.id) }) {
            for index in recent.indices where opened.contains(recent[index].id) { recent[index].opened = true }
            ignored = recent.suffix(from: latest + 1).filter { !$0.medication }.count
        }
        if complete || (morningComplete && !(lastCompletion.map { calendar.isDate($0, inSameDayAs: now) } ?? false)) {
            ignored = 0
            lastCompletion = now
        }
        if ignored >= 5 { tapered = true }
    }

    func next(now: Date, zone: TimeZone, split: Bool, pausedUntil: Date?,
              complete: Bool, morningComplete: Bool) -> [RhythmMoment] {
        // While taking a breather, do not schedule any local prompts at all.
        if let pausedUntil, pausedUntil > now { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let start = calendar.startOfDay(for: now)
        var result: [RhythmMoment] = []
        var lastCheck = recent.last(where: { !$0.medication })?.date
        var remaining = tapered ? 0 : max(0, 5 - ignored)
        for offset in 0..<28 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: start) else { continue }
            let sent = recent.filter { calendar.isDate($0.date, inSameDayAs: day) }
            var room = min(options.cap, 3) - sent.count
            // Reserve a slot for an enabled medication prompt before filling the cap.
            var times: [(Int, Bool)] = options.medication && !sent.contains(where: \.medication) ? [(options.medicine, true)] : []
            if options.daily && !(offset == 0 && complete) {
                if split && !(offset == 0 && morningComplete) { times.append((options.morning, false)) }
                times.append((options.evening, false))
            }
            for (hour, med) in times where room > 0 && options.allows(hour) {
                guard let date = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day, matchingPolicy: .strict),
                      calendar.isDate(date, inSameDayAs: day), date > now,
                      date >= (pausedUntil ?? .distantPast), !result.contains(where: { $0.date == date }) else { continue }
                if !med {
                    guard remaining > 0, date.timeIntervalSince(lastCheck ?? .distantPast) >= 4 * 3600 else { continue }
                    remaining -= 1
                    lastCheck = date
                }
                result.append(RhythmMoment(date: date, medication: med))
                room -= 1
            }
        }
        return result.sorted { $0.date < $1.date }
    }
}

extension DailyEntryDraftStore {
    private func reminderURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("moments-" + account.uuidString)
    }

    func reminderState(_ account: UUID) throws -> RhythmSchedule? {
        try secureStore.load(RhythmSchedule.self, from: reminderURL(account), allowPlaintextMigration: false)
    }

    func saveReminderState(_ state: RhythmSchedule, account: UUID) throws {
        try secureStore.save(state, to: reminderURL(account))
    }
}

@MainActor
final class RhythmReminders: ObservableObject {
    static let shared = RhythmReminders()
    @Published private(set) var taperedAccount: UUID?
    private var taps = Set<String>()
    private var owner: UUID?
    private var finished = false
    private var slept = false
    private var day: Date?
    private var tail: Task<String?, Never>?
    private var generation = UUID()

    static func opened(identifier: String) async {
        if identifier.hasPrefix(RhythmMoment.prefix) { shared.taps.insert(identifier) }
    }

    static func refresh(api: APIClient, account: UUID, timezone: String, split: Bool, pausedUntil: Date?,
                        completedToday: Bool, completedAM: Bool = false) async {
        _ = await shared.apply(api: api, account: account, timezone: timezone, split: split,
                               pausedUntil: pausedUntil, completed: completedToday, morning: completedAM)
    }

    static func clear() async {
        shared.generation = UUID()
        shared.owner = nil
        shared.day = nil
        shared.taps.removeAll()
        shared.taperedAccount = nil
        let previous = shared.tail
        let cleanup = Task<String?, Never> {
            _ = await previous?.value
            await cancel(includeDelivered: true)
            return nil
        }
        shared.tail = cleanup
        _ = await cleanup.value
    }

    private static func cancel(includeDelivered: Bool) async {
        let center = UNUserNotificationCenter.current()
        let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(RhythmMoment.prefix) }
        center.removePendingNotificationRequests(withIdentifiers: ids)
        if includeDelivered {
            let delivered = await center.deliveredNotifications().map(\.request.identifier).filter { $0.hasPrefix(RhythmMoment.prefix) }
            center.removeDeliveredNotifications(withIdentifiers: delivered)
        }
    }

    func apply(api: APIClient, account: UUID, timezone: String, split: Bool, pausedUntil: Date?,
               completed: Bool? = nil, morning: Bool? = nil, options: RhythmOptions? = nil) async -> String? {
        let previous = tail
        let token = generation
        let work = Task<String?, Never> {
            _ = await previous?.value
            guard generation == token else { return nil }
            let switched = owner != nil && owner != account
            if switched {
                taps.removeAll()
                taperedAccount = nil
                day = nil
                await Self.cancel(includeDelivered: true)
            }
            owner = account
            do {
                let disk = DailyEntryDraftStore.shared
                var state = try await disk.reminderState(account) ?? RhythmSchedule()
                if options == nil && state.planned.isEmpty && !state.options.daily && !state.options.medication && !state.syncNeeded { return nil }
                guard let zone = TimeZone(identifier: timezone) else {
                    await Self.cancel(includeDelivered: false)
                    return "Check your account time zone before scheduling reminders."
                }
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = zone
                let now = Date()
                if day != calendar.startOfDay(for: now) {
                    finished = false
                    slept = false
                    day = calendar.startOfDay(for: now)
                }
                finished = completed ?? finished
                slept = morning ?? slept
                let center = UNUserNotificationCenter.current()
                let auth = await center.notificationSettings().authorizationStatus
                let authorized = auth == .authorized || auth == .provisional || auth == .ephemeral
                let isPaused = pausedUntil.map { $0 > now } ?? false
                let wasTapered = state.tapered
                if !isPaused {
                    state.reconcile(now: now, zone: zone, opened: taps, complete: finished, morningComplete: slept, authorized: authorized)
                } else {
                    state.planned.removeAll()
                }
                taps.removeAll()
                let muted = state.options.daily && options?.daily == false
                if let options {
                    state.options = options
                    state.syncNeeded = true
                    state.ignored = 0
                    state.tapered = false
                }
                let autoTaper = !wasTapered && state.tapered
                if autoTaper { state.syncNeeded = true }
                if authorized {
                    state.planned = state.next(now: now, zone: zone, split: split, pausedUntil: pausedUntil,
                                               complete: finished, morningComplete: slept)
                }
                guard token == generation else { return nil }
                await Self.cancel(includeDelivered: isPaused || (options != nil && !state.options.daily && !state.options.medication))
                try await disk.saveReminderState(state, account: account)
                taperedAccount = state.tapered ? account : nil
                for event in state.planned {
                    guard generation == token else { return nil }
                    try await center.add(event.request(zone: zone))
                }
                if muted { Task { await api.recordEvent(.reminderMuted) } }
                if autoTaper { Task { await api.recordEvent(.reminderAutoTapered) } }
                if state.syncNeeded {
                    let update = NotificationPreferenceUpdate(
                        dailyReminderEnabled: state.options.daily && !state.tapered,
                        dailyReminderTime: String(format: "%02d:00", state.options.evening),
                        medicationReminderEnabled: state.options.medication,
                        streakNotifications: false, appointmentReminders: nil, pushToken: nil)
                    do {
                        _ = try await api.updateNotificationPreferences(update)
                        guard generation == token else { return nil }
                        state.syncNeeded = false
                        try await disk.saveReminderState(state, account: account)
                    } catch {
                        return "Saved on this iPhone. Account sync is pending."
                    }
                }
                return "Reminder settings saved."
            } catch {
                await Self.cancel(includeDelivered: false)
                return "Couldn’t schedule reminders. Unlock this iPhone and retry."
            }
        }
        tail = work
        return await work.value
    }
}
