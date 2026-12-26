import SwiftUI
import Network
import FeatureToday
import SwiftPieces

@MainActor
final class PatientHomeStore: ObservableObject {
    @Published private(set) var today: TodayModel
    @Published private(set) var transaction: PendingCheckIn?
    var pending: DailyEntryDraft? { transaction?.draft }
    @Published private(set) var requiresReview = false
    @Published private(set) var upgrade = false
    @Published private(set) var completedToday = false
    @Published private(set) var completedAM = false
    @Published private(set) var triggerOptions: [String: String] = [:]
    private var version: (day: String, revision: Int)?
    private let zone: TimeZone
    var formOpen = false
    private var todayDate: String { Self.todayString(in: zone) }
    @Published private(set) var ready = false
    @Published private(set) var unavailable = false
    @Published private(set) var submitting = false
    let profile: ProfileModel
    private let account: UUID?
    private let api: any DailyEntryAPIProviding
    private let drafts: DailyEntryDraftStore

    init(apiClient: any DailyEntryAPIProviding, patient: PatientProfileSummary,
         drafts: DailyEntryDraftStore = .shared) {
        api = apiClient
        zone = TimeZone(identifier: patient.timezone) ?? .current
        account = UUID(uuidString: patient.id)
        self.drafts = drafts
        today = TodayModel(greeting: "Today", name: patient.displayName,
                           heroLabel: "Daily check-in", heroQuestion: "How are you feeling today?",
                           heroSubtitle: "Take a moment to check in.", streakDays: patient.trackingStreak,
                           streakDetail: patient.trackingStreak == 1 ? "day" : "days",
                           weekMoods: [], tasks: [])
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        profile = ProfileModel(name: patient.displayName, org: "", privacyBody: "",
                               faceIDEnabled: false, versionFooter: "COPE \(version) (\(build))")
    }


    func load() async {
        guard !submitting, !ready else { return }
        unavailable = false
        do {
            guard let account else { throw APIClientError.invalidIdentifier }
            transaction = try await drafts.transaction(for: account)
        } catch {
            unavailable = true
            return
        }
        if let transaction {
            showPending(transaction)
        } else {
            do {
                if let entry = try await api.todayDailyEntry() {
                    applyServerToday(entry)
                }
            } catch {
                today.heroSubtitle = "Today’s status is unavailable. You can still save on this iPhone."
            }
        }
        ready = true
    }

    func refreshTodayVersion() async {
        guard ready, !submitting, transaction == nil else { return }
        if let entry = try? await api.todayDailyEntry() {
            applyServerToday(entry)
        }
    }

    private func applyServerToday(_ entry: DailyEntrySummary) {
        version = (entry.entryDate, entry.revision ?? 0)
        if entry.entryDate == todayDate {
            let dayDone = entry.isSubmitted && (entry.mood != nil || entry.checkInMode == "heavy_day")
            completedToday = dayDone
            completedAM = entry.sleepHours != nil || dayDone
        }
        if entry.isSubmitted {
            showConfirmed(day: entry.entryDate, mood: entry.mood, mode: entry.checkInMode)
        }
    }

    func loadTriggers() async {
        guard let client = api as? APIClient, let options = try? await client.triggerCatalogue() else { return }
        triggerOptions = Dictionary(options.map { ($0.id.uuidString, $0.name) }, uniquingKeysWith: { a, _ in a })
    }

    private func showPending(_ item: PendingCheckIn) {
        transaction = item
        requiresReview = item.needsReview
        today.heroQuestion = item.needsReview ? "Review your check-in" : "Resume your check-in"
        today.heroLabel = "Saved on this iPhone"
        today.heroSubtitle = item.needsReview
            ? "Check the entry for \(item.draft.entryDate) before sending."
            : "Delivery unconfirmed for \(item.draft.entryDate). Retry or reconnect with COPE open."
    }

    private func showConfirmed(day: String, mood: Int?, mode: String?) {
        upgrade = mode == "heavy_day" && day == todayDate
        today.heroLabel = "Synced · \(day)"
        today.heroQuestion = "Check-in submitted"
        if upgrade {
            today.heroSubtitle = "Today was heavy. Add more detail whenever you’re ready."
        } else {
            let prefix = mode == "full" ? "Full check-in. " : ""
            today.heroSubtitle = prefix + (mood.map { "Mood \($0)/10. " } ?? "") + "Begin again for today."
        }
    }

