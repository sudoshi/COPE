import AppIntents
import Combine
import Foundation

/// The widget has no account access or shared container. Only an opaque,
/// short-lived navigation request crosses the device/app unlock gates.
enum QuickLogSurface {
    static let url = URL(string: "cope://open")!
    static let name = "COPE"
    static let action = "Take a moment"
    static let description = "Open COPE for a quiet moment."
}

@MainActor
final class QuickLogRouter: ObservableObject {
    static let shared = QuickLogRouter()
    @Published private(set) var pending: UUID?
    private var requested: ContinuousClock.Instant?

    func accept(_ url: URL) {
        guard url.absoluteString == QuickLogSurface.url.absoluteString else { return }
        requested = .now
        pending = UUID()
    }

    func consume(at now: ContinuousClock.Instant = .now) -> Bool {
        guard let requested, pending != nil else { return false }
        clear()
        return requested <= now && now - requested < .seconds(120)
    }

    func clear() {
        requested = nil
        pending = nil
    }
}

/// Always run in the foreground app. No score, text, account identifier,
/// or default answer is ever provided by an intent or saved on invocation.
struct LogMood: AppIntent {
    static var title: LocalizedStringResource { "Take a moment" }
    static var openAppWhenRun: Bool { true }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresLocalDeviceAuthentication }

    @MainActor
    func perform() async throws -> some IntentResult {
        QuickLogRouter.shared.accept(QuickLogSurface.url)
        return .result()
    }
}

#if !COPE_WIDGET
struct COPEQuickShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: LogMood(),
            phrases: ["Check in with \(.applicationName)"],
            shortTitle: "Take a moment",
            systemImageName: "leaf"
        )
    }
}
#endif
