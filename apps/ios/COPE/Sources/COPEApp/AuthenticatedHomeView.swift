import SwiftUI
import Network
import FeatureToday
import SwiftPieces
import enum DesignSystem.DictationPrivacy

@MainActor
final class PatientHomeStore: ObservableObject {
    @Published private(set) var today: TodayModel
    @Published private(set) var transaction: PendingCheckIn?
    @Published private(set) var unfinished: UnsentForm?
    var pending: DailyEntryDraft? { transaction?.draft }
    @Published private(set) var requiresReview = false
    @Published private(set) var upgrade = false
    @Published private(set) var completedToday = false
    @Published private(set) var completedAM = false
    @Published private(set) var triggerOptions: [String: String] = [:]
    private var version: (day: String, revision: Int)?
    private let zone: TimeZone
    private let now: () -> Date
    private var loadedDay: String?
    @Published private(set) var dayChanged: String?
    private var formDay: String?
    var formOpen = false {
        didSet { formDay = formOpen ? (pending?.entryDate ?? unfinished?.day ?? todayDate) : nil }
    }
    private var todayDate: String { Self.todayString(in: zone, at: now()) }
    @Published private(set) var ready = false
    @Published private(set) var unavailable = false
    @Published private(set) var submitting = false
    let profile: ProfileModel
    private let account: UUID?
    private let api: any DailyEntryAPIProviding
    private let drafts: DailyEntryDraftStore

    init(apiClient: any DailyEntryAPIProviding, patient: PatientProfileSummary,
         drafts: DailyEntryDraftStore = .shared, now: @escaping () -> Date = Date.init) {
        self.now = now
        api = apiClient
        zone = TimeZone(identifier: patient.timezone) ?? .current
        account = UUID(uuidString: patient.id)
        self.drafts = drafts
        let preferred = patient.preferredName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        today = TodayModel(greeting: "Today", name: preferred.isEmpty ? patient.firstName : preferred,
                           heroLabel: "Daily check-in", heroQuestion: "How are you feeling today?",
                           heroSubtitle: "", streakDays: patient.trackingStreak,
                           streakDetail: patient.trackingStreak == 1 ? "day" : "days",
                           weekMoods: [], tasks: [])
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        profile = ProfileModel(name: patient.displayName, org: "", privacyBody: "",
                               faceIDEnabled: false, versionFooter: "COPE \(version) (\(build))")
        today.timeZone = zone
    }