    func submitCheckIn(_ result: CheckInResult) async throws {
        guard ready, !submitting, let account else { throw APIClientError.unconfirmedDailyEntry }
        guard !requiresReview else { throw CheckInSyncError.conflict }
        submitting = true
        defer { submitting = false }
        let day = pending?.entryDate ?? todayDate
        var item: PendingCheckIn
        if let existing = transaction, existing.draft.checkIn == result,
           existing.draft.clientMutationId != nil {
            item = existing
        } else {
            let revision = transaction?.savedRevision ?? pending?.baseRevision ??
                (version?.day == day ? version?.revision : nil) ?? 0
            item = PendingCheckIn(draft: try .make(result, day: day, revision: revision))
        }
        item.needsReview = false
        do { try await drafts.write(item, for: account) }
        catch { throw CheckInSyncError.storage }
        showPending(item)
        try await deliver(item, account: account)
    }

    func replay() async {
        guard ready, !submitting, !formOpen, let item = transaction, !item.needsReview,
              item.draft.clientMutationId != nil, let account else { return }
        submitting = true
        defer { submitting = false }
        try? await deliver(item, account: account)
    }

    private func deliver(_ queued: PendingCheckIn, account: UUID) async throws {
        var item = queued
        do {
            if item.savedID == nil {
                let saved: DailyEntryWriteResult
                do {
                    saved = try await api.saveDailyEntry(item.draft)
                } catch APIClientError.revisionConflict where item.draft.baseRevision == 0 {
                    // Writing a journal entry before checking in creates an unsubmitted
                    // daily_entries stub (revision >= 1, no mood/sleep/core_complete).
                    // Rebase cleanly onto that stub instead of showing a false 409 conflict.
                    if let latest = try? await api.dailyEntry(on: item.draft.entryDate),
                       latest.entryDate == item.draft.entryDate,
                       !latest.isSubmitted,
                       latest.mood == nil,
                       latest.sleepHours == nil,
                       latest.coreComplete != true,
                       latest.journalComplete == true,
                       let serverRevision = latest.revision,
                       serverRevision >= 1 {
                        item.draft.baseRevision = serverRevision
                        try await drafts.write(item, for: account)
                        transaction = item
                        saved = try await api.saveDailyEntry(item.draft)
                    } else {
                        throw APIClientError.revisionConflict
                    }
                }
                guard saved.entryDate == item.draft.entryDate else { throw APIClientError.unconfirmedDailyEntry }
                item.savedID = saved.id
                item.savedRevision = saved.revision
                try await drafts.write(item, for: account)
                transaction = item
            }
            guard let id = item.savedID else { throw APIClientError.unconfirmedDailyEntry }
            let ack = try await api.submitDailyEntry(id: id, clientMutationId: item.submitID,
                                                     baseRevision: item.savedRevision)
            guard ack.submittedAt != nil, ack.id.lowercased() == id.lowercased() else {
                throw APIClientError.unconfirmedDailyEntry
            }
            try await drafts.write(nil, for: account)
            transaction = nil
            version = (item.draft.entryDate, ack.revision ?? item.savedRevision ?? 0)
            if item.draft.entryDate == todayDate {
                let dayDone = item.draft.moodScore != nil || item.draft.checkInMode == "heavy_day"
                completedToday = completedToday || dayDone
                completedAM = completedAM || item.draft.sleepHours != nil || dayDone
            }
            showConfirmed(day: item.draft.entryDate, mood: item.draft.moodScore, mode: item.draft.checkInMode)
        } catch APIClientError.revisionConflict {
            item.needsReview = true
            showPending(item)
            try await drafts.write(item, for: account)
            throw CheckInSyncError.conflict
        } catch {
            throw CheckInSyncError.queued
        }
    }

    func latestForReview() async throws -> DailyEntrySummary? {
        guard let pending, requiresReview else { throw APIClientError.unconfirmedDailyEntry }
        return try await api.dailyEntry(on: pending.entryDate)
    }

