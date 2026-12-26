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
    private func waitForValue(_ value: String, in field: XCUIElement) {
        // Accessibility snapshots can lag behind typing and control changes.
        let updated = expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: field)
        wait(for: [updated], timeout: 15)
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
        let started = ProcessInfo.processInfo.systemUptime
        launchFixture("consent")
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
        waitForValue("Fictional sleep tracking", in: concern)
        app.buttons["Complete Intake"].tap()
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 8))
        tapLoopButton("week.quick")
        XCTAssertTrue(app.staticTexts["checkin.step.quick"].waitForExistence(timeout: 8))
        if waveOneFixture {
            for key in ["mood.6", "sleep.7", "anxiety.4", "next"] { choose(key) }
            expectSubmitted()
            print("Onboarding through first Quick save seconds \(ProcessInfo.processInfo.systemUptime - started)")
        }
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 8))
    }

    private var waveOneFixture: Bool {
        ProcessInfo.processInfo.environment["COPE_RUN_WAVE1_UI"] == "1"
    }

    @MainActor
    private func launchFixture(_ account: String) {
        if app.state != .notRunning { app.terminate() }
        app.launchEnvironment["COPE_UI_TEST_DISABLE_SESSION_RESTORE"] = nil
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:38421"
        app.launchEnvironment["COPE_TEST_EMAIL"] = account + "@example.invalid"
        app.launchEnvironment["COPE_TEST_PASSWORD"] = "fixture-only"
        app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = "1"
        app.launch()
        // Relaunch must exercise Keychain restoration, never another fixture sign-in.
        app.launchEnvironment["COPE_RESET_LOOPBACK_SESSION"] = nil
        app.launchEnvironment["COPE_TEST_EMAIL"] = nil
        app.launchEnvironment["COPE_TEST_PASSWORD"] = nil
        if account != "consent" { XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 15)) }
    }

    @MainActor
    private func expectStep(_ key: String) {
        XCTAssertTrue(app.staticTexts["checkin.step.\(key)"].waitForExistence(timeout: 8),
                      "Expected check-in step \(key)")
    }

    @MainActor
    private func choose(_ key: String) {
        let button = app.buttons["checkin.\(key)"]
        XCTAssertTrue(button.waitForExistence(timeout: 8), "Missing control \(key)")
        XCTAssertTrue(button.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        button.tap()
    }

    @MainActor
    private func fillQuick(poleEnabled: Bool) {
        expectStep("quick")
        XCTAssertTrue(app.buttons["checkin.heavy"].exists)
        XCTAssertFalse(app.buttons["checkin.next"].isEnabled)
        choose("mood.6")
        choose("sleep.7")
        choose("anxiety.4")
        let elevated = app.buttons["checkin.mania.5"]
        if poleEnabled {
            XCTAssertTrue(elevated.exists)
            XCTAssertFalse(app.buttons["checkin.next"].isEnabled)
            choose("mania.5")
        } else {
            XCTAssertFalse(elevated.exists)
        }
        XCTAssertTrue(app.buttons["checkin.next"].wait(for: \.isEnabled, toEqual: true, timeout: 5))
    }

    @MainActor
    private func fillFull(hasQuickAnswers: Bool) {
        // Neither full-mode fixture account tracks elevated energy.
        // A wrong extra step or a lost Quick answer should fail at its own screen.
        for key in ["mood", "feelings", "sleep", "energy", "anxiety", "body", "triggers", "safety"] {
            expectStep(key)
            if !hasQuickAnswers {
                switch key {
                case "mood": choose("mood.6")
                case "sleep": choose("sleep.7")
                case "anxiety": choose("anxiety.4")
                case "safety":
                    choose("safety.1")
                    // Assert availability without opening a real call or message.
                    XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
                    XCTAssertTrue(app.buttons["Text HOME to 741741"].exists)
                default: break
                }
            }
            capture("Full-\(key)")
            choose("next")
        }
        expectStep("reflection")
        assertDictationAvailable(for: "check-in notes")
        capture("Full-reflection")
    }

    @MainActor
    private func expectSubmitted(detail: String? = nil) {
        let hero = app.buttons["today.begin"]
        let submitted = NSPredicate(format: "label CONTAINS %@", "Check-in submitted")
        let check = expectation(for: submitted, evaluatedWith: hero)
        wait(for: [check], timeout: 15)
        if let detail { XCTAssertTrue(hero.label.contains(detail), hero.label) }
    }

    @MainActor
    func testLocalCheckInEntryPoints() throws {
        guard ProcessInfo.processInfo.environment["COPE_RUN_FIXTURE_UI"] == "1" else {
            throw XCTSkip("Start the synthetic iOS fixture to run check-in UI tests.")
        }
        for (account, button) in [("tester", "today.begin"), ("fresh", "Start check-in")] {
            launchFixture(account)
            let entry = app.buttons[button]
            XCTAssertTrue(entry.waitForExistence(timeout: 15))
            if account == "tester" { capture("Today") }
            entry.tap()
            // The original loopback fixture has no tracking profile. Its safe default is Quick.
            fillQuick(poleEnabled: waveOneFixture && account == "fresh")
            capture("Quick-\(account)")
            if account == "tester" {
                choose("full")
                fillFull(hasQuickAnswers: true)
                let note = app.descendants(matching: .any)["checkin.note"]
                let sample = "Fictional walk"
                XCTAssertTrue(note.waitForExistence(timeout: 5))
                note.tap()
                note.typeText(sample)
                waitForValue(sample, in: note)
                choose("next")
                XCTAssertTrue(app.alerts["Submission unconfirmed"].waitForExistence(timeout: 20))
                app.buttons["Review answers"].tap()
                waitForValue(sample, in: note)
            }
            choose("next")
            expectSubmitted()
            app.terminate()
            app.launch()
            expectSubmitted()
            app.buttons["Care"].tap()
            XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
            if account == "tester" { capture("Care") }
            app.buttons["You"].tap()
            if account == "tester" {
                capture("Profile")
                let privacyBtn = app.buttons["privacy.settings"]
                if !privacyBtn.isHittable { app.swipeUp() }
                privacyBtn.tap()
                XCTAssertTrue(app.switches["privacy.biometry"].waitForExistence(timeout: 8))
                app.buttons["Done"].tap()
            }
            app.buttons["Sign out"].tap()
            app.buttons.matching(identifier: "Sign out").allElementsBoundByIndex.last?.tap()
            XCTAssertTrue(app.buttons["I already have an account"].waitForExistence(timeout: 6))
        }
    }

    @MainActor
    func testHeavyDayRequiresConfirmationAndCanUpgradeSameDay() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the Wave 1 synthetic fixture.") }
        launchFixture("heavy")
        app.buttons["today.begin"].tap()
        expectStep("quick")
        choose("heavy")
        expectStep("heavyDay")
        XCTAssertTrue(app.buttons["checkin.mood.6"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].exists)
        capture("HeavyDay")
        choose("next")
        expectSubmitted(detail: "Add more detail")
        app.terminate()
        app.launch()
        expectSubmitted(detail: "Add more detail")
        app.buttons["today.begin"].tap()
        fillFull(hasQuickAnswers: false)
        choose("next")
        XCTAssertTrue(app.staticTexts["checkin.step.reflection"].waitForNonExistence(timeout: 15))
        expectSubmitted(detail: "Full check-in")
        app.terminate()
        app.launch()
        expectSubmitted(detail: "Full check-in")
    }

    @MainActor
    func testNewerServerEntryRequiresExplicitReconciliation() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the Wave 1 synthetic fixture.") }
        launchFixture("collision")
        app.buttons["today.begin"].tap()
        fillQuick(poleEnabled: false)
        choose("next")
        XCTAssertTrue(app.alerts["Submission unconfirmed"].waitForExistence(timeout: 12))
        app.buttons["Review answers"].tap()
        app.buttons["Close"].tap()
        let hero = app.buttons["today.begin"]
        XCTAssertTrue(hero.waitForExistence(timeout: 8))
        hero.tap()
        let review = app.buttons["Review my answers"]
        XCTAssertTrue(review.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Server mood · 8/10"].exists)
        XCTAssertTrue(app.staticTexts["This iPhone · mood 6/10"].exists)
        review.tap()
        XCTAssertTrue(review.waitForNonExistence(timeout: 8))
        XCTAssertFalse(hero.label.contains("Check-in submitted"))
        hero.tap()
        expectStep("quick")
        choose("next")
        expectSubmitted()
    }

    @MainActor
    func testLostSubmitResponseReplaysOnlySubmitOnReopen() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the Wave 1 synthetic fixture.") }
        launchFixture("lostack")
        app.buttons["today.begin"].tap()
        fillQuick(poleEnabled: false)
        choose("next")
        XCTAssertTrue(app.alerts["Submission unconfirmed"].waitForExistence(timeout: 20))
        app.terminate()
        app.launch()
        expectSubmitted()
        // The fixture refuses a second save or a different submit key.
        XCTAssertFalse(app.buttons["today.begin"].label.contains("Resume"))
    }

    @MainActor
    func testQuickCheckInTiming() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the Wave 1 synthetic fixture.") }
        var samples = [Double]()
        for index in 1...3 {
            launchFixture("timing\(index)")
            let start = ProcessInfo.processInfo.systemUptime
            app.buttons["today.begin"].tap()
            for key in ["mood.6", "sleep.7", "anxiety.4", "next"] {
                let control = app.buttons["checkin.\(key)"]
                if !control.exists { XCTAssertTrue(control.waitForExistence(timeout: 8)) }
                control.tap()
            }
            expectSubmitted()
            samples.append(ProcessInfo.processInfo.systemUptime - start)
        }
        // Report separately from functional tests. Host contention can distort simulator timings.
        print("Quick check-in simulator seconds \(samples), median \(samples.sorted()[1])")
    }

    @MainActor
    func testTrackingPreferenceConflictRefreshesBeforeExplicitRetry() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the Wave 1 synthetic fixture.") }
        launchFixture("prefs")
        app.buttons["You"].tap()
        app.buttons["tracking.settings"].tap()
        let mode = app.switches["tracking.default"]
        XCTAssertTrue(mode.waitForExistence(timeout: 8))
        XCTAssertEqual(mode.value as? String, "0")
        let save = app.buttons["tracking.save"]
        for attempt in 1...2 {
            mode.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
            waitForValue("1", in: mode)
            XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 5))
            save.tap()
            if attempt == 1 {
                XCTAssertTrue(app.staticTexts["tracking.conflict"].waitForExistence(timeout: 10))
                waitForValue("0", in: mode)
            }
        }
        XCTAssertTrue(save.waitForNonExistence(timeout: 10))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 15))
        app.buttons["today.begin"].tap()
        expectStep("mood")
        XCTAssertTrue(app.buttons["checkin.heavy"].exists)
    }

    @MainActor
    private func launchLoops() throws {
        guard waveOneFixture || ProcessInfo.processInfo.environment["COPE_RUN_WAVE2_UI"] == "1" else {
            throw XCTSkip("Requires the synthetic loops account.")
        }
        launchFixture("loops")
    }

    @MainActor
    private func tapLoopButton(_ name: String) {
        let button = app.buttons[name].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 10), "Missing button: \(name)")
        XCTAssertTrue(button.wait(for: \.isEnabled, toEqual: true, timeout: 8))
        button.tap()
    }

    @MainActor
    private func clinic(_ tool: String) throws {
        guard waveOneFixture else { throw XCTSkip("Requires local clinic fixture") }
        launchFixture("clinic")
        tapLoopButton("today." + tool)
    }

    @MainActor
    func testClinicMedication() throws {
        try clinic("meds")
        let note = app.textFields["meds.note"]
        XCTAssertTrue(note.waitForExistence(timeout: 10))
        note.tap()
        note.typeText("Fixture note")
        tapLoopButton("meds.taken")
        XCTAssertTrue(app.staticTexts["Taken today"].waitForExistence(timeout: 8))
        tapLoopButton("meds.skipped")
        XCTAssertTrue(app.staticTexts["Skipped today"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testClinicVisit() throws {
        try clinic("visit")
        let toggle = app.switches["visit.share"].firstMatch
        for attempt in 1...2 {
            XCTAssertTrue(toggle.waitForExistence(timeout: 8))
            let save = app.buttons["visit.save"]
            if !save.isHittable || toggle.frame.midY > app.frame.height * 0.75 { app.swipeUp() }
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
            XCTAssertTrue(save.wait(for: \.label, toEqual: "Save and share included topics", timeout: 6))
            tapLoopButton("visit.save")
            if attempt == 1 {
                XCTAssertTrue(save.wait(for: \.label, toEqual: "Save private agenda", timeout: 10))
                XCTAssertTrue(app.staticTexts["Private agenda"].exists)
            }
        }
        XCTAssertTrue(app.staticTexts["Shared with your care team"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testClinicJournal() throws {
        try clinic("journal")
        let text = app.textViews["journal.body"]
        XCTAssertTrue(text.waitForExistence(timeout: 10))
        let pill = app.staticTexts["journal.visibility"]
        XCTAssertEqual(pill.label, "Private")
        XCTAssertTrue(app.buttons["dictation.journal"].exists)
        text.tap()
        text.typeText("Fictional journal entry")
        tapLoopButton("journal.save")
        tapLoopButton("journal.share")
        tapLoopButton("Share entry")
        XCTAssertTrue(pill.wait(for: \.label, toEqual: "Shared", timeout: 10))
        tapLoopButton("journal.share")
        XCTAssertTrue(pill.wait(for: \.label, toEqual: "Private", timeout: 10))
    }

    @MainActor
    func testLiveInsightsWindow() throws {
        try launchLoops()
        tapLoopButton("Insights")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
        tapLoopButton("30 days")
        XCTAssertTrue(app.staticTexts["insights.pattern.sleep"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["insights.empty"].exists)
        XCTAssertFalse(app.buttons["insights.reflection"].exists)
        tapLoopButton("14 days")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testLiveMessageReply() throws {
        try launchLoops()
        tapLoopButton("Care")
        tapLoopButton("messages.thread")
        tapLoopButton("messages.reply.steady")
        tapLoopButton("messages.send")
        XCTAssertTrue(app.staticTexts["Sent"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["About the same"].exists)
        XCTAssertFalse(app.buttons["messages.reply.steady"].exists)
        XCTAssertFalse(app.staticTexts["Read"].exists)
        XCTAssertFalse(app.staticTexts["Acknowledged"].exists)
    }

    @MainActor
    func testLiveSafetyPlanSignature() throws {
        try launchLoops()
        tapLoopButton("Care")
        tapLoopButton("care.plan")
        tapLoopButton("plan.sign")
        tapLoopButton("Sign plan")
        XCTAssertTrue(app.staticTexts["Signed by you"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testLiveTrustControls() throws {
        try launchLoops()
        tapLoopButton("You")
        tapLoopButton("trust.settings")
        tapLoopButton("trust.access")
        XCTAssertTrue(app.staticTexts["Fixture clinician"].waitForExistence(timeout: 10))
        app.navigationBars.buttons.firstMatch.tap()
        tapLoopButton("trust.consents")
        let ai = app.switches["trust.consent.ai_insights"].firstMatch
        XCTAssertTrue(ai.waitForExistence(timeout: 10))
        XCTAssertEqual(ai.value as? String, "0")
        ai.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        waitForValue("1", in: ai)
        app.navigationBars.buttons.firstMatch.tap()
        tapLoopButton("trust.export")
        XCTAssertTrue(app.staticTexts["No previous export requests."].waitForExistence(timeout: 10))
        app.navigationBars.buttons.firstMatch.tap()
        tapLoopButton("trust.delete")
        tapLoopButton("trust.delete.request")
        let confirmation = app.alerts["Delete my account?"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
        confirmation.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["trust.delete.request"].exists)
        // The loops fixture always runs on 127.0.0.1 with a synthetic account.
        tapLoopButton("trust.delete.request")
        confirmation.buttons["Request deletion"].tap()
        XCTAssertTrue(app.alerts["Deletion request received"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["trust.settings"].exists)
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
        waitForValue(email, in: emailField)
        let passwordField = app.secureTextFields["login.password"]
        passwordField.tap()
        passwordField.typeText(password)
        let submit = app.buttons["login.sign-in.button"]
        if !submit.isHittable { app.swipeUp() }
        submit.tap()

        XCTAssertTrue(app.buttons["Start check-in"].waitForExistence(timeout: 15))
    }
}