    func load() async {
        guard !submitting, !ready else { return }
        unavailable = false
        loadedDay = todayDate
        do {
            guard let account else { throw APIClientError.invalidIdentifier }
            transaction = try await drafts.transaction(for: account)
            if transaction == nil {
                unfinished = try await drafts.unfinished(for: account, day: todayDate)
            } else {
                // A transfer takes priority after a crash between the two writes.
                try await drafts.keep(nil, for: account)
            }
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

    func keepForLater(_ progress: CheckInProgress?) async throws {
        guard ready, !submitting, let account, transaction == nil,
              progress == nil || (formDay ?? todayDate) == todayDate else {
            throw CheckInSyncError.storage
        }
        let revision = unfinished?.revision ?? (version?.day == todayDate ? version?.revision : nil) ?? 0
        let record = progress.map { UnsentForm(day: todayDate, revision: revision, progress: $0) }
        try await drafts.keep(record, for: account)
        unfinished = record
    }

    // Refresh only when the patient’s date changes. A pending transaction keeps its
    // original date until resolved, even if the user opens it several days later.
    func refreshDayIfNeeded() async {
        guard ready, !submitting, !formOpen, loadedDay != todayDate else { return }
        loadedDay = todayDate
        if unfinished != nil, let account {
            unfinished = nil
            try? await drafts.keep(nil, for: account)
        }
        resetDay()
        if let transaction {
            showPending(transaction)
        } else {
            await refreshTodayVersion()
        }
        dayChanged = loadedDay
    }

    private func resetDay() {
        completedToday = false
        completedAM = false
        upgrade = false
        version = nil
        today.status = .open
        today.offerSleepGuide = false
        today.heroLabel = "Daily check-in"
        today.heroQuestion = "How are you feeling today?"
        today.heroSubtitle = ""
    }

    func refreshTodayVersion() async {
        guard ready, !submitting, transaction == nil else { return }
        let day = todayDate
        do {
            let result = try await api.todayDailyEntry()
            guard transaction == nil, !submitting, day == todayDate, !formOpen else { return }
            if let result { applyServerToday(result) }
        } catch {
            if today.status == .open {
                today.heroSubtitle = "Today’s status is unavailable. You can still save on this iPhone."
            }
        }
    }

    private func applyServerToday(_ entry: DailyEntrySummary) {
        guard entry.entryDate == todayDate else { return }
        version = (entry.entryDate, entry.revision ?? 0)
        let dayDone = entry.isSubmitted && (entry.mood != nil || entry.checkInMode == "heavy_day")
        completedToday = dayDone
        completedAM = entry.sleepHours != nil || dayDone
        if entry.isSubmitted {
            showConfirmed(day: entry.entryDate, mode: entry.checkInMode,
                          sleepDetails: entry.sleepQuality != nil || entry.sleepLatencyMinutes != nil)
        }
    }

    func loadTriggers() async {
        guard let client = api as? APIClient, let options = try? await client.triggerCatalogue() else { return }
        triggerOptions = Dictionary(options.map { ($0.id.uuidString, $0.name) }, uniquingKeysWith: { a, _ in a })
    }

    private func showPending(_ item: PendingCheckIn) {
        transaction = item
        requiresReview = item.needsReview
        today.status = item.needsReview ? .review : .waiting
        today.heroQuestion = item.needsReview ? "Review your check-in" : "Resume your check-in"
        today.heroLabel = "Saved on this iPhone"
        today.heroSubtitle = item.needsReview
            ? "Check the entry for \(item.draft.entryDate) before sending."
            : "Delivery unconfirmed for \(item.draft.entryDate). Retry or reconnect with COPE open."
    }

    private func showConfirmed(day: String, mode: String?, sleepDetails: Bool) {
        guard day == todayDate else {
            resetDay()
            today.heroSubtitle = "Your check-in for \(day) was submitted."
            return
        }
        upgrade = mode == "heavy_day"
        // Offer the guide after any optional reflection on sleep. No score,
        // clinical threshold or new tracking event is implied by this shortcut.
        today.offerSleepGuide = sleepDetails && !upgrade
        today.heroLabel = "Synced · \(day)"
        today.heroQuestion = "Check-in submitted"
        if upgrade {
            today.status = .heavy
            today.heroSubtitle = "That’s enough for today. Add more detail only if you want to."
        } else if completedAM && !completedToday {
            today.status = .morning
            today.heroSubtitle = "Sleep logged. Come back for mood later if you like."
        } else {
            today.status = .submitted
            today.heroSubtitle = mode == "full" ? "Full check-in saved. You’re all set for today." : "You’re all set for today."
        }
    }

    func submitCheckIn(_ result: CheckInResult) async throws {
        guard ready, !submitting, let account else { throw APIClientError.unconfirmedDailyEntry }
        guard !requiresReview else { throw CheckInSyncError.blocked }
        submitting = true
        defer { submitting = false }
        let day = pending?.entryDate ?? unfinished?.day ?? formDay ?? todayDate
        var item: PendingCheckIn
        if let existing = transaction, existing.draft.checkIn == result,
           existing.draft.clientMutationId != nil {
            item = existing
        } else {
            let revision = transaction?.savedRevision ?? pending?.baseRevision ?? unfinished?.revision ??
                (version?.day == day ? version?.revision : nil) ?? 0
            item = PendingCheckIn(draft: try .make(result, day: day, revision: revision))
        }
        item.needsReview = false
        do { try await drafts.write(item, for: account) }
        catch { throw CheckInSyncError.storage }
        showPending(item)
        unfinished = nil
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
                guard saved.entryDate == item.draft.entryDate,
                      UUID(uuidString: saved.id) != nil,
                      let revision = saved.revision, revision > 0 else {
                    throw APIClientError.unconfirmedDailyEntry
                }
                item.savedID = saved.id
                item.savedRevision = revision
                try await drafts.write(item, for: account)
                transaction = item
            }
            guard let id = item.savedID, UUID(uuidString: id) != nil,
                  let revision = item.savedRevision, revision > 0 else {
                throw APIClientError.unconfirmedDailyEntry
            }
            let ack = try await api.submitDailyEntry(id: id, clientMutationId: item.submitID,
                                                     baseRevision: revision)
            guard ack.submittedAt?.isEmpty == false, ack.id.lowercased() == id.lowercased() else {
                throw APIClientError.unconfirmedDailyEntry
            }
            try await drafts.keep(nil, for: account)
            try await drafts.write(nil, for: account)
            transaction = nil
            version = (item.draft.entryDate, ack.revision ?? item.savedRevision ?? 0)
            if item.draft.entryDate == todayDate {
                let dayDone = item.draft.moodScore != nil || item.draft.checkInMode == "heavy_day"
                completedToday = completedToday || dayDone
                completedAM = completedAM || item.draft.sleepHours != nil || dayDone
            }
            showConfirmed(day: item.draft.entryDate, mode: item.draft.checkInMode,
                          sleepDetails: item.draft.sleepQuality != nil || item.draft.sleepLatencyMinutes != nil)
        } catch APIClientError.revisionConflict {
            item.needsReview = true
            showPending(item)
            try await drafts.write(item, for: account)
            throw CheckInSyncError.conflict
        } catch APIClientError.invalidDailyEntry, APIClientError.invalidIdentifier, APIClientError.unconfirmedDailyEntry {
            // Retrying a rejected request or a write without a confirmed
            // revision could block tomorrow's entry or clobber a newer one.
            item.needsReview = true
            showPending(item)
            try await drafts.write(item, for: account)
            throw CheckInSyncError.rejected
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
              !keepMine || latest == nil || (latest?.entryDate == pending.entryDate && (latest?.revision ?? 0) > 0)
        else { throw APIClientError.unconfirmedDailyEntry }
        if keepMine {
            let draft = try DailyEntryDraft.make(pending.checkIn, day: pending.entryDate, revision: latest?.revision ?? 0)
            let reviewed = PendingCheckIn(draft: draft, needsReview: true)
            try await drafts.write(reviewed, for: account)
            transaction = reviewed
            requiresReview = false
            today.status = .review
            today.heroQuestion = "Review your answers"
            today.heroSubtitle = "Open your check-in and save to confirm changes."
        } else {
            try await drafts.keep(nil, for: account)
            try await drafts.write(nil, for: account)
            transaction = nil
            requiresReview = false
            ready = false
            resetDay()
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
    @State private var rhythmRequest: UUID?
    @State private var formOpenedAt: ContinuousClock.Instant?
    @Environment(\.scenePhase) private var phase

    @State private var currentTime = Date()
    @State private var showHelp = false
    @State private var showPause = false
    private var dashboard: TodayModel {
        var model = store.today
        model.returning = rhythmSnapshot?.returning == true
        model.offerSleepGuide = model.offerSleepGuide || rhythmSnapshot?.protectSleep == true
        if store.unfinished != nil, store.pending == nil {
            model.status = .draft
            model.heroQuestion = "Draft saved on this iPhone"
            model.heroSubtitle = "Nothing sent. Pick up where you left off today."
        }
        return model
    }

    private var tracking: TrackingProfile? { session.profile?.trackingProfile }

    private func preferredPeriod(for timezone: String) -> CheckInPeriod {
        guard tracking?.amPmSplitEnabled == true else { return .day }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: timezone) ?? .current
        let hour = cal.component(.hour, from: currentTime)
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
                MainShellView(today: dashboard, profile: store.profile, pending: store.pending?.checkIn,
                              progress: store.unfinished?.progress,
                              saveForLater: { progress in try await store.keepForLater(progress) },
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
                                      }
                                  )
                              },
                              relax: {
                                  AnyView(VStack(alignment: .leading, spacing: 14) {
                                      RhythmReminderCard(account: account, onAdjust: { trackingPresented = true })
                                      SanctuaryCard(api: api,
                                                    highAnxiety: rhythmSnapshot?.highAnxiety == true,
                                                    lowMood: rhythmSnapshot?.lowMood == true,
                                                    protectSleep: rhythmSnapshot?.protectSleep == true)
                                  })
                              },
                              tools: { quick in
                                  AnyView(VisitTools(api: api, account: account, timezone: patient.timezone,
                                                     allowQuick: dashboard.status == .open, quick: quick,
                                                     onToolClosed: { Task { await store.refreshTodayVersion() } }))
                              },
                              insights: { AnyView(PatientInsightsView(api: api, bipolarEnabled: tracking?.bipolarPoleEnabled == true, timezone: patient.timezone)) },
                              messages: {
                                  AnyView(VStack(alignment: .leading, spacing: 16) {
                                      VisitFocusView(api: api)
                                      PatientMessagesView(api: api, account: account)
                                  })
                              },
                              onTrust: { trustPresented = true },
                              onTracking: { trackingPresented = true },
                              canBegin: {
                                  if store.requiresReview { reviewing = true; return false }
                                  return !store.submitting
                              },
                              onFormChange: { active in
                                  store.formOpen = active
                                  // Compare fresh forms only. A resumed draft or a retry after
                                  // a lock has no continuous start time on this presentation.
                                  formOpenedAt = active && store.pending == nil && store.unfinished == nil ? .now : nil
                                  if !active { Task { await store.refreshDayIfNeeded() } }
                              },
                              onPrivacy: { privacyPresented = true },
                              onSignOut: { Task { await session.signOut() } },
                              onCheckInSubmit: { result in
                                  try await store.submitCheckIn(result)
                                  let ms = formOpenedAt.map { started in
                                      let elapsed = started.duration(to: .now).components
                                      return Int(elapsed.seconds) * 1000 + Int(elapsed.attoseconds / 1_000_000_000_000_000)
                                  }
                                  Task {
                                      await api.recordEvent(
                                          result.mode == .heavyDay ? .heavyDayCompleted : .checkInCompleted,
                                          mode: result.mode,
                                          durationMS: ms
                                      )
                                      await refreshRhythm(api: api, patient: patient, account: account, completedToday: store.completedToday, completedAM: store.completedAM)
                                  }
                              })
                .environment(\.hardDayNote, { AnyView(NoteForLater(account: account, readingOnly: true)) })
            } else if store.unavailable {
                AccountRecovery(message: "We couldn’t open stored answers. Unlock this iPhone and try again.",
                                retry: { await store.load() })
            } else {
                VStack(spacing: 20) {
                    ProgressView("Checking for unsent answers")
                    CrisisButton { showHelp = true }
                    Button("Take a pause") { showPause = true }.frame(minHeight: 44)
                }
            }
        }
        .fullScreenCover(isPresented: $showHelp) { SafetyPlanView() }
        .fullScreenCover(isPresented: $showPause) { PauseView() }
        .onChange(of: showPause || showHelp || trustPresented || privacyPresented || trackingPresented || reviewing) { _, covering in
            if covering { DictationPrivacy.stopForPresentation() }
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
        .onChange(of: store.dayChanged) { _, _ in
            guard let patient = session.profile, let account = UUID(uuidString: patient.id) else { return }
            rhythmSnapshot = nil
            Task {
                await refreshRhythm(api: session.apiClient, patient: patient, account: account,
                                    completedToday: store.completedToday, completedAM: store.completedAM)
            }
        }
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
        .task(id: phase) {
            guard phase == .active else { formOpenedAt = nil; return }
            await store.replay()
            while !Task.isCancelled {
                currentTime = Date()
                await store.refreshDayIfNeeded()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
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
        let request = UUID()
        rhythmRequest = request
        let report = try? await api.liveRequest(path: "/api/v1/insights/me?days=14", as: PatientInsights.self)
        guard !Task.isCancelled, rhythmRequest == request else { return }
        if let report {
            let snap = RhythmSnapshot(
                report: report,
                now: Date(),
                zone: zone,
                bipolar: patient.trackingProfile?.bipolarPoleEnabled == true,
                lastCheckin: patient.lastCheckinAt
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
