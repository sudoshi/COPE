import SwiftUI
import FeatureToday
import DesignSystem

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
    @State private var register = false
    @Environment(\.openSleepRoom) private var sleep
    @State private var interruption: PublicTool?

    private enum PublicTool: Int, Identifiable {
        case pause, support
        var id: Int { rawValue }
    }

    var body: some View {
        content
            .alert("Deletion request received", isPresented: Binding(
                get: { session.deletionReceipt != nil },
                set: { if !$0 { session.deletionReceipt = nil } }
            )) {
                Button("OK") { session.deletionReceipt = nil }
            } message: { Text(session.deletionReceipt ?? "") }
            .tint(CopeColor.primaryDark)
            .fullScreenCover(item: $interruption) { tool in
                switch tool {
                case .pause: PauseView()
                case .support: SafetyPlanView()
                }
            }
            .onChange(of: session.isAuthenticated) { _, authenticated in
                if authenticated { showLogin = false; register = false }
            }
            .onOpenURL { url in
                guard !session.isAuthenticated else { return }
                session.handleOpenURL(url)
                if session.pendingInviteToken != nil { showLogin = true }
            }
    }

    @ViewBuilder
    private var content: some View {
        if AppConfiguration.current.apiBaseURL.host == "configuration.invalid" {
            opening("This build has no valid service address. Contact the beta organizer.", loading: false)
        } else if session.isRestoring {
            opening("Opening COPE", loading: true)
        } else if session.restoreFailed {
            AccountRecovery(message: session.signOutFailed
                            ? "Sign-out is unfinished. Unlock this iPhone and retry to remove your local data."
                            : "We couldn’t open your account. Check your connection and try again.",
                            retry: { await session.restoreSession() })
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
                AccountRecovery(message: "We couldn’t verify your account. Check your connection and try again.",
                                retry: { await session.restoreSession() })
            }
        } else if showLogin {
            LoginView(register: register) {
                session.errorMessage = nil
                showLogin = false
            }
        } else {
            WelcomeView(onGetStarted: { register = true; showLogin = true },
                        onSignIn: { register = false; showLogin = true })
        }
    }

    private func opening(_ message: String, loading: Bool) -> some View {
        ScrollView {
            VStack(spacing: 20) {
                CopeBrandMark(size: 64)
                if loading { ProgressView() }
                Text(message).font(CopeFont.body)
                CrisisButton { interruption = .support }
                Button("Take a pause") { interruption = .pause }.frame(minHeight: 44)
                if let sleep { Button("Sleep & sounds") { sleep() }.frame(minHeight: 44) }
            }
            .padding()
            .frame(maxWidth: .infinity)
        }
        .defaultScrollAnchor(.center, for: .alignment)
        .scrollBounceBehavior(.basedOnSize)
        .background(CopeColor.background.ignoresSafeArea())
    }
}

/// Public support remains usable without authorizing access to the patient's other data.
struct AccountRecovery: View {
    @EnvironmentObject private var session: SessionViewModel
    let message: String
    let retry: () async -> Void
    @Environment(\.openSleepRoom) private var sleep
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var confirmSignOut = false
    @State private var pause = false
    @State private var support = false
    @State private var plan = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack {
                    if !typeSize.isAccessibilitySize { CopeWordmark() }
                    Spacer(minLength: 0)
                    CrisisButton { support = true }.layoutPriority(1)
                }
                Text("You can still take a pause.").font(CopeFont.display)
                Text(message).font(CopeFont.body)
                Button("Retry") { Task { await retry() } }.buttonStyle(.copePrimary)
                Button("Take a pause") { pause = true }.buttonStyle(.copeSecondary)
                if let sleep {
                    Button("Sleep & sounds") { sleep() }.buttonStyle(.copeSecondary)
                }
                if !session.signOutFailed, session.offlinePlan != nil {
                    Button("Open saved safety plan") { plan = true }
                        .buttonStyle(.copeSecondary)
                }
                if !session.signOutFailed {
                    signOutSection
                }
            }
            .foregroundStyle(CopeColor.text)
            .padding(24)
        }
        .background(CopeColor.background.ignoresSafeArea())
        .fullScreenCover(isPresented: $pause) { PauseView() }
        .fullScreenCover(isPresented: $support) { SafetyPlanView() }
        .fullScreenCover(isPresented: $plan) {
            if let copy = session.offlinePlan, !session.signOutFailed {
                SafetyPlanView(startWithPlan: true).environment(\.personalSafetyPlan, {
                    AnyView(VStack(alignment: .leading, spacing: 16) {
                        Text("Saved copy from \(copy.saved.formatted()). It may be out of date.")
                        PlanDetails(plan: copy.plan)
                    })
                })
            } else { SafetyPlanView() }
        }
    }

    @ViewBuilder private var signOutSection: some View {
        Text("Signing out will remove unsent answers and other local data. You can retry without signing out.")
            .font(CopeFont.callout).foregroundStyle(CopeColor.textMuted)
        Button("Sign out and clear drafts", role: .destructive) { confirmSignOut = true }
            .frame(minHeight: 44)
            .confirmationDialog("Remove local data?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sign out and clear drafts", role: .destructive) {
                    Task { await session.signOut() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This removes unsent check-ins, drafts, your private note, reminders and the saved safety plan from this iPhone.")
            }
    }
}
