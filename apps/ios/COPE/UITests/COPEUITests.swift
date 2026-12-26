import XCTest

final class COPEUITests: XCTestCase {
    private var app: XCUIApplication!

    @MainActor
    override func setUp() async throws {
        continueAfterFailure = false

        app = XCUIApplication()
        app.launchEnvironment["COPE_UI_TEST_DISABLE_SESSION_RESTORE"] = "1"
        app.launchEnvironment["COPE_API_BASE_URL"] = ProcessInfo.processInfo.environment["COPE_UI_TEST_API_BASE_URL"] ?? "http://127.0.0.1:65535"
    }

    override func tearDownWithError() throws {
        app = nil
    }

    @MainActor
    private func capture(_ name: String) {
        guard ProcessInfo.processInfo.environment["COPE_CAPTURE_FIXTURE_UI"] == "1",
              app.launchEnvironment["COPE_API_BASE_URL"] == "http://127.0.0.1:38421" else { return }
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "COPE-" + name
        image.lifetime = .keepAlways
        add(image)
    }

    @MainActor
    private func openSignIn() {
        app.launch()
        let signInLink = app.buttons["I already have an account"]
        XCTAssertTrue(signInLink.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["welcome.beta-notice"].exists)
        XCTAssertFalse(app.buttons["Unlock with Face ID"].exists)
        if name.contains("testWelcome") { capture("Welcome") }
        XCTAssertTrue(signInLink.wait(for: \.isHittable, toEqual: true, timeout: 15))
        signInLink.tap()
        XCTAssertTrue(app.textFields["login.email"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func waitForText(_ text: String, in field: XCUIElement) {
        // UI automation can return before iOS publishes the last keystroke.
        let typed = expectation(for: NSPredicate(format: "value == %@", text), evaluatedWith: field)
        wait(for: [typed], timeout: 15)
    }

    @MainActor
    private func assertDictationAvailable(for field: String) {
        let button = app.buttons["dictation.\(field)"]
        XCTAssertTrue(button.waitForExistence(timeout: 5))
        XCTAssertEqual(button.label, "Dictate \(field)")
        XCTAssertTrue(button.isEnabled)
        // Avoid triggering microphone or speech authorization in fixture tests.
    }

    @MainActor
    private func assertNoDictationOnCredentials() {
        let dictationButtons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "dictation."))
        XCTAssertEqual(dictationButtons.count, 0)
    }

    @MainActor
    func testLockedScreenOffersAccessibleOfflineHelpWithoutAccountContent() {
        app.launchEnvironment["COPE_TEST_FORCE_LOCK"] = "1"
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:65535"
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        app.launch()
        let unlock = app.buttons["privacy.unlock"]
        XCTAssertTrue(unlock.waitForExistence(timeout: 12))
        XCTAssertEqual(unlock.label, "Unlock COPE")
        XCTAssertGreaterThanOrEqual(unlock.frame.height, 44)
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].exists)
        XCTAssertFalse(app.buttons["today.begin"].exists)
        XCTAssertFalse(app.textFields["login.email"].exists)
        app.buttons["privacy.recover"].tap()
        XCTAssertTrue(app.alerts["Reset app lock?"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        XCTAssertTrue(unlock.exists)
        XCTAssertFalse(app.buttons["today.begin"].exists)
    }

    @MainActor
    func testWelcomeOpensSyntheticAccountLogin() {
        openSignIn()
        capture("Login")
        XCTAssertTrue(app.staticTexts["login.beta-notice"].exists)
        XCTAssertFalse(app.buttons["login.demo.patient.button"].exists)
        XCTAssertTrue(app.staticTexts["login.title"].exists)
        XCTAssertTrue(app.textFields["login.email"].exists)
        XCTAssertTrue(app.secureTextFields["login.password"].exists)
        assertNoDictationOnCredentials()
        XCTAssertTrue(app.buttons["login.sign-in.button"].exists)
    }

    @MainActor
    func testSignInValidationStaysLocalWithoutBackend() {
        openSignIn()

        app.buttons["login.sign-in.button"].tap()

        XCTAssertTrue(app.staticTexts["Enter your email and password."].waitForExistence(timeout: 2))
    }

    @MainActor
    func testRegistrationModeExposesInviteFixtureFields() {
        openSignIn()
        let registerSegment = app.segmentedControls.buttons["Register"]
        XCTAssertTrue(registerSegment.waitForExistence(timeout: 5))

        registerSegment.tap()

        XCTAssertTrue(app.textFields["register.invite-code"].waitForExistence(timeout: 2))
        XCTAssertTrue(app.textFields["register.first-name"].exists)
        XCTAssertTrue(app.textFields["register.last-name"].exists)
        XCTAssertTrue(app.textFields["register.email"].exists)
        XCTAssertTrue(app.secureTextFields["register.password"].exists)
        XCTAssertTrue(app.secureTextFields["register.confirm-password"].exists)
        assertNoDictationOnCredentials()
        XCTAssertTrue(app.buttons["register.create-account.button"].exists)
    }

    @MainActor
    func testLocalConsentAndIntake() throws {
        guard ProcessInfo.processInfo.environment["COPE_RUN_FIXTURE_UI"] == "1" else {
            throw XCTSkip("Run scripts/ios-beta-test.sh to test onboarding.")
        }
        app.launchEnvironment["COPE_UI_TEST_DISABLE_SESSION_RESTORE"] = nil
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:38421"
        app.launchEnvironment["COPE_TEST_EMAIL"] = "consent@example.invalid"
        app.launchEnvironment["COPE_TEST_PASSWORD"] = "fixture-only"
        app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = "1"
        app.launch()
        app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = nil
        app.launchEnvironment["COPE_TEST_PASSWORD"] = nil
        XCTAssertTrue(app.staticTexts["Consent"].waitForExistence(timeout: 12))
        XCTAssertFalse(app.buttons["today.begin"].exists)
        let next = app.buttons["Continue"]
        capture("Consent")
        XCTAssertFalse(next.isEnabled)
        for i in 0..<2 {
            let toggle = app.switches.element(boundBy: i)
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        }
        XCTAssertTrue(next.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        next.tap()
        let concern = app.textViews["intake.concern"]
        XCTAssertTrue(concern.waitForExistence(timeout: 8))
        assertDictationAvailable(for: "primary concern")
        capture("Intake")
        concern.tap()
        concern.typeText("Fictional sleep tracking")
        waitForText("Fictional sleep tracking", in: concern)
        app.buttons["Complete Intake"].tap()
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 8))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testLocalCheckInEntryPoints() throws {
        guard ProcessInfo.processInfo.environment["COPE_RUN_FIXTURE_UI"] == "1" else {
            throw XCTSkip("Start scripts/ios-beta-fixture.mjs to run check-in UI tests.")
        }
        for (account, button) in [("tester", "today.begin"), ("fresh", "Start check-in")] {
            if app.state != .notRunning { app.terminate() }
            app.launchEnvironment["COPE_UI_TEST_DISABLE_SESSION_RESTORE"] = nil
            app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:38421"
            app.launchEnvironment["COPE_TEST_EMAIL"] = account + "@example.invalid"
            app.launchEnvironment["COPE_TEST_PASSWORD"] = "fixture-only"
            app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = "1"
            app.launch()
            app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = nil
            app.launchEnvironment["COPE_TEST_PASSWORD"] = nil
            let entry = app.buttons[button]
            XCTAssertTrue(entry.waitForExistence(timeout: 15))
            if account == "tester" { capture("Today") }
            entry.tap()
            let note = app.descendants(matching: .any)["checkin.note"]
            let sample = "Fictional walk"
            for step in 1...5 {
                let next = app.buttons["checkin.next"]
                XCTAssertTrue(next.waitForExistence(timeout: 5))
                if step == 5 {
                    assertDictationAvailable(for: "check-in notes")
                    XCTAssertTrue(note.waitForExistence(timeout: 5))
                }
                if account == "tester" { capture("CheckIn-\(step)") }
                if step == 5 && account == "tester" {
                    note.tap()
                    note.typeText(sample)
                    waitForText(sample, in: note)
                }
                next.tap()
            }
            if account == "tester" {
                XCTAssertTrue(app.alerts["Submission unconfirmed"].waitForExistence(timeout: 20))
                app.buttons["Review answers"].tap()
                waitForText(sample, in: note)
                app.buttons["checkin.next"].tap()
            }
            let confirmed = app.buttons["today.begin"]
            let submitted = NSPredicate(format: "label CONTAINS %@", "Check-in submitted")
            let check = expectation(for: submitted, evaluatedWith: confirmed)
            wait(for: [check], timeout: 12)
            app.terminate()
            app.launch()
            let restored = expectation(for: submitted, evaluatedWith: confirmed)
            wait(for: [restored], timeout: 15)
            app.buttons["Care"].tap()
            XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
            if account == "tester" { capture("Care") }
            app.buttons["You"].tap()
            if account == "tester" {
                capture("Profile")
                app.buttons["privacy.settings"].tap()
                XCTAssertTrue(app.switches["privacy.biometry"].waitForExistence(timeout: 8))
                app.buttons["Done"].tap()
            }
            app.buttons["Sign out"].tap()
            app.buttons.matching(identifier: "Sign out").allElementsBoundByIndex.last?.tap()
            XCTAssertTrue(app.buttons["I already have an account"].waitForExistence(timeout: 6))
        }
    }

    @MainActor
    func testSyntheticPatientLoginAgainstBackendWhenEnabled() throws {
        let environment = ProcessInfo.processInfo.environment
        guard environment["COPE_RUN_BACKEND_LOGIN_UI_TEST"] == "1" else {
            throw XCTSkip("Backend login UI test is opt-in.")
        }

        // Use a dedicated, fully onboarded synthetic account on an isolated test service.
        let url = try XCTUnwrap(environment["COPE_UI_TEST_API_BASE_URL"].flatMap { URL(string: $0) })
        guard let host = url.host,
              url.scheme == "https" || (url.scheme == "http" && ["localhost", "127.0.0.1"].contains(host)),
              host.lowercased() != "cope.acumenus.net" else {
            return XCTFail("Provide a dedicated HTTPS test host or loopback test service.")
        }
        let email = try XCTUnwrap(environment["COPE_UI_TEST_EMAIL"])
        let password = try XCTUnwrap(environment["COPE_UI_TEST_PASSWORD"])
        guard !email.isEmpty, !password.isEmpty else {
            return XCTFail("Synthetic test credentials are required.")
        }

        openSignIn()
        let emailField = app.textFields["login.email"]
        emailField.tap()
        emailField.typeText(email)
        waitForText(email, in: emailField)
        let passwordField = app.secureTextFields["login.password"]
        passwordField.tap()
        passwordField.typeText(password)
        let submit = app.buttons["login.sign-in.button"]
        if !submit.isHittable { app.swipeUp() }
        submit.tap()

        XCTAssertTrue(app.buttons["Start check-in"].waitForExistence(timeout: 15))
    }
}