    // Explicit choice only. Rebase never submits. Another intervening change will conflict again.
    func resolve(latest: DailyEntrySummary?, keepMine: Bool) async throws {
        guard requiresReview, let pending, let account, !submitting,
              latest == nil || (latest?.entryDate == pending.entryDate && latest?.revision != nil)
        else { throw APIClientError.unconfirmedDailyEntry }
        if keepMine {
            let draft = try DailyEntryDraft.make(pending.checkIn, day: pending.entryDate, revision: latest?.revision ?? 0)
            let reviewed = PendingCheckIn(draft: draft, needsReview: true)
            try await drafts.write(reviewed, for: account)
            transaction = reviewed
            requiresReview = false
            today.heroQuestion = "Review your answers"
            today.heroSubtitle = "Open your check-in and save to confirm changes."
        } else {
            try await drafts.write(nil, for: account)
            transaction = nil
            requiresReview = false
            ready = false
            version = nil
            upgrade = false
            today.heroLabel = "Daily check-in"
            today.heroQuestion = "How are you feeling today?"
            today.heroSubtitle = "Take a moment to check in."
            await load()
        }
    }

    static func todayString(in zone: TimeZone = .current, at date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}

struct AuthenticatedHomeView: View {
    @EnvironmentObject private var session: SessionViewModel
    @StateObject private var store: PatientHomeStore
    @StateObject private var plan: PersonalPlanStore
    @ObservedObject private var quickLog = QuickLogRouter.shared
    @State private var trustPresented = false
    @State private var privacyPresented = false
    @State private var trackingPresented = false
    @State private var reviewing = false
    @State private var rhythmSnapshot: RhythmSnapshot?
    @Environment(\.scenePhase) private var phase

    private var tracking: TrackingProfile? { session.profile?.trackingProfile }

    private func preferredPeriod(for timezone: String) -> CheckInPeriod {
        guard tracking?.amPmSplitEnabled == true else { return .day }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: timezone) ?? .current
        let hour = cal.component(.hour, from: Date())
        return hour < 12 ? .am : .pm
    }

    init(apiClient: APIClient, patient: PatientProfileSummary) {
        _plan = StateObject(wrappedValue: PersonalPlanStore(api: apiClient, account: UUID(uuidString: patient.id)))
        _store = StateObject(wrappedValue: PatientHomeStore(apiClient: apiClient, patient: patient))
    }

