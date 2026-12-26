import SwiftUI
import FeatureToday
import SwiftPieces

@MainActor
final class PatientHomeStore: ObservableObject {
    @Published private(set) var today: TodayModel
    @Published private(set) var pending: DailyEntryDraft?
    @Published private(set) var ready = false
    @Published private(set) var unavailable = false
    @Published private(set) var submitting = false
    let profile: ProfileModel
    private var hasSubmitted = false
    private let account: UUID?
    private let api: any DailyEntryAPIProviding
    private let drafts: DailyEntryDraftStore

    init(apiClient: any DailyEntryAPIProviding, patient: PatientProfileSummary,
         drafts: DailyEntryDraftStore = .shared) {
        api = apiClient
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
            pending = try await drafts.pending(for: account)
        } catch {
            unavailable = true
            return
        }
        ready = true
        if let pending {
            today.heroQuestion = "Resume your check-in"
            today.heroSubtitle = "Submission unconfirmed for \(pending.entryDate). Review and retry."
            return
        }
        do {
            let entry = try await api.todayDailyEntry()
            guard !submitting, pending == nil, !hasSubmitted else { return }
            if let entry, entry.isSubmitted {
                showConfirmed(day: String(entry.entryDate.prefix(10)), mood: entry.mood)
            }
        } catch {
            if !submitting, pending == nil, !hasSubmitted {
                today.heroSubtitle = "Couldn’t load today’s status. Submitting replaces today’s answers."
            }
        }
    }

    private func showConfirmed(day: String, mood: Int?) {
        hasSubmitted = true
        today.heroLabel = "Submitted · \(day)"
        today.heroQuestion = "Check-in submitted"
        today.heroSubtitle = (mood.map { "Mood \($0)/10. " } ?? "") + "Begin again to update today’s entry."
    }

    func submitCheckIn(_ result: CheckInResult) async throws {
        guard ready, !submitting, let account else { throw APIClientError.unconfirmedDailyEntry }
        submitting = true
        defer { submitting = false }
        let draft = DailyEntryDraft(
            entryDate: pending?.entryDate ?? Self.todayString(),
            moodScore: result.mood, sleepHours: result.sleepHours, anxietyScore: result.anxiety,
            stressScore: nil, suicidalIdeation: result.suicidalIdeation, notes: result.note
        )
        try await drafts.setPending(draft, for: account)
        pending = draft
        today.heroQuestion = "Resume your check-in"
        today.heroLabel = "Submission unconfirmed"
        today.heroSubtitle = "Review and retry the entry for \(draft.entryDate)."
        let saved = try await api.saveDailyEntry(draft)
        let submitted = try await api.submitDailyEntry(id: saved.id)
        guard submitted.submittedAt != nil, submitted.id == saved.id else {
            throw APIClientError.unconfirmedDailyEntry
        }
        try await drafts.setPending(nil, for: account)
        pending = nil
        showConfirmed(day: draft.entryDate, mood: draft.moodScore)
    }

    static func todayString() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date())
    }
}

extension DailyEntryDraft {
    var checkIn: CheckInResult {
        CheckInResult(mood: moodScore, feelings: [], sleepHours: sleepHours ?? 0, sleepQuality: nil,
                      energy: 0, anhedonia: nil, anxiety: anxietyScore ?? 1, bodyRegions: [],
                      bodyAllOver: false, mania: nil, triggers: [], suicidalIdeation: suicidalIdeation,
                      note: notes ?? "")
    }
}

struct AuthenticatedHomeView: View {
    @EnvironmentObject private var session: SessionViewModel
    @StateObject private var store: PatientHomeStore
    @State private var privacyPresented = false

    init(apiClient: APIClient, patient: PatientProfileSummary) {
        _store = StateObject(wrappedValue: PatientHomeStore(apiClient: apiClient, patient: patient))
    }

    var body: some View {
        Group {
            if store.ready {
                MainShellView(today: store.today, profile: store.profile, pending: store.pending?.checkIn,
                              onPrivacy: { privacyPresented = true },
                              onSignOut: { Task { await session.signOut() } },
                              onCheckInSubmit: store.submitCheckIn)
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
        .sheet(isPresented: $privacyPresented) { PrivacySettings() }
        .task { await store.load() }
    }
}
