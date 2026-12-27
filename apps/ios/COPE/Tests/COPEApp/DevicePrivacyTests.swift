import XCTest
@testable import COPE

@MainActor
private final class TestVault: BiometricUnlocking {
    var enrolled = true
    var failure: BiometricFailure?
    var readFailed = false
    var actions = [String]()
    func isEnabled() throws -> Bool {
        if readFailed { throw BiometricFailure.unavailable }
        return enrolled
    }
    func enable() async throws {
        try await unlock()
        enrolled = true
    }
    func unlock() async throws {
        actions.append("proof")
        if let failure { throw failure }
    }
    func disable() throws {
        actions.append("disable")
        enrolled = false
    }
}

@MainActor
final class DevicePrivacyTests: XCTestCase {
    private func preferences() -> UserDefaults {
        let name = "privacy.test." + UUID().uuidString
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        return UserDefaults(suiteName: name)!
    }

    func testColdStartFailsClosedAndCancellationNeverRestores() async {
        let vault = TestVault()
        vault.readFailed = true
        let privacy = DevicePrivacy(vault: vault, defaults: preferences())
        XCTAssertNil(privacy.session)
        vault.readFailed = false
        vault.failure = .cancelled
        await privacy.unlock()
        XCTAssertNil(privacy.session)
        vault.failure = nil
        await privacy.unlock()
        XCTAssertNotNil(privacy.session)
    }

    func testEnrollmentChangeRequiresClearingSavedSessionBeforeDisabling() async {
        let vault = TestVault()
        vault.failure = .reauthenticationRequired
        let privacy = DevicePrivacy(vault: vault, defaults: preferences(), clearDeviceReminders: {
            vault.actions.append("reminders")
        }, clearCredentials: {
            vault.actions.append("clear")
        })
        await privacy.unlock()
        XCTAssertNil(privacy.session)
        XCTAssertNotNil(privacy.message)
        await privacy.recover()
        XCTAssertEqual(vault.actions, ["proof", "clear", "reminders", "disable"])
        XCTAssertFalse(privacy.enabled)
        XCTAssertEqual(privacy.session?.isAuthenticated, false)
    }

    func testFailedCredentialDeletionCannotOpenOrDisableLock() async {
        let vault = TestVault()
        let privacy = DevicePrivacy(vault: vault, defaults: preferences(), clearDeviceReminders: {
            XCTFail("A failed credential reset must leave device reminders untouched.")
        }, clearCredentials: {
            throw BiometricFailure.unavailable
        })
        await privacy.recover()
        XCTAssertNil(privacy.session)
        XCTAssertTrue(vault.enrolled)
        XCTAssertTrue(vault.actions.isEmpty)
    }

    func testOptInLocksAtDeadlineAndRetiresClientBeforeReopening() async throws {
        final class Clock { var now = ContinuousClock.now }
        let clock = Clock()
        let vault = TestVault()
        vault.enrolled = false
        let defaults = preferences()
        let privacy = DevicePrivacy(vault: vault, defaults: defaults, now: { clock.now })
        let old = try XCTUnwrap(privacy.session)
        old.errorMessage = "private"
        clock.now += .seconds(600)
        privacy.checkDeadline()
        XCTAssertTrue(privacy.session === old)
        await privacy.setEnabled(true)
        privacy.setMinutes(5)
        privacy.setMinutes(0)
        XCTAssertEqual(privacy.minutes, 5)
        clock.now += .seconds(299)
        privacy.activity()
        clock.now += .seconds(299)
        privacy.checkDeadline()
        XCTAssertTrue(privacy.session === old)
        clock.now += .seconds(1)
        privacy.activity()
        XCTAssertNil(privacy.session)
        XCTAssertNil(old.errorMessage)
        await privacy.unlock()
        XCTAssertNotNil(privacy.session)
        XCTAssertFalse(privacy.session === old)
        do {
            _ = try await old.apiClient.restoreSession()
            XCTFail("Retired client could restore a session")
        } catch is CancellationError {}
        XCTAssertEqual(DevicePrivacy(vault: vault, defaults: defaults).minutes, 5)
    }

    func testCannotDisableWithoutFreshProof() async {
        let vault = TestVault()
        let privacy = DevicePrivacy(vault: vault, defaults: preferences())
        await privacy.unlock()
        vault.failure = .cancelled
        await privacy.setEnabled(false)
        XCTAssertTrue(privacy.enabled)
        XCTAssertTrue(vault.enrolled)
        vault.failure = nil
        await privacy.setEnabled(false)
        XCTAssertFalse(privacy.enabled)
        XCTAssertFalse(vault.enrolled)
    }
}
