import SwiftUI

protocol PersonalPlanAPI: Sendable {
    func planBinding() async throws -> Data
    func fetchPlan() async throws -> SafetyPlan
    func signPlan(id: String, updated: String) async throws
}

struct PlanCopy: Codable {
    let account: UUID
    let binding: Data
    let plan: SafetyPlan
    let saved: Date
}

extension DailyEntryDraftStore {
    // Only the last unlocked session may open the copy on a cold offline launch.
    func planCopy(binding: Data, account: UUID?) throws -> PlanCopy? {
        let url = try storageDirectory().appendingPathComponent("active-plan")
        guard let copy = try secureStore.load(PlanCopy.self, from: url, allowPlaintextMigration: false),
              account.map({ $0 == copy.account }) ?? (copy.binding == binding) else { return nil }
        return copy
    }

    func replacePlan(_ copy: PlanCopy?) throws {
        let url = try storageDirectory().appendingPathComponent("active-plan")
        if let copy { try secureStore.save(copy, to: url) }
        else { try secureStore.deleteFile(at: url) }
    }
}

@MainActor
final class PersonalPlanStore: ObservableObject {
    let api: any PersonalPlanAPI
    let account: UUID?
    let disk: DailyEntryDraftStore
    @Published private(set) var copy: PlanCopy?
    @Published private(set) var current = false
    @Published private(set) var busy = false
    @Published private(set) var notice = ""

    init(api: any PersonalPlanAPI, account: UUID?, disk: DailyEntryDraftStore = .shared) {
        self.api = api
        self.account = account
        self.disk = disk
    }

    func load(signing reviewed: SafetyPlan? = nil) async {
        guard !busy else { return }
        if let reviewed, !current || reviewed != copy?.plan || reviewed.isAcknowledged { return }
        busy = true
        current = false
        defer { busy = false }
        notice = ""
        do {
            let binding = try await api.planBinding()
            if copy == nil { copy = try? await disk.planCopy(binding: binding, account: account) }
            guard let account else { return }
            var plan = try await api.fetchPlan()
            if let reviewed {
                if reviewed == plan, let updated = plan.updatedAt {
                    do {
                        try await api.signPlan(id: plan.id, updated: updated)
                    } catch LiveRequestError.status(409) {
                        notice = "Your plan changed. Please review it again."
                    }
                    plan = try await api.fetchPlan()
                    if !plan.isAcknowledged && notice.isEmpty { notice = "Signature unconfirmed. Please review again." }
                } else { notice = "Your plan changed. Please review it again." }
            }
            let fresh = PlanCopy(account: account, binding: try await api.planBinding(), plan: plan, saved: Date())
            try Task.checkCancellation()
            copy = fresh
            current = true
            do { try await disk.replacePlan(fresh) }
            catch { notice = "Could not save an offline copy." }
        } catch LiveRequestError.status(let status) where [401,403,404].contains(status) {
            copy = nil
            try? await disk.replacePlan(nil)
            notice = status == 404 ? "Ask your care team to create a personal plan with you." : "Sign in again to see your plan."
        } catch {
            notice = reviewed == nil ? "Could not refresh your plan." : "Signature unconfirmed. Refresh before trying again."
        }
    }
}

struct PersonalSafetyPlanView: View {
    @ObservedObject var store: PersonalPlanStore
    @State private var review: SafetyPlan?
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("My safety plan").font(.title2.bold()).accessibilityAddTraits(.isHeader)
            if !store.notice.isEmpty { Text(store.notice) }
            if let copy = store.copy {
                Text(store.current ? "Updated \(copy.plan.updatedAt ?? "recently")" : "Saved copy from \(copy.saved.formatted()). It may be out of date.").font(.footnote)
                PlanDetails(plan: copy.plan)
                if copy.plan.isAcknowledged { Text("Signed by you") }
                else if store.current && copy.plan.updatedAt != nil {
                    Button("Review and sign") { review = copy.plan }
                        .buttonStyle(.borderedProminent)
                        .tint(CopeColor.actionFill)
                        .accessibilityIdentifier("plan.sign")
                }
            }
            if store.busy { ProgressView("Refreshing plan") }
            else if store.account != nil { Button("Refresh plan") { Task { await store.load() } } }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .alert("Have you reviewed this plan?", isPresented: Binding(get: { review != nil }, set: { if !$0 { review = nil } }), presenting: review) { plan in
            Button("Sign plan") { Task { await store.load(signing: plan) } }
            Button("Cancel", role: .cancel) {}
        }
    }
}

struct PlanDetails: View {
    let plan: SafetyPlan
    private func contacts(_ contacts: [SafetyPlanContact]) -> [String] {
        contacts.map { [$0.name, $0.relationship, $0.phone, $0.location, $0.note].compactMap { $0 }.joined(separator: " · ") }
    }
    @ViewBuilder private func section(_ title: String, _ values: [String]) -> some View {
        if !values.isEmpty {
            Text(title).font(.headline).accessibilityAddTraits(.isHeader)
            ForEach(values.indices, id: \.self) { Text(verbatim: values[$0]) }
        }
    }
    var body: some View {
        Group {
            section("Warning signs", plan.warningSigns)
            section("Ways to cope", plan.internalCopingStrategies)
            section("People and places for distraction", contacts(plan.socialDistractions))
            section("People I can ask for help", contacts(plan.supportContacts))
            section("Professional support", [plan.professionalContactName, plan.professionalContactAgency, plan.professionalContactPhone, plan.crisisLineName, plan.crisisLinePhone].compactMap { $0 })
            section("Making my environment safer", [plan.meansRestrictionNotes].compactMap { $0 })
            section("Emergency steps", [plan.emergencySteps, plan.erAddress].compactMap { $0 })
            section("Reasons for living", plan.reasonsForLiving)
            Text(plan.clinicianSignatureAt == nil ? "Awaiting clinician signature" : "Signed by clinician")
        }
    }
}
