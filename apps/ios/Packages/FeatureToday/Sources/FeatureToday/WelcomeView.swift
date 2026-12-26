import SwiftUI
import DesignSystem
#if canImport(LocalAuthentication)
import LocalAuthentication
#endif

/// The re-imagined start / sign-in screen — a calm front door over drifting
/// ambient photography, with a time-aware greeting and gentle translateY
/// entrance.
///
/// Two modes: `.firstRun` invites a new visitor; `.returning` greets a known
/// patient by name and offers a one-tap Face ID unlock — making coming back
/// feel effortless (the core stickiness lever).
public struct WelcomeView: View {
    public enum Mode {
        case firstRun, returning
    }

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var appeared = false

    private let mode: Mode
    private let userName: String?
    private let onGetStarted: () -> Void
    private let onUnlock: () -> Void
    private let onSignIn: () -> Void

    public init(
        mode: Mode = .firstRun,
        userName: String? = nil,
        onGetStarted: @escaping () -> Void = {},
        onUnlock: @escaping () -> Void = {},
        onSignIn: @escaping () -> Void = {}
    ) {
        self.mode = mode
        self.userName = userName
        self.onGetStarted = onGetStarted
        self.onUnlock = onUnlock
        self.onSignIn = onSignIn
    }

    public var body: some View {
        ZStack {
            PhotoBackground(reduceMotion: reduceMotion)
            GeometryReader { bounds in
                ScrollView {
                    VStack(spacing: 0) {
                        Spacer(minLength: 96)
                        copyBlock.offset(y: appeared ? 0 : 14)
                        Spacer(minLength: 24)
                        actions.offset(y: appeared ? 0 : 18).padding(.bottom, 14)
                    }
                    .frame(maxWidth: .infinity, minHeight: bounds.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .background(CopeColor.canvas.ignoresSafeArea())
        #if os(iOS)
        .statusBarHidden(true)
        #endif
        .onAppear(perform: start)
    }

    // MARK: Copy

    @ViewBuilder
    private var copyBlock: some View {
        VStack(spacing: 0) {
            Text(greeting).copeSectionLabel(CopeColor.tealInk)
            Text(title)
                .font(CopeFont.display).foregroundStyle(CopeColor.ink)
                .multilineTextAlignment(.center)
                .padding(.top, 7)
            Text("Short check-ins build a story for your next visit. Choose questions for your care team. Use fictional answers only in this beta.")
                .font(CopeFont.body).foregroundStyle(CopeColor.ink)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("welcome.beta-notice")
                .padding(.top, 13).padding(.horizontal, 34)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var title: String {
        switch mode {
        case .firstRun: return "Welcome to COPE"
        case .returning: return userName.map { "Welcome back, \($0)" } ?? "Welcome back"
        }
    }

    // MARK: Actions

    @ViewBuilder
    private var actions: some View {
        VStack(spacing: 16) {
            switch mode {
            case .firstRun:
                Button("Get started") { onGetStarted() }
                    .buttonStyle(.copePrimary)
                signInLink("I already have an account")
            case .returning:
                Button { biometricUnlock() } label: {
                    Label("Unlock with Face ID", systemImage: "faceid")
                }
                .buttonStyle(.copePrimary)
                signInLink(userName.map { "Not \($0)? Sign in" } ?? "Use a different account")
            }
            monitoringNotice.padding(.top, 6)
        }
        .padding(.horizontal, 28)
    }

    private func signInLink(_ text: String) -> some View {
        Button { onSignIn() } label: {
            Text(text).font(CopeFont.bodyStrong).foregroundStyle(CopeColor.tealInk)
        }
        .buttonStyle(.plain)
    }

    private var monitoringNotice: some View {
        Label("No one monitors this beta for emergencies.", systemImage: "info.circle")
            .font(.footnote)
            .foregroundStyle(CopeColor.ink)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Behavior

    private var greeting: String {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<12: return "Good morning"
        case 12..<17: return "Good afternoon"
        default: return "Good evening"
        }
    }

    private func start() {
        guard !reduceMotion else { appeared = true; return }
        withAnimation(.easeOut(duration: 0.7)) { appeared = true }
    }

    /// Attempts a biometric unlock. On device, gates entry on a successful
    /// Face ID / Touch ID match; where biometrics aren't available (e.g. the
    /// Simulator) it falls through so the demo still flows. Production binds
    /// this to a Keychain/Secure-Enclave crypto op (build bible §8).
    private func biometricUnlock() {
        #if canImport(LocalAuthentication)
        let context = LAContext()
        var error: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) {
            context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "Unlock COPE") { success, _ in
                if success {
                    DispatchQueue.main.async { onUnlock() }
                }
            }
            return
        }
        #endif
        onUnlock()
    }
}

#if DEBUG
#Preview("First run") { WelcomeView(mode: .firstRun) }
#Preview("Returning") { WelcomeView(mode: .returning, userName: "Maya") }

#endif
