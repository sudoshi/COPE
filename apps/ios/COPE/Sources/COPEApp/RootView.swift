import SwiftUI
import FeatureToday
import SwiftPieces

enum PatientDestination: Equatable {
    case consent, intake, home, unavailable

    static func resolve(consents: Bool?, onboarded: Bool?) -> Self {
        guard let consents, let onboarded else { return .unavailable }
        guard consents else { return .consent }
        return onboarded ? .home : .intake
    }
}

struct RootView: View {
    @EnvironmentObject private var session: SessionViewModel
    @State private var showLogin = false

    var body: some View {
        content
            .alert("Deletion request received", isPresented: Binding(
                get: { session.deletionReceipt != nil },
                set: { if !$0 { session.deletionReceipt = nil } }
            )) {
                Button("OK") { session.deletionReceipt = nil }
            } message: { Text(session.deletionReceipt ?? "") }
            .onOpenURL { url in
                guard !session.isAuthenticated else { return }
                session.handleOpenURL(url)
                if session.pendingInviteToken != nil { showLogin = true }
            }
    }

    @ViewBuilder
    private var content: some View {
        if AppConfiguration.current.apiBaseURL.host == "configuration.invalid" {
            Text("This build has no valid service address. Contact the beta organizer.").padding()
        } else if session.isRestoring {
            ProgressView("Opening COPE")
        } else if session.restoreFailed {
            VStack(spacing: 18) {
                Text("Unable to restore your account. Reconnect and retry, or sign out to clear local drafts.")
                Button("Retry") { Task { await session.restoreSession() } }
                Button("Sign out and clear drafts") { Task { await session.signOut() } }
                if let copy = session.offlinePlan {
                    FeatureToday.CareView().environment(\.personalSafetyPlan, {
                        AnyView(VStack(alignment: .leading, spacing: 16) {
                            Text("Saved copy from \(copy.saved.formatted()). It may be out of date.")
                            PlanDetails(plan: copy.plan)
                        })
                    })
                } else { FeatureToday.CareView() }
            }.padding()
        } else if session.isAuthenticated {
            switch PatientDestination.resolve(consents: session.requiredConsentsSatisfied,
                                              onboarded: session.profile?.onboardingComplete) {
            case .consent: OnboardingConsentView()
            case .intake: OnboardingIntakeView(checkInOnly: true)
            case .home:
                if let profile = session.profile {
                    AuthenticatedHomeView(apiClient: session.apiClient, patient: profile)
                        .id(profile.id)
                }
            case .unavailable:
                ScrollView {
                    OutcomeScreen(outcome: .failure, title: "Account not verified",
                                  message: "We couldn’t verify your account. Check your connection and try again.",
                                  retry: { await session.restoreSession() },
                                  secondary: .init("Sign out") { Task { await session.signOut() } },
                                  style: .cope)
                }
            }
        } else if showLogin {
            LoginView()
        } else {
            WelcomeView(mode: .firstRun, onGetStarted: { showLogin = true },
                        onUnlock: { showLogin = true }, onSignIn: { showLogin = true })
        }
    }
}
