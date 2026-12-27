import Foundation
import SwiftUI

@MainActor
final class SessionViewModel: ObservableObject {
    @Published private(set) var offlinePlan: PlanCopy?
    @Published private(set) var restoreFailed = false
    @Published private(set) var signOutFailed = false
    @Published private(set) var isRestoring = true
    @Published private(set) var isAuthenticated = false
    @Published private(set) var isLoading = false
    @Published private(set) var profile: PatientProfileSummary?
    @Published private(set) var pendingMFAToken: String?
    @Published private(set) var pendingInviteToken: String?
    @Published private(set) var requiredConsentsSatisfied: Bool?
    @Published private(set) var grantedRequiredConsentTypes: Set<PatientConsentType> = []
    @Published var deletionReceipt: String?
    @Published var errorMessage: String?

    let apiClient: APIClient
    private let localDataWiper: LocalPatientDataWiper
    private let defaults: UserDefaults
    private let clearDeviceReminders: @MainActor () async -> Void
    private var signingOut = false
    private var generation = UUID()
    private enum Exit: String { case patient, credentialsOnly }
    // Never store an identity, a binding or any patient data in defaults.
    private static let exitKey = "privacy.pendingSignOut." + AppConfiguration.current.apiBaseURL.absoluteString
    private var pendingExit: Exit? {
        defaults.string(forKey: Self.exitKey).flatMap(Exit.init(rawValue:))
    }

    init(
        apiClient: APIClient = APIClient(),
        localDataWiper: LocalPatientDataWiper = .shared,
        defaults: UserDefaults = .standard,
        clearDeviceReminders: @escaping @MainActor () async -> Void = { await RhythmReminders.clear() }
    ) {
        self.apiClient = apiClient
        self.localDataWiper = localDataWiper
        self.defaults = defaults
        self.clearDeviceReminders = clearDeviceReminders
    }

    func clearForPrivacyLock() {
        generation = UUID()
        offlinePlan = nil
        isAuthenticated = false
        profile = nil
        pendingMFAToken = nil
        pendingInviteToken = nil
        requiredConsentsSatisfied = nil
        grantedRequiredConsentTypes = []
        errorMessage = nil
    }

    func restoreSession() async {
        if let pendingExit {
            await endSession(pendingExit)
            return
        }
        let expected = generation
        isRestoring = true
        restoreFailed = false
        offlinePlan = nil
        errorMessage = nil

        do {
            // The encrypted marker also survives a process exit before the
            // pending flag in defaults has reached disk.
            if try await localDataWiper.hasStagedRemoval() {
                await endSession(.patient)
                return
            }
            let hasSession = try await apiClient.restoreSession()
            if hasSession {
                let restoredProfile = try await apiClient.currentPatient()
                try await recordOwner(restoredProfile)
                await refreshRequiredConsentStatus()
                guard generation == expected else { return }
                profile = restoredProfile
                isAuthenticated = true
            } else {
                isAuthenticated = false
                profile = nil
                requiredConsentsSatisfied = nil
                grantedRequiredConsentTypes = []
            }
        } catch {
            // A network outage or 5xx server failure during restoration must not erase a pending check-in
            // or hide the patient's saved offline Safety Plan.
            guard generation == expected else { return }
            await restoreOfflinePlan(after: error)
            guard generation == expected else { return }
            restoreFailed = true
            isAuthenticated = false
            profile = nil
            requiredConsentsSatisfied = nil
            grantedRequiredConsentTypes = []
        }

        isRestoring = false
    }

    #if DEBUG
    func prepareUnauthenticatedUITestSession() {
        isRestoring = false
        isAuthenticated = false
        isLoading = false
        profile = nil
        pendingMFAToken = nil
        requiredConsentsSatisfied = nil
        grantedRequiredConsentTypes = []
        errorMessage = nil
    }
    #endif

