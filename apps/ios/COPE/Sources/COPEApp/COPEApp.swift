import SwiftUI
import FeatureToday

@main
struct COPEApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var privacy = DevicePrivacy()

    init() {
        // Register bundled Fraunces/Figtree fonts before the first view renders.
        CopeUI.bootstrap()
    }

    var body: some Scene {
        WindowGroup {
            PrivacyRoot(privacy: privacy)
        }
    }
}

struct PrivacyRoot: View {
    @ObservedObject var privacy: DevicePrivacy
    @Environment(\.scenePhase) private var phase
    @State private var unlockTask: Task<Void, Never>?
    @State private var attemptedFixtureLogin = false

    var body: some View {
        ZStack {
            if let session = privacy.session {
                RootView()
                    .id(ObjectIdentifier(session))
                    .environmentObject(session)
                    .environmentObject(privacy)
                    .task(id: ObjectIdentifier(session)) { await bootstrap(session) }
            } else {
                LockScreen(privacy: privacy, unlock: {
                    unlockTask = Task { await privacy.unlock() }
                })
            }
        }
        .background(PrivacyShield(onActivity: privacy.activity, onResume: privacy.checkDeadline)
            .allowsHitTesting(false))
        .onOpenURL { QuickLogRouter.shared.accept($0) }
        .onChange(of: phase) { _, newPhase in
            if newPhase == .background { unlockTask?.cancel() }
            if newPhase == .active { privacy.checkDeadline() }
        }
    }

    private func bootstrap(_ session: SessionViewModel) async {
        guard AppConfiguration.current.apiBaseURL.host != "configuration.invalid" else { return }
        #if DEBUG
        if ProcessInfo.processInfo.environment["COPE_RESET_LOOPBACK_SESSION"] == "1",
           AppConfiguration.current.apiBaseURL.host == "127.0.0.1" {
            try? await session.apiClient.logout()
        }
        if ProcessInfo.processInfo.environment["COPE_UI_TEST_DISABLE_SESSION_RESTORE"] == "1" {
            session.prepareUnauthenticatedUITestSession()
            return
        }
        #endif

        await session.restoreSession()

        #if DEBUG
        // QA hook: auto sign-in from env so the Simulator can verify
        // the full login → real-data path without typing.
        let env = ProcessInfo.processInfo.environment
        guard !attemptedFixtureLogin else { return }
        attemptedFixtureLogin = true
        if !session.isAuthenticated, !session.restoreFailed,
           let email = env["COPE_TEST_EMAIL"], !email.isEmpty,
           let password = env["COPE_TEST_PASSWORD"], !password.isEmpty {
            await session.signIn(email: email, password: password)
        }
        #endif
    }
}
