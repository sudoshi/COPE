import SwiftUI
import DesignSystem

/// The authenticated subtree exists only while the device gate is open.
/// A fresh session restores from Keychain *after* the biometric proof.
@MainActor
final class DevicePrivacy: ObservableObject {
    @Published private(set) var session: SessionViewModel?
    @Published private(set) var enabled = false
    @Published private(set) var busy = false
    @Published private(set) var message: String?
    @Published private(set) var minutes: Int
    private let vault: any BiometricUnlocking
    private let defaults: UserDefaults
    private let now: () -> ContinuousClock.Instant
    private let clearCredentials: () throws -> Void
    private let clearDeviceReminders: @MainActor () async -> Void
    private var lastActivity: ContinuousClock.Instant
    private var timer: Task<Void, Never>?
    private var retirement: Task<Void, Never>?
    private static let intervalKey = "privacy.lockMinutes"

    init(vault: any BiometricUnlocking = BiometricVault(),
         defaults: UserDefaults = .standard,
         now: @escaping () -> ContinuousClock.Instant = { .now },
         clearDeviceReminders: @escaping @MainActor () async -> Void = { await RhythmReminders.clear() },
         clearCredentials: @escaping () throws -> Void = { try KeychainTokenStore().deleteTokens() }) {
        self.vault = vault
        self.defaults = defaults
        self.now = now
        self.clearCredentials = clearCredentials
        self.clearDeviceReminders = clearDeviceReminders
        lastActivity = now()
        let stored = defaults.integer(forKey: Self.intervalKey)
        minutes = (2...5).contains(stored) ? stored : 2
        #if DEBUG
        // Only force the closed state. No simulated proof or authentication bypass.
        if AppConfiguration.current.apiBaseURL.host == "127.0.0.1",
           ProcessInfo.processInfo.environment["COPE_TEST_FORCE_LOCK"] == "1" {
            enabled = true
            return
        }
        #endif
        do {
            enabled = try vault.isEnabled()
            if !enabled { open() }
        } catch {
            enabled = true
            message = "Unlock your device and try again, or sign in again."
        }
    }

    func setMinutes(_ value: Int) {
        guard session != nil, (2...5).contains(value) else { return }
        minutes = value
        defaults.set(value, forKey: Self.intervalKey)
        schedule()
    }

    func setEnabled(_ value: Bool) async {
        guard !busy, session != nil, value != enabled else { return }
        busy = true
        defer { busy = false }
        message = nil
        do {
            if value {
                try await vault.enable()
            } else {
                try await vault.unlock()
                guard session != nil, !Task.isCancelled else { return }
                try vault.disable()
            }
            enabled = value
            lastActivity = now()
            schedule()
        } catch {
            message = "App lock was not changed. Check biometric settings and try again."
        }
    }

    func activity() {
        guard enabled, session != nil else { return }
        checkDeadline()
        if session != nil { lastActivity = now() }
    }

    func checkDeadline() {
        guard enabled, session != nil else { return }
        if now() >= deadline { lock() }
    }

    private var deadline: ContinuousClock.Instant { lastActivity.advanced(by: .seconds(minutes * 60)) }

    private func schedule() {
        timer?.cancel()
        guard enabled, session != nil else { return }
        let due = deadline
        timer = Task { [weak self] in
            do { try await ContinuousClock().sleep(until: due) } catch { return }
            guard let self, !Task.isCancelled else { return }
            self.checkDeadline()
            if self.session != nil { self.schedule() }
        }
    }

    func lock() {
        guard enabled, let current = session else { return }
        timer?.cancel()
        message = nil
        DictationPrivacy.stopForPrivacyLock()
        current.clearForPrivacyLock()
        session = nil
        let api = current.apiClient
        retirement = Task { await api.retireForPrivacyLock() }
    }

    func unlock() async {
        guard session == nil, !busy else { return }
        busy = true
        defer { busy = false }
        message = nil
        await retirement?.value
        do {
            try await vault.unlock()
            guard !Task.isCancelled else { return }
            open()
        } catch BiometricFailure.cancelled {
            return
        } catch BiometricFailure.reauthenticationRequired {
            message = "Your biometric key is no longer available. Sign in again to reset app lock."
        } catch {
            message = "Couldn’t unlock COPE. Try again or sign in again."
        }
    }

    /// Never restore the previous account when recovering a changed enrollment.
    /// Preserve encrypted pending entries, which are scoped to the patient UUID.
    func recover() async {
        guard session == nil, !busy else { return }
        busy = true
        defer { busy = false }
        await retirement?.value
        do {
            try clearCredentials()
            // Keep account-specific drafts and preferences. A subsequent
            // sign-in must not inherit deliveries scheduled by the last user.
            await clearDeviceReminders()
            QuickLogRouter.shared.clear()
            try vault.disable()
            enabled = false
            open()
        } catch {
            message = "Unable to reset app lock. Unlock your device and try again."
        }
    }

    private func open() {
        message = nil
        lastActivity = now()
        session = SessionViewModel()
        schedule()
    }
}
