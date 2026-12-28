import SwiftUI

struct TrackingSettings: View {
    @EnvironmentObject private var session: SessionViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var full = false
    @State private var optIn = false
    @State private var busy = false
    @State private var conflict = false
    @State private var failed = false
    private var profile: TrackingProfile? { session.profile?.trackingProfile }

    var body: some View {
        NavigationStack {
            Form {
                if let profile {
                    Section {
                        Toggle("Start with Full check-in", isOn: $full)
                            .copeSwitch()
                            .accessibilityIdentifier("tracking.default")
                    } footer: {
                        Text("Quick is a shorter check-in. You can always choose Heavy Day.")
                    }
                    Section {
                        if profile.bipolarPoleSource == "care_plan" {
                            Text("Your care plan includes elevated energy tracking.")
                        } else {
                            Toggle("Track elevated energy", isOn: $optIn)
                                .copeSwitch()
                        }
                    } footer: {
                        Text("This adds a separate rating for feeling wired or unusually energized.")
                    }
                    if conflict {
                        Text("Preferences changed elsewhere. We loaded the latest settings. Review and try again.")
                            .accessibilityIdentifier("tracking.conflict")
                    }
                    if failed { Text("Couldn’t update preferences. Reconnect and try again.") }
                    Button("Save preferences") { Task { await save(profile) } }
                        .accessibilityIdentifier("tracking.save")
                        .disabled(full == (profile.checkInModeDefault == "full") && optIn == profile.bipolarPoleOptIn)

                    Section {
                        Toggle("Split morning sleep & evening mood", isOn: Binding(
                            get: { profile.amPmSplitEnabled },
                            set: { value in Task { await applyRhythm(.split(value), revision: profile.revision) } }
                        ))
                        .copeSwitch()
                        .accessibilityIdentifier("tracking.split")
                    } footer: {
                        Text("Log sleep in the morning and mood later in the day without replacing earlier answers.")
                    }

                    Section {
                        if let until = profile.pausedUntil, until > .now {
                            Text("Taking a breather until \(until.formatted(date: .abbreviated, time: .shortened))")
                            Button("Resume reminders") {
                                Task { await applyRhythm(.pause(nil), revision: profile.revision) }
                            }
                            .accessibilityIdentifier("tracking.pause.clear")
                        } else {
                            Button("Pause reminders for 3 days") {
                                let until = Date().addingTimeInterval(3 * 24 * 3600)
                                Task { await applyRhythm(.pause(until), revision: profile.revision) }
                            }
                            .accessibilityIdentifier("tracking.pause.3d")
                            Button("Pause reminders for 7 days") {
                                let until = Date().addingTimeInterval(7 * 24 * 3600)
                                Task { await applyRhythm(.pause(until), revision: profile.revision) }
                            }
                            .accessibilityIdentifier("tracking.pause.7d")
                        }
                    } header: {
                        Text("Take a breather")
                    } footer: {
                        Text("Pausing gives you space without losing any of your history.")
                    }

                    if let patient = session.profile, let account = UUID(uuidString: patient.id) {
                        RhythmReminderSettings(
                            api: session.apiClient,
                            account: account,
                            timezone: patient.timezone,
                            split: profile.amPmSplitEnabled,
                            pausedUntil: profile.pausedUntil
                        )
                        HealthConnectionsView(
                            api: session.apiClient,
                            account: account,
                            timezone: patient.timezone
                        )
                    }
                } else {
                    Text("Check-in preferences are unavailable. Quick check-in is still available.")
                }
            }
            .disabled(busy)
            .navigationTitle("Check-in preferences")
            .toolbar { Button("Cancel") { dismiss() }.disabled(busy) }
            .interactiveDismissDisabled(busy)
            .onAppear { reset() }
        }
    }

    private func reset() {
        full = profile?.checkInModeDefault == "full"
        optIn = profile?.bipolarPoleOptIn == true
    }

    private func applyRhythm(_ change: TrackingProfile.RhythmChange, revision: Int) async {
        guard !busy else { return }
        busy = true
        failed = false
        conflict = false
        defer { busy = false }
        do {
            try await session.saveRhythm(change, revision: revision)
            if let patient = session.profile, let account = UUID(uuidString: patient.id),
               let updated = patient.trackingProfile {
                _ = await RhythmReminders.shared.apply(
                    api: session.apiClient,
                    account: account,
                    timezone: patient.timezone,
                    split: updated.amPmSplitEnabled,
                    pausedUntil: updated.pausedUntil,
                    completed: nil,
                    morning: nil
                )
            }
        } catch APIClientError.revisionConflict {
            do {
                try await session.refreshProfile()
                reset()
                conflict = true
            } catch { failed = true }
        } catch { failed = true }
    }

    private func save(_ baseline: TrackingProfile) async {
        guard !busy else { return }
        busy = true
        failed = false
        conflict = false
        defer { busy = false }
        do {
            try await session.saveTracking(optIn: optIn, full: full, revision: baseline.revision)
            dismiss()
        } catch APIClientError.revisionConflict {
            do {
                try await session.refreshProfile()
                reset()
                conflict = true
            } catch { failed = true }
        } catch { failed = true }
    }
}

struct CheckInReview: View {
    @ObservedObject var store: PatientHomeStore
    @Environment(\.dismiss) private var dismiss
    @State private var latest: DailyEntrySummary?
    @State private var loaded = false
    @State private var failed = false
    @State private var busy = false
    @State private var confirmDiscard = false

    var body: some View {
        NavigationStack {
            Form {
                if let pending = store.pending {
                    Text("A check-in for \(pending.entryDate) is saved on this iPhone.")
                    if loaded {
                        if let latest {
                            Text("Server revision \(latest.revision ?? 0) · \(latest.isSubmitted ? "Submitted" : "Draft")")
                            if let mood = latest.mood { Text("Server mood · \(mood)/10") }
                            if let mood = pending.moodScore { Text("This iPhone · mood \(mood)/10") }
                        }
                        Text("Reviewing keeps your local answers. Saving them later can replace answers on the server.")
                        Button("Review my answers") { resolve(true) }
                    }
                    if failed {
                        Text("Unable to reconcile this entry. Your local copy is still saved.")
                        Button("Retry") { Task { await fetch() } }
                    } else if !loaded { ProgressView("Checking for updates") }
                    if loaded || failed {
                        Button("Discard local copy", role: .destructive) { confirmDiscard = true }
                    }
                }
            }
            .disabled(busy)
            .navigationTitle("Review check-in")
            .toolbar { Button("Close") { dismiss() }.disabled(busy) }
            .confirmationDialog("Delete the answers on this iPhone?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                Button("Discard local copy", role: .destructive) { resolve(false) }
            } message: {
                Text("This stops retries and removes this iPhone’s copy. It won’t recall answers already sent.")
            }
            .task { await fetch() }
        }
    }

    private func fetch() async {
        failed = false
        do { latest = try await store.latestForReview(); loaded = true }
        catch { failed = true }
    }

    private func resolve(_ keep: Bool) {
        busy = true
        Task {
            defer { busy = false }
            do { try await store.resolve(latest: latest, keepMine: keep); dismiss() }
            catch { failed = true }
        }
    }
}