    func signIn(email: String, password: String) async {
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedEmail.isEmpty, !password.isEmpty else {
            errorMessage = "Enter your email and password."
            return
        }

        isLoading = true
        errorMessage = nil

        do {
            let result = try await apiClient.login(email: trimmedEmail, password: password)
            try await completeAuthentication(result)
        } catch {
            isAuthenticated = false
            profile = nil
            errorMessage = Self.message(for: error)
        }

        isLoading = false
    }

    func register(_ registration: PatientRegistration) async {
        guard !registration.inviteToken.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            errorMessage = "Enter your invite code."
            return
        }

        guard !registration.email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !registration.firstName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !registration.lastName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !registration.dateOfBirth.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !registration.password.isEmpty else {
            errorMessage = "Complete every required registration field."
            return
        }

        guard registration.password.count >= 12 else {
            errorMessage = "Use a password with at least 12 characters."
            return
        }

        isLoading = true
        errorMessage = nil

        do {
            let result = try await apiClient.register(registration)
            pendingInviteToken = nil
            try await completeAuthentication(result)
        } catch {
            isAuthenticated = false
            profile = nil
            errorMessage = Self.message(for: error)
        }

        isLoading = false
    }

    func verifyMFA(code: String) async {
        let trimmedCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmedCode.count == 6, trimmedCode.allSatisfy(\.isNumber) else {
            errorMessage = "Enter the 6-digit verification code."
            return
        }

        guard let pendingMFAToken else {
            errorMessage = "Start sign-in again to request a verification code."
            return
        }

        isLoading = true
        errorMessage = nil

        do {
            let session = try await apiClient.verifyMFA(code: trimmedCode, partialToken: pendingMFAToken)
            try await completePatientSession(session)
        } catch {
            isAuthenticated = false
            profile = nil
            errorMessage = Self.message(for: error)
        }

        isLoading = false
    }

    func cancelMFA() {
        pendingMFAToken = nil
        errorMessage = nil
    }

    func completeIntake(
        primaryConcern: String,
        emergencyContactName: String,
        emergencyContactPhone: String,
        emergencyContactRelationship: String,
        addMedication: Bool = false,
        medicationName: String = "",
        medicationDose: String = "",
        medicationDoseUnit: String = "mg",
        medicationFrequency: MedicationFrequencyOption = .onceDailyMorning,
        medicationFrequencyOther: String = "",
        medicationInstructions: String = "",
        selectedSymptomIDs: Set<UUID> = [],
        selectedTriggerIDs: Set<UUID> = [],
        selectedStrategyIDs: Set<UUID> = [],
        dailyReminderEnabled: Bool = true,
        medicationReminderEnabled: Bool = true,
        updateReminders: Bool = true
    ) async {
        let trimmedConcern = primaryConcern.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedConcern.isEmpty else {
            errorMessage = "Describe your primary concern before continuing."
            return
        }

        guard trimmedConcern.utf16.count <= 500 else {
            errorMessage = "Use at most 500 characters for the primary concern."
            return
        }

        let medicationDraft: MedicationSetupDraft?
        if addMedication {
            let trimmedMedicationName = medicationName.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedMedicationName.isEmpty else {
                errorMessage = APIClientError.missingMedicationName.localizedDescription
                return
            }

            let trimmedDose = medicationDose.trimmingCharacters(in: .whitespacesAndNewlines)
            let dose: Double?
            if trimmedDose.isEmpty {
                dose = nil
            } else if let parsedDose = Double(trimmedDose), parsedDose > 0 {
                dose = parsedDose
            } else {
                errorMessage = APIClientError.invalidMedicationDose.localizedDescription
                return
            }

            let trimmedFrequencyOther = medicationFrequencyOther.trimmingCharacters(in: .whitespacesAndNewlines)
            guard medicationFrequency != .other || !trimmedFrequencyOther.isEmpty else {
                errorMessage = APIClientError.missingMedicationFrequencyDetail.localizedDescription
                return
            }

            medicationDraft = MedicationSetupDraft(
                medicationName: trimmedMedicationName,
                dose: dose,
                doseUnit: medicationDoseUnit.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "mg",
                frequency: medicationFrequency,
                frequencyOther: trimmedFrequencyOther.nilIfEmpty,
                instructions: medicationInstructions.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            )
        } else {
            medicationDraft = nil
        }

        isLoading = true
        errorMessage = nil

        do {
            if let medicationDraft {
                try await apiClient.createMedication(medicationDraft)
            }

            for id in selectedSymptomIDs.sorted(by: { $0.uuidString < $1.uuidString }) {
                try await apiClient.addTrackedSymptom(id: id)
            }

            for id in selectedTriggerIDs.sorted(by: { $0.uuidString < $1.uuidString }) {
                try await apiClient.addTrackedTrigger(id: id)
            }

            for id in selectedStrategyIDs.sorted(by: { $0.uuidString < $1.uuidString }) {
                try await apiClient.addTrackedStrategy(id: id)
            }

            if updateReminders {
                _ = try await apiClient.updateNotificationPreferences(
                    NotificationPreferenceUpdate(
                        dailyReminderEnabled: dailyReminderEnabled,
                        dailyReminderTime: nil,
                        medicationReminderEnabled: medicationReminderEnabled,
                        streakNotifications: nil,
                        appointmentReminders: nil,
                        pushToken: nil
                    )
                )
            }

            let updated = try await apiClient.updateIntake(
                PatientIntakeUpdate(
                    primaryConcern: trimmedConcern,
                    emergencyContactName: emergencyContactName.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                    emergencyContactPhone: emergencyContactPhone.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                    emergencyContactRelationship: emergencyContactRelationship.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                    markComplete: true
                )
            )
            guard updated.id == profile?.id, updated.onboardingComplete == true,
                  let account = UUID(uuidString: updated.id) else { throw APIClientError.invalidIdentifier }
            try? await DailyEntryDraftStore.shared.beginWeek(account: account)
            guard profile?.id == updated.id else { return }
            profile = updated
        } catch {
            errorMessage = Self.message(for: error)
        }

        isLoading = false
    }

    func refreshRequiredConsentStatus() async {
        let expected = generation
        errorMessage = nil
        offlinePlan = nil

        do {
            let records = try await apiClient.consentRecords()
            guard generation == expected else { return }
            let grantedTypes = ConsentRecord.activeTypes(records)
            grantedRequiredConsentTypes = grantedTypes.intersection(PatientConsentType.requiredOnboardingConsents)
            requiredConsentsSatisfied = PatientConsentType.requiredOnboardingConsents.allSatisfy {
                grantedTypes.contains($0)
            }
        } catch {
            guard generation == expected else { return }
            requiredConsentsSatisfied = nil
            grantedRequiredConsentTypes = []
            errorMessage = Self.message(for: error)
            await restoreOfflinePlan(after: error)
        }
    }

    func grantRequiredConsents(acceptedTypes: Set<PatientConsentType>) async {
        let requiredTypes = Set(PatientConsentType.requiredOnboardingConsents)
        guard requiredTypes.isSubset(of: acceptedTypes) else {
            errorMessage = "Accept the required consent items to continue."
            return
        }

        isLoading = true
        errorMessage = nil

        do {
            for type in PatientConsentType.requiredOnboardingConsents where !grantedRequiredConsentTypes.contains(type) {
                try await apiClient.updateConsent(type: type, granted: true)
            }
            await refreshRequiredConsentStatus()
        } catch {
            errorMessage = Self.message(for: error)
        }

        isLoading = false
    }

    func handleOpenURL(_ url: URL) {
        guard url.scheme?.lowercased() == "cope" else {
            return
        }

        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return
        }

        let isInviteURL = components.host?.lowercased() == "invite" ||
            components.path.lowercased().contains("invite")
        guard isInviteURL else {
            return
        }

        let token = components.queryItems?
            .first(where: { $0.name == "token" || $0.name == "invite_token" })?
            .value?
            .trimmingCharacters(in: .whitespacesAndNewlines)

        if let token, !token.isEmpty {
            pendingInviteToken = token
        }
    }

    func saveTracking(optIn: Bool, full: Bool, revision: Int) async throws {
        let update = try await apiClient.updateTrackingProfile(
            bipolarPoleOptIn: optIn, defaultMode: full ? "full" : "quick", baseRevision: revision
        )
        guard update.id == profile?.id, update.trackingProfile != nil else {
            throw APIClientError.invalidTrackingPreference
        }
        profile = update
    }

    func saveRhythm(_ change: TrackingProfile.RhythmChange, revision: Int) async throws {
        let body = try change.data(revision: revision)
        let update = try await apiClient.liveRequest(
            path: "/api/v1/patients/me",
            method: "PATCH",
            body: body,
            as: PatientProfileSummary.self
        )
        guard update.id == profile?.id, update.trackingProfile != nil else {
            throw APIClientError.invalidTrackingPreference
        }
        profile = update
    }

    func refreshProfile() async throws {
        errorMessage = nil
        profile = try await apiClient.currentPatient()
    }

    func signOut() async {
        await endSession(pendingExit ?? .patient)
    }

    private func endSession(_ exit: Exit) async {
        guard !signingOut else { return }
        signingOut = true
        let account = profile.flatMap { UUID(uuidString: $0.id) } ?? offlinePlan?.account
        defaults.set(exit.rawValue, forKey: Self.exitKey)
        isRestoring = true
        defer { signingOut = false; isRestoring = false }
        clearForPrivacyLock()
        restoreFailed = false
        signOutFailed = false
        do {
            if exit == .patient {
                var binding: Data?
                if account == nil {
                    do { binding = try await apiClient.planBinding() }
                    catch APIClientError.missingSession { /* Retrying after credentials were removed. */ }
                }
                try await localDataWiper.prepareSignOut(account: account, binding: binding)
            }
            try await apiClient.logout()
            if exit == .patient {
                await clearDeviceReminders()
                QuickLogRouter.shared.clear()
                try await localDataWiper.finishSignOut()
            }
            defaults.removeObject(forKey: Self.exitKey)
        } catch {
            // The recovery screen's retry continues cleanup, including after
            // relaunch. Never restore the saved credentials after a failed exit.
            signOutFailed = true
            restoreFailed = true
            errorMessage = "Sign-out is unfinished. Unlock this iPhone and retry."
        }
    }

    private func completeAuthentication(_ result: AuthFlowResult) async throws {
        switch result {
        case let .authenticated(session):
            try await completePatientSession(session)
        case let .mfaRequired(partialToken):
            isAuthenticated = false
            profile = nil
            pendingMFAToken = partialToken
        }
    }

    func completePatientSession(_ session: AuthSession) async throws {
        guard session.role == "patient" else {
            await endSession(.credentialsOnly)
            throw APIClientError.patientRoleRequired
        }

        let expected = generation
        pendingMFAToken = nil
        let authenticatedProfile = try await apiClient.currentPatient()
        try await recordOwner(authenticatedProfile)
        await refreshRequiredConsentStatus()
        guard generation == expected else { return }
        profile = authenticatedProfile
        isAuthenticated = true
    }

    private func recordOwner(_ patient: PatientProfileSummary) async throws {
        guard patient.role == "patient", let account = UUID(uuidString: patient.id) else {
            throw APIClientError.invalidIdentifier
        }
        try await localDataWiper.remember(account, binding: apiClient.planBinding())
    }

    private func restoreOfflinePlan(after error: Error) async {
        let expected = generation
        guard APIClient.isTransientOutage(error), let binding = try? await apiClient.planBinding(),
              let copy = try? await localDataWiper.offlinePlan(binding: binding),
              generation == expected else { return }
        offlinePlan = copy
    }

    static func message(for error: Error) -> String {
        if let localizedError = error as? LocalizedError,
           let description = localizedError.errorDescription {
            return description
        }
        return "The request could not be completed."
    }
}