    var body: some View {
        Group {
            if store.ready, let patient = session.profile, let account = UUID(uuidString: patient.id) {
                let api = session.apiClient
                MainShellView(today: store.today, profile: store.profile, pending: store.pending?.checkIn,
                              defaultMode: store.upgrade || tracking?.checkInModeDefault == "full" ? .full : .quick,
                              bipolarEnabled: tracking?.bipolarPoleEnabled == true,
                              triggerOptions: store.triggerOptions,
                              preferredPeriod: preferredPeriod(for: patient.timezone),
                              quickRequest: quickLog.pending,
                              consumeQuick: { quickLog.consume() },
                              rhythm: {
                                  AnyView(
                                      VStack(alignment: .leading, spacing: 14) {
                                          RhythmRibbon(
                                              snapshot: rhythmSnapshot,
                                              pausedUntil: tracking?.pausedUntil,
                                              adjust: { trackingPresented = true }
                                          )
                                          RhythmReminderCard(account: account, onAdjust: { trackingPresented = true })
                                          SanctuaryCard(
                                              api: api,
                                              highAnxiety: rhythmSnapshot?.highAnxiety == true,
                                              lowMood: rhythmSnapshot?.lowMood == true,
                                              protectSleep: rhythmSnapshot?.protectSleep == true
                                          )
                                      }
                                  )
                              },
                              tools: { quick in
                                  AnyView(VisitTools(api: api, account: account, timezone: patient.timezone,
                                                     allowQuick: store.pending == nil && !store.upgrade, quick: quick,
                                                     onToolClosed: { Task { await store.refreshTodayVersion() } }))
                              },
                              insights: { AnyView(PatientInsightsView(api: api, bipolarEnabled: tracking?.bipolarPoleEnabled == true, timezone: patient.timezone)) },
                              messages: { AnyView(PatientMessagesView(api: api, account: account)) },
                              onTrust: { trustPresented = true },
                              onTracking: { trackingPresented = true },
                              canBegin: {
                                  if store.requiresReview { reviewing = true; return false }
                                  return !store.submitting
                              },
                              onFormChange: { store.formOpen = $0 },
                              onPrivacy: { privacyPresented = true },
                              onSignOut: { Task { await session.signOut() } },
                              onCheckInSubmit: { result in
                                  let started = ContinuousClock.now
                                  try await store.submitCheckIn(result)
                                  let elapsed = started.duration(to: .now).components
                                  let ms = min(600_000, max(0, Int(elapsed.seconds) * 1000 + Int(elapsed.attoseconds / 1_000_000_000_000_000)))
                                  Task {
                                      await api.recordEvent(
                                          result.mode == .heavyDay ? .heavyDayCompleted : .checkInCompleted,
                                          mode: result.mode,
                                          durationMS: ms
                                      )
                                      await refreshRhythm(api: api, patient: patient, account: account, completedToday: result.mood != nil || result.mode == .heavyDay, completedAM: result.sleepHours != nil)
                                  }
                              })
            } else if store.unavailable {
                VStack(spacing: 20) {
                    Text("Unable to open stored answers. Unlock the device and retry.")
                    Button("Retry") { Task { await store.load() } }
                    Button("Sign out and clear drafts") { Task { await session.signOut() } }
                    FeatureToday.CareView()
                }
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    SkeletonLoader(shape: .text(lines: 2), style: .cope).frame(maxWidth: 220)
                    SkeletonLoader(shape: .rounded(26), style: .cope).frame(height: 190)
                    SkeletonLoader(shape: .rounded(20), style: .cope).frame(height: 76)
                    Spacer()
                }
                .padding(20)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Checking for unsent answers")
            }
        }
        .environment(\.personalSafetyPlan, { AnyView(PersonalSafetyPlanView(store: plan)) })
        .task { await plan.load() }
        .sheet(isPresented: $trustPresented) { PatientTrustView(api: session.apiClient) }
        .sheet(isPresented: $privacyPresented) { PrivacySettings() }
        .sheet(isPresented: $trackingPresented) { TrackingSettings() }
        .sheet(isPresented: $reviewing) { CheckInReview(store: store) }
        .task {
            await store.load()
            await store.replay()
            if let patient = session.profile, let account = UUID(uuidString: patient.id) {
                await refreshRhythm(
                    api: session.apiClient,
                    patient: patient,
                    account: account,
                    completedToday: store.completedToday,
                    completedAM: store.completedAM
                )
            }
        }
        .task { await store.loadTriggers() }
        .task {
            let monitor = NWPathMonitor()
            defer { monitor.cancel() }
            var offline = false
            for await path in monitor {
                if Task.isCancelled { break }
                if offline && path.status == .satisfied && phase == .active { await store.replay() }
                offline = path.status != .satisfied
            }
        }
        .onChange(of: phase) { _, value in
            if value == .active { Task { await store.replay() } }
        }
    }

    private func refreshRhythm(
        api: APIClient,
        patient: PatientProfileSummary,
        account: UUID,
        completedToday: Bool,
        completedAM: Bool
    ) async {
        let zone = TimeZone(identifier: patient.timezone) ?? .current
        if let report = try? await api.liveRequest(path: "/api/v1/insights/me?days=14", as: PatientInsights.self) {
            let snap = RhythmSnapshot(
                report: report,
                now: Date(),
                zone: zone,
                bipolar: patient.trackingProfile?.bipolarPoleEnabled == true,
                lastCheckin: nil
            )
            rhythmSnapshot = snap
            if let snap, snap.returning || snap.afterLowMood {
                let todayKey = PatientHomeStore.todayString(in: zone)
                if (try? await DailyEntryDraftStore.shared.claimReturn(todayKey, account: account)) == true {
                    await api.recordEvent(.badDayReturned)
                }
            }
        }
        await RhythmReminders.refresh(
            api: api,
            account: account,
            timezone: patient.timezone,
            split: patient.trackingProfile?.amPmSplitEnabled == true,
            pausedUntil: patient.trackingProfile?.pausedUntil,
            completedToday: completedToday,
            completedAM: completedAM
        )
    }
}
