import SwiftUI
@preconcurrency import UserNotifications

struct RhythmReminderCard: View {
    let account: UUID
    let onAdjust: () -> Void
    @ObservedObject private var engine = RhythmReminders.shared

    var body: some View {
        if engine.taperedAccount == account {
            VStack(alignment: .leading, spacing: 10) {
                Text("We paused check-in reminders to give you some space.")
                Text("You can leave them paused or choose a different time.")
                Button("Adjust reminders", action: onAdjust)
                    .accessibilityIdentifier("reminders.adjust")
            }
            .padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
        }
    }
}

struct RhythmReminderSettings: View {
    let api: APIClient
    let account: UUID
    let timezone: String
    let split: Bool
    let pausedUntil: Date?
    @State private var options = RhythmOptions()
    @State private var busy = true
    @State private var loaded = false
    @State private var notice = ""
    @State private var tapered = false

    var body: some View {
        Section {
            if loaded {
                if tapered { Text("Check-in reminders are paused. Save with reminders on to resume.") }
                Toggle("Check-in reminders", isOn: $options.daily)
                    .copeSwitch()
                    .accessibilityIdentifier("reminders.checkin")
                if options.daily {
                    if split { hour("Morning", $options.morning, 0..<12) }
                    hour(split ? "Evening" : "Daily time", $options.evening, split ? 12..<24 : 0..<24)
                }
                Toggle("Medication reminder", isOn: $options.medication)
                    .copeSwitch()
                    .accessibilityIdentifier("reminders.medication")
                if options.medication { hour("Medication time", $options.medicine) }
                Stepper("At most \(options.cap) per day", value: $options.cap, in: 1...3)
                    .accessibilityIdentifier("reminders.cap")
                hour("Quiet from", $options.quietStart)
                hour("Quiet until", $options.quietEnd)
                if let warning = options.validation(split: split) { Text(warning) }
                if options.cap < (options.daily ? (split ? 2 : 1) : 0) + (options.medication ? 1 : 0) {
                    Text("Your limit gives priority to the medication reminder, then the earliest check-in.")
                }
                Button("Save reminders") { Task { await save() } }
                    .disabled(options.validation(split: split) != nil)
                    .accessibilityIdentifier("reminders.save")
            }
            if busy { ProgressView() }
            if !notice.isEmpty { Text(notice) }
        } header: {
            Text("Reminders on this iPhone")
        } footer: {
            Text("Times use \(timezone). Alerts use neutral wording. Five unanswered check-in alerts pause these prompts. Open COPE every few weeks to refresh the schedule.")
        }
        .disabled(busy)
        .task {
            do {
                let state = try await DailyEntryDraftStore.shared.reminderState(account) ?? RhythmSchedule()
                options = state.options
                tapered = state.tapered
                if tapered { options.daily = false }
                loaded = true
            } catch { notice = "Couldn’t open reminders. Unlock this iPhone and try again." }
            busy = false
        }
    }

    private func hour(_ label: String, _ value: Binding<Int>, _ range: Range<Int> = 0..<24) -> some View {
        Picker(label, selection: value) {
            ForEach(range, id: \.self) { hour in Text(String(format: "%02d:00", hour)).tag(hour) }
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        notice = ""
        if options.daily || options.medication {
            guard (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert])) == true else {
                notice = "Enable notifications in Settings to receive reminders."
                return
            }
        }
        notice = await RhythmReminders.shared.apply(api: api, account: account, timezone: timezone, split: split,
                                                    pausedUntil: pausedUntil, options: options) ?? ""
        tapered = RhythmReminders.shared.taperedAccount == account
    }
}
