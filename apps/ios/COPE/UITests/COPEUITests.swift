import UIKit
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
              let server = app.launchEnvironment["COPE_API_BASE_URL"],
              ["http://127.0.0.1:38421", "http://127.0.0.1:65535"].contains(server) else { return }
        // Only the opt-in local screenshot run needs to wait for cover transitions.
        Thread.sleep(forTimeInterval: 0.55)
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
        if name.contains("testWelcome") {
            checkBrandBesideSupport("welcome.support")
            capture("Welcome")
        }
        XCTAssertTrue(signInLink.wait(for: \.isHittable, toEqual: true, timeout: 15))
        signInLink.tap()
        XCTAssertTrue(app.textFields["login.email"].waitForExistence(timeout: 5))
    }

    @MainActor
    private func checkBrandBesideSupport(_ identifier: String) {
        let names = app.staticTexts.matching(identifier: "cope.wordmark")
        XCTAssertEqual(names.count, 1)
        XCTAssertEqual(names.element.label, "COPE")
        XCTAssertFalse(app.images["CopeMark"].exists)
        let support = app.buttons[identifier]
        XCTAssertTrue(support.isHittable)
        XCTAssertFalse(names.element.frame.intersects(support.frame))
    }

    @MainActor
    private func waitForValue(_ value: String, in field: XCUIElement) {
        // Accessibility snapshots can lag behind typing and control changes.
        let updated = expectation(for: NSPredicate(format: "value == %@", value), evaluatedWith: field)
        wait(for: [updated], timeout: 15)
    }

    /// A Form can replace the inherited switch style with its link tint. Check
    /// the rendered control in the synthetic account, including the native track.
    @MainActor
    private func checkSwitchContrast(_ toggle: XCUIElement) throws {
        let image = try XCTUnwrap(toggle.screenshot().image.cgImage)
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.linearSRGB))
        var data = [UInt8](repeating: 0, count: image.width * image.height * 4)
        try data.withUnsafeMutableBytes { bytes in
            let context = try XCTUnwrap(CGContext(
                data: bytes.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: image.width * 4, space: space,
                bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
            ))
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        var luminance = 0.0
        var count = 0
        // Only the on-track is saturated blue in this otherwise neutral row.
        for i in stride(from: 0, to: data.count, by: 4) {
            let r = Double(data[i]), g = Double(data[i + 1]), b = Double(data[i + 2])
            guard b - r > 45, b - g > 15 else { continue }
            luminance += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
            count += 1
        }
        guard count > 0 else { return XCTFail("The enabled switch needs a blue track.") }
        let contrastWithWhiteThumb = 1.05 / (luminance / Double(count) + 0.05)
        XCTAssertGreaterThanOrEqual(contrastWithWhiteThumb, 3, "The white switch thumb must remain visible.")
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
    private func assertVoiceEntryExcludesSecrets(allowed: Set<String>) {
        let dictationButtons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "dictation."))
        XCTAssertEqual(Set(dictationButtons.allElementsBoundByIndex.map(\.identifier)), allowed)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "by voice")).firstMatch.exists)
    }

    @MainActor
    private func tapMicrophone(_ field: String, stop: Bool = false) {
        let button = app.buttons["dictation.\(field)"].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 8))
        XCTAssertTrue(button.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        if stop {
            let listening = NSPredicate(format: "label BEGINSWITH %@", "Stop dictating")
            wait(for: [expectation(for: listening, evaluatedWith: button)], timeout: 6)
        }
        button.tap()
    }

    @MainActor
    func testPauseAndSupportAreAvailableBeforeSignIn() {
        app.launch()
        tapLoopButton("welcome.pause")
        XCTAssertFalse(app.textFields["login.email"].exists)
        XCTAssertTrue(app.buttons["pause.touch"].waitForExistence(timeout: 8))
        capture("Take-a-pause")
        tapLoopButton("pause.next")
        XCTAssertTrue(app.buttons["pause.look"].isSelected)
        tapLoopButton("pause.back")
        tapLoopButton("pause.listen")
        tapLoopButton("pause.support")
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
        tapLoopButton("Back")
        tapLoopButton("pause.finish")
        tapLoopButton("welcome.support")
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
        capture("Crisis-support")
        tapLoopButton("Back")
        tapLoopButton("welcome.invite")
        XCTAssertTrue(app.textFields["register.invite-code"].waitForExistence(timeout: 5))
        tapLoopButton("login.back")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testLargeTextEntryToOfflineSupport() {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        app.launch()
        XCTAssertTrue(app.buttons["welcome.support"].waitForExistence(timeout: 8))
        capture("Welcome-accessibility")
        tapLoopButton("welcome.support")
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 6))
        capture("Crisis-accessibility")
        tapLoopButton("Back")
        tapLoopButton("welcome.pause")
        tapLoopButton("pause.listen")
        tapLoopButton("pause.finish")
        XCTAssertTrue(app.buttons["welcome.support"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testDirectHardDayDoesNotSendBeforeConfirmation() throws {
        try launchLoops()
        tapLoopButton("today.heavy")
        expectStep("heavyDay")
        XCTAssertFalse(app.buttons["checkin.mood.6"].exists)
        XCTAssertFalse(app.buttons["checkin.letter"].exists)
        tapLoopButton("checkin.pause")
        tapLoopButton("pause.close")
        expectStep("heavyDay")
        tapLoopButton("Close")
        XCTAssertTrue(app.buttons["today.heavy"].waitForExistence(timeout: 6))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.heavy"].waitForExistence(timeout: 10))
        tapLoopButton("today.pause")
        tapLoopButton("pause.close")
        tapLoopButton("today.support")
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testPauseAnUnfinishedFormAndResumeAfterRelaunch() throws {
        try launchLoops()
        tapLoopButton("today.begin")
        expectStep("quick")
        choose("mood.6")
        tapLoopButton("Close")
        tapLoopButton("Save for later today")
        XCTAssertTrue(app.buttons["today.discard"].waitForExistence(timeout: 8))
        capture("Unfinished")
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.discard"].waitForExistence(timeout: 12))
        XCTAssertTrue(app.buttons["today.begin"].label.contains("Resume"))
        tapLoopButton("today.begin")
        expectStep("quick")
        XCTAssertTrue(app.buttons["checkin.sleep.7"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["checkin.next"].isEnabled)
        tapLoopButton("Close")
        tapLoopButton("today.discard")
        app.alerts["Delete this draft?"].buttons["Delete draft"].tap()
        XCTAssertTrue(app.buttons["today.heavy"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testChooseAndRemoveOptionalLandscapes() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the anonymous loopback artwork route.") }
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:38421"
        app.launch()
        tapLoopButton("landscapes.open")
        let updates = app.switches["landscapes.updates"].firstMatch
        XCTAssertTrue(updates.waitForExistence(timeout: 8))
        func changeUpdates(to value: Bool) {
            if value == ((updates.value as? String) == "1") { return }
            if !updates.isHittable { app.swipeDown() }
            updates.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
            waitForValue(value ? "1" : "0", in: updates)
        }
        changeUpdates(to: false)
        tapLoopButton("landscapes.local.garden")
        XCTAssertTrue(app.buttons["landscapes.local.garden"].isSelected)
        capture("Landscapes")
        tapLoopButton("landscapes.close")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 8))
        capture("Garden")
        app.terminate()
        app.launch()
        tapLoopButton("landscapes.open")
        XCTAssertTrue(app.buttons["landscapes.local.garden"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["landscapes.local.garden"].isSelected)
        changeUpdates(to: true)
        XCTAssertTrue(app.staticTexts["landscapes.ready"].waitForExistence(timeout: 35))
        app.swipeUp()
        tapLoopButton("landscapes.feed.meadow")
        XCTAssertTrue(app.buttons["landscapes.feed.meadow"].isSelected)
        capture("New-landscapes")
        tapLoopButton("landscapes.close")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 8))
        capture("Meadow")
        app.terminate()
        app.launch()
        tapLoopButton("landscapes.open")
        XCTAssertTrue(app.buttons["landscapes.feed.meadow"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["landscapes.feed.meadow"].isSelected)
        changeUpdates(to: false)
        XCTAssertTrue(app.buttons["landscapes.feed.meadow"].waitForNonExistence(timeout: 8))
        app.terminate()
        app.launch()
        tapLoopButton("landscapes.open")
        XCTAssertTrue(updates.waitForExistence(timeout: 8))
        waitForValue("0", in: updates)
        XCTAssertFalse(app.buttons["landscapes.feed.meadow"].exists)
        XCTAssertTrue(app.buttons["landscapes.feed.meadow"].waitForNonExistence(timeout: 6))
        app.swipeDown()
        XCTAssertTrue(app.buttons["landscapes.automatic"].isSelected)
        tapLoopButton("landscapes.close")
    }

    @MainActor
    func testVisitTakeawayIsPrivateUntilOpened() throws {
        try launchLoops()
        tapLoopButton("Care")
        let detail = app.buttons["care.focus"]
        let sample = "morning that felt easier"
        XCTAssertTrue(detail.waitForExistence(timeout: 8))
        XCTAssertFalse(detail.label.contains(sample))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", sample)).firstMatch.exists)
        tapLoopButton("care.focus")
        waitForValue("Expanded", in: detail)
        XCTAssertTrue(detail.label.contains(sample))
        capture("Visit-focus")
        XCTAssertLessThanOrEqual(detail.frame.maxY, app.buttons["Today"].frame.minY)
        tapLoopButton("care.focus")
        waitForValue("Collapsed", in: detail)
        XCTAssertFalse(detail.label.contains(sample))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", sample)).firstMatch.exists)
        tapLoopButton("Today")
        XCTAssertFalse(detail.exists)
    }

    @MainActor
    func testReviewDisappearsWhenSharedTopicsChange() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the reviewed synthetic agenda.") }
        launchFixture("reviewed")
        tapLoopButton("today.visit")
        let review = app.staticTexts["visit.review.title"]
        XCTAssertTrue(review.waitForExistence(timeout: 8))
        XCTAssertTrue(review.label.contains("Alex Chen"))
        capture("Reviewed")
        let include = app.switches["visit.include.auto-meds"].firstMatch
        if !include.isHittable { app.swipeUp() }
        XCTAssertTrue(include.waitForExistence(timeout: 8))
        include.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        waitForValue("0", in: include)
        if !app.staticTexts["visit.title"].isHittable { app.swipeDown() }
        XCTAssertTrue(app.staticTexts["visit.title"].waitForExistence(timeout: 5))
        XCTAssertTrue(review.waitForNonExistence(timeout: 5))
        if !app.buttons["visit.save"].isHittable { app.swipeUp() }
        tapLoopButton("visit.save")
        if !app.staticTexts["Agenda saved."].exists { app.swipeDown() }
        XCTAssertTrue(app.staticTexts["Agenda saved."].waitForExistence(timeout: 8))
        XCTAssertFalse(review.exists)
    }

    @MainActor
    func testPersonalRequestAndSleepCheckIn() throws {
        try launchLoops()
        tapLoopButton("today.assessments")
        let request = app.staticTexts["assessment.request.note"]
        XCTAssertTrue(request.waitForExistence(timeout: 10))
        XCTAssertTrue(request.label.contains("your nights"))
        let sleep = app.buttons["assessment.scale.ISI"]
        XCTAssertTrue(sleep.waitForExistence(timeout: 6))
        XCTAssertTrue(sleep.label.contains("Sleep check-in"))
        capture("Requested-check-in")
        tapLoopButton("assessment.option.q1.1")
        XCTAssertTrue(app.buttons["assessment.option.q2.1"].waitForExistence(timeout: 6))
        tapLoopButton("assessment.scale.PHQ-9")
        tapLoopButton("Keep answering")
        XCTAssertTrue(app.buttons["assessment.option.q2.1"].waitForExistence(timeout: 6))
        XCTAssertTrue(request.exists)
        tapLoopButton("assessment.scale.PHQ-9")
        tapLoopButton("Discard and switch")
        XCTAssertTrue(request.waitForNonExistence(timeout: 6))
    }

    @MainActor
    func testSubmitRequestedSleepCheckIn() throws {
        try launchLoops()
        tapLoopButton("today.assessments")
        let request = app.staticTexts["assessment.request.note"]
        XCTAssertTrue(request.waitForExistence(timeout: 10))
        XCTAssertTrue(request.label.contains("your nights"))
        for idx in 1...7 {
            let option = app.buttons["assessment.option.q\(idx).1"]
            XCTAssertTrue(option.waitForExistence(timeout: 5))
            if !option.isHittable { app.swipeUp() }
            option.tap()
        }
        let submit = app.buttons["assessment.submit"]
        XCTAssertTrue(submit.waitForExistence(timeout: 6))
        assertDictationAvailable(for: "assessment notes")
        if !submit.isHittable { app.swipeUp() }
        submit.tap()
        XCTAssertTrue(app.staticTexts["assessment.rci.summary"].waitForExistence(timeout: 10))
        XCTAssertFalse(request.exists)
        let outcome = app.staticTexts["assessment.request.outcome"]
        XCTAssertTrue(outcome.waitForExistence(timeout: 6))
        XCTAssertTrue(outcome.label.contains("completes"))
        XCTAssertFalse(app.buttons["assessment.submit"].exists)
        capture("Sleep-Complete")
        tapLoopButton("assessment.sleepGuide")
        XCTAssertTrue(app.staticTexts["sleep.guide.title"].waitForExistence(timeout: 6))
        tapLoopButton("sleep.guide.close")
        XCTAssertTrue(app.buttons["sleep.play"].waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["sleep.stop"].exists)
        tapLoopButton("sleep.close")
        XCTAssertTrue(app.staticTexts["assessment.request.outcome"].waitForExistence(timeout: 6))
        tapLoopButton("assessment.done")
        XCTAssertTrue(app.buttons["today.assessments"].waitForExistence(timeout: 8))
        tapLoopButton("today.assessments")
        XCTAssertTrue(app.buttons["assessment.scale.ISI"].waitForExistence(timeout: 6))
        XCTAssertFalse(request.exists)
    }


    @MainActor
    func testReturnAfterAGapDoesNotSetABacklog() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the returning synthetic account.") }
        launchFixture("returning")
        XCTAssertTrue(app.staticTexts["today.greeting"].wait(for: \.label, toEqual: "Welcome back, Maya", timeout: 8))
        XCTAssertTrue(app.staticTexts["There’s nothing to catch up on. Start here."].exists)
        XCTAssertTrue(app.buttons["today.heavy"].exists)
        capture("Returning")
        tapLoopButton("Insights")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
        capture("Insights-one")
    }

    @MainActor
    func testShortNightOffersGuideWithoutStartingAudio() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the short sleep fixture.") }
        launchFixture("rest")
        XCTAssertTrue(app.buttons["today.sleepGuide"].waitForExistence(timeout: 10))
        capture("Short-night")
        tapLoopButton("today.sleepGuide")
        XCTAssertTrue(app.staticTexts["sleep.guide.title"].waitForExistence(timeout: 8))
        tapLoopButton("sleep.guide.close")
        XCTAssertTrue(app.buttons["sleep.play"].waitForExistence(timeout: 5))
        tapLoopButton("sleep.close")
        XCTAssertTrue(app.buttons["today.begin"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testClinicianAcknowledgementVisibleOnThatMessage() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the acknowledged synthetic message.") }
        launchFixture("acknowledged")
        tapLoopButton("Care")
        tapLoopButton("messages.thread")
        XCTAssertTrue(app.staticTexts["messages.acknowledged"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Acknowledged"].exists)
        XCTAssertEqual(app.staticTexts.matching(identifier: "messages.acknowledged").count, 1)
        capture("Acknowledged")
    }

    @MainActor
    func testOfflineSleepLibraryAndGuide() {
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:65535"
        app.launch()
        tapLoopButton("sleep.open")
        for track in ["ocean", "rain", "river", "pines"] {
            XCTAssertTrue(app.buttons["sleep.sound." + track].waitForExistence(timeout: 8))
        }
        capture("Sleep")
        tapLoopButton("sleep.sound.rain")
        XCTAssertTrue(app.buttons["sleep.sound.rain"].isSelected)
        XCTAssertTrue(app.buttons["sleep.play"].exists)
        tapLoopButton("sleep.guide")
        XCTAssertTrue(app.staticTexts["sleep.guide.title"].waitForExistence(timeout: 5))
        capture("Sleep-guide")
        tapLoopButton("sleep.guide.worries")
        XCTAssertTrue(app.staticTexts["sleep.guide.worries.tip"].waitForExistence(timeout: 5))
        tapLoopButton("sleep.guide.tomorrow")
        tapLoopButton("sleep.guide.bedtime")
        XCTAssertTrue(app.staticTexts["sleep.guide.bedtime.tip"].waitForExistence(timeout: 5))
        capture("Sleep-tomorrow")
        tapLoopButton("sleep.guide.tonight")
        tapLoopButton("sleep.guide.close")
        tapLoopButton("sleep.close")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["today.begin"].exists)
    }

    @MainActor
    func testIndoorSleepSoundsAndContinuousOptionStaySilentUntilPlay() {
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:65535"
        app.launch()
        tapLoopButton("sleep.open")
        tapLoopButton("sleep.sound.rain")
        tapLoopButton("sleep.indoors")
        for sound in ["fan", "hearth", "train", "window"] {
            let name = "sleep.sound." + sound
            tapLoopButton(name)
            XCTAssertTrue(app.buttons[name].isSelected)
            XCTAssertTrue(app.buttons["sleep.play"].exists)
            XCTAssertFalse(app.buttons["sleep.stop"].exists)
        }
        tapLoopButton("sleep.timer")
        tapLoopButton("Until I stop")
        waitForValue("Until I stop", in: app.buttons["sleep.timer"])
        XCTAssertTrue(app.staticTexts["sleep.status"].label.contains("No timer"))
        capture("Sleep-Indoor")
        tapLoopButton("sleep.nature")
        XCTAssertTrue(app.buttons["sleep.sound.rain"].isSelected)
        tapLoopButton("sleep.indoors")
        XCTAssertTrue(app.buttons["sleep.sound.window"].isSelected)
        tapLoopButton("sleep.close")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 5))
    }

    @MainActor
    func testSleepAudioWithLocalPlaybackEnabled() throws {
        guard ProcessInfo.processInfo.environment["COPE_RUN_AUDIO_UI"] == "1" else {
            throw XCTSkip("Opt in to actual audio playback on the simulator.")
        }
        app.launchEnvironment["COPE_API_BASE_URL"] = "http://127.0.0.1:65535"
        app.launch()
        tapLoopButton("sleep.open")
        let volume = app.sliders["sleep.volume"]
        XCTAssertTrue(volume.waitForExistence(timeout: 8))
        volume.adjust(toNormalizedSliderPosition: 0.16)
        XCTAssertNotEqual(volume.value as? String, "0%")
        tapLoopButton("sleep.timer")
        tapLoopButton("15 min")
        tapLoopButton("sleep.play")
        XCTAssertTrue(app.buttons["sleep.stop"].waitForExistence(timeout: 5))
        tapLoopButton("sleep.sound.river")
        XCTAssertTrue(app.buttons["sleep.sound.river"].isSelected)
        tapLoopButton("sleep.indoors")
        XCTAssertEqual(app.buttons["sleep.stop"].label, "Stop river")
        tapLoopButton("sleep.sound.fan")
        XCTAssertEqual(app.buttons["sleep.stop"].label, "Stop soft fan")
        tapLoopButton("sleep.timer")
        tapLoopButton("Until I stop")
        waitForValue("Until I stop", in: app.buttons["sleep.timer"])
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(app.buttons["sleep.stop"].waitForExistence(timeout: 8))
        tapLoopButton("sleep.close")
        tapLoopButton("Keep listening")
        tapLoopButton("sleep.stop")
        XCTAssertTrue(app.buttons["sleep.play"].waitForExistence(timeout: 5))
        tapLoopButton("sleep.close")
        XCTAssertTrue(app.buttons["welcome.pause"].waitForExistence(timeout: 6))
    }

    @MainActor
    func testPrivateLetterSurvivesRelaunchUntilRemoved() throws {
        try launchLoops()
        tapLoopButton("today.letter")
        let editor = app.textViews["letter.text"]
        XCTAssertTrue(editor.waitForExistence(timeout: 8))
        assertDictationAvailable(for: "private note")
        let text = "A favorite song on the walk home."
        editor.tap()
        editor.typeText(text)
        waitForValue(text, in: editor)
        if app.buttons["Hide keyboard"].exists { tapLoopButton("Hide keyboard") }
        tapLoopButton("letter.support")
        tapLoopButton("Back")
        XCTAssertTrue(editor.waitForExistence(timeout: 6))
        waitForValue(text, in: editor)
        tapLoopButton("letter.save")
        let body = app.staticTexts["letter.body"]
        XCTAssertTrue(body.waitForExistence(timeout: 8))
        XCTAssertEqual(body.label, text)
        capture("Letter")
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["today.letter"].waitForExistence(timeout: 12))
        XCTAssertFalse(app.staticTexts[text].exists)
        tapLoopButton("today.heavy")
        XCTAssertTrue(app.buttons["checkin.letter"].waitForExistence(timeout: 6))
        XCTAssertFalse(app.staticTexts[text].exists)
        capture("Hard-day-note")
        tapLoopButton("checkin.letter")
        XCTAssertTrue(body.waitForExistence(timeout: 6))
        XCTAssertEqual(body.label, text)
        XCTAssertFalse(app.buttons["letter.edit"].exists)
        XCTAssertFalse(app.buttons["letter.delete"].exists)
        tapLoopButton("letter.close")
        expectStep("heavyDay")
        tapLoopButton("Close")
        tapLoopButton("today.letter")
        XCTAssertTrue(body.waitForExistence(timeout: 8))
        XCTAssertEqual(body.label, text)
        tapLoopButton("letter.delete")
        app.alerts["Delete this note?"].buttons["Delete note"].tap()
        XCTAssertTrue(app.buttons["today.letter"].waitForExistence(timeout: 6))
        tapLoopButton("today.letter")
        XCTAssertTrue(editor.waitForExistence(timeout: 6))
        XCTAssertFalse(body.exists)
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
        tapLoopButton("Sleep & sounds")
        XCTAssertTrue(app.staticTexts["sleep.title"].waitForExistence(timeout: 6))
        capture("Sleep-accessibility")
        tapLoopButton("sleep.close")
        XCTAssertTrue(unlock.waitForExistence(timeout: 6))
        app.buttons["privacy.recover"].tap()
        XCTAssertTrue(app.alerts["Reset app lock?"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        XCTAssertTrue(unlock.exists)
        XCTAssertFalse(app.buttons["today.begin"].exists)
    }

    @MainActor
    func testWelcomeOpensSyntheticAccountLogin() {
        openSignIn()
        XCTAssertEqual(app.staticTexts["cope.wordmark"].label, "COPE")
        capture("Login")
        XCTAssertTrue(app.staticTexts["login.beta-notice"].exists)
        XCTAssertFalse(app.buttons["login.demo.patient.button"].exists)
        XCTAssertTrue(app.staticTexts["login.title"].exists)
        XCTAssertTrue(app.textFields["login.email"].exists)
        XCTAssertTrue(app.secureTextFields["login.password"].exists)
        assertVoiceEntryExcludesSecrets(allowed: ["dictation.email"])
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
        assertVoiceEntryExcludesSecrets(allowed: ["dictation.email", "dictation.first name", "dictation.last name"])
        XCTAssertTrue(app.buttons["register.create-account.button"].exists)
    }

    @MainActor
    func testLargeVoiceEntryInSignIn() {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        app.launchEnvironment["COPE_UI_TEST_DICTATION"] = "1"
        app.launch()
        tapLoopButton("I already have an account")
        assertDictationAvailable(for: "email")
        tapMicrophone("email")
        XCTAssertFalse(app.buttons["login.sign-in.button"].isEnabled)
        tapMicrophone("email", stop: true)
        tapLoopButton("dictation.discard.email")
        XCTAssertTrue(app.buttons["login.sign-in.button"].isEnabled)
        XCTAssertTrue(app.secureTextFields["login.password"].exists)
        tapLoopButton("Enter a password by voice")
        XCTAssertTrue(app.staticTexts["auth.voice.instructions"].waitForExistence(timeout: 6))
        capture("Voice-accessibility")
    }

    @MainActor
    func testVoiceFieldWaitsForReviewAndPreservesOriginalOnDiscard() {
        app.launchEnvironment["COPE_UI_TEST_DICTATION"] = "1"
        openSignIn()
        app.segmentedControls.buttons["Register"].tap()
        let name = app.textFields["register.first-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Robin")
        waitForValue("Robin", in: name)
        tapMicrophone("first name")
        XCTAssertFalse(app.buttons["dictation.last name"].isEnabled)
        XCTAssertFalse(app.buttons["register.create-account.button"].isEnabled)
        tapMicrophone("first name", stop: true)
        XCTAssertTrue(app.buttons["dictation.use.first name"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.staticTexts["auth.voice.reminder"].exists)
        XCTAssertEqual(name.value as? String, "Robin")
        capture("Review-voice-entry")
        tapLoopButton("dictation.discard.first name")
        waitForValue("Robin", in: name)
        tapMicrophone("first name")
        tapMicrophone("first name", stop: true)
        tapLoopButton("dictation.use.first name")
        waitForValue("A quiet walk", in: name)
        XCTAssertTrue(app.buttons["dictation.last name"].isEnabled)
        XCTAssertFalse(app.staticTexts["auth.voice.reminder"].exists)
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
            XCTAssertEqual(toggle.value as? String, "0")
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
            waitForValue("1", in: toggle)
            if i == 0 { XCTAssertFalse(next.isEnabled) }
        }
        XCTAssertTrue(next.wait(for: \.isEnabled, toEqual: true, timeout: 10))
        capture("Consent-accepted")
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
        XCTAssertTrue(app.descendants(matching: .any)["checkin.step.\(key)"].waitForExistence(timeout: 8),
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
            if account == "tester" {
                checkBrandBesideSupport("today.support")
                capture("Today")
            }
            entry.tap()
            if account == "tester" { capture("Quick-start") }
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
        capture("Submitted")
        app.terminate()
        app.launch()
        expectSubmitted(detail: "Add more detail")
        app.buttons["today.begin"].tap()
        fillFull(hasQuickAnswers: false)
        choose("next")
        XCTAssertTrue(app.descendants(matching: .any)["checkin.step.reflection"].waitForNonExistence(timeout: 15))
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
    func testReviewReachedQuestionsWithoutSkippingRequiredAnswers() throws {
        guard waveOneFixture else { throw XCTSkip("Requires a synthetic check-in.") }
        launchFixture("fresh")
        tapLoopButton("today.begin")
        choose("full")
        expectStep("mood")
        choose("mood.6")
        choose("next")
        expectStep("feelings")
        tapLoopButton("checkin.step.feelings")
        XCTAssertTrue(app.buttons["checkin.revisit.mood"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["checkin.revisit.sleep"].exists)
        tapLoopButton("checkin.revisit.mood")
        expectStep("mood")
        XCTAssertTrue(app.buttons["checkin.mood.6"].isSelected)
        choose("mood.4")
        tapLoopButton("checkin.step.mood")
        tapLoopButton("checkin.revisit.feelings")
        expectStep("feelings")
        choose("next")
        expectStep("sleep")
        XCTAssertFalse(app.buttons["checkin.next"].isEnabled)
    }

    @MainActor
    func testLargestTextQuickCheckInRetainsAllAnswersAndSupport() throws {
        guard waveOneFixture else { throw XCTSkip("Requires a synthetic check-in.") }
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        launchFixture("fresh")
        tapLoopButton("today.begin")
        fillQuick(poleEnabled: true)
        tapLoopButton("checkin.support")
        XCTAssertTrue(app.staticTexts["988 Suicide & Crisis Lifeline"].waitForExistence(timeout: 5))
        tapLoopButton("Back")
        expectStep("quick")
        XCTAssertTrue(app.buttons["checkin.next"].wait(for: \.isEnabled, toEqual: true, timeout: 5))
        choose("next")
        expectSubmitted()
    }

    @MainActor
    func testLargestTextCanReachLastSoundAndChangeHistoryWindow() throws {
        app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        try launchLoops()
        tapLoopButton("sleep.open")
        let pines = app.buttons["sleep.sound.pines"]
        XCTAssertTrue(pines.waitForExistence(timeout: 8))
        if !pines.isHittable { app.swipeUp() }
        tapLoopButton("sleep.sound.pines")
        XCTAssertTrue(pines.isSelected)
        XCTAssertTrue(app.buttons["sleep.play"].exists)
        XCTAssertFalse(app.buttons["sleep.stop"].exists)
        let volume = app.sliders["sleep.volume"]
        if !volume.isHittable { app.swipeUp() }
        XCTAssertTrue(volume.isHittable)
        XCTAssertTrue(app.buttons["sleep.timer"].isHittable)
        tapLoopButton("sleep.close")
        tapLoopButton("Insights")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
        tapLoopButton("insights.period")
        tapLoopButton("30 days")
        XCTAssertTrue(app.staticTexts["insights.pattern.sleep"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["insights.empty"].exists)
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
        if !button.exists { XCTAssertTrue(button.waitForExistence(timeout: 10), "Missing button: \(name)") }
        if !button.isEnabled { XCTAssertTrue(button.wait(for: \.isEnabled, toEqual: true, timeout: 8)) }
        if name.hasPrefix("today.") || name.hasPrefix("week.") {
            // The reading area ends at the persistent tab bar, not the bottom of the device.
            let bar = app.buttons["Today"]
            if bar.exists && button.frame.midY > bar.frame.minY { app.swipeUp() }
        }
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
        app.launchEnvironment["COPE_UI_TEST_DICTATION"] = "1"
        try clinic("meds")
        let note = app.textFields["meds.note"]
        XCTAssertTrue(note.waitForExistence(timeout: 10))
        capture("Meds")
        note.tap()
        note.typeText("Fixture note")
        tapMicrophone("medication note")
        XCTAssertFalse(app.buttons["meds.taken"].firstMatch.isEnabled)
        XCTAssertFalse(app.buttons["meds.skipped"].firstMatch.isEnabled)
        tapMicrophone("medication note", stop: true)
        waitForValue("Fixture note A quiet walk", in: note)
        tapLoopButton("meds.taken")
        XCTAssertTrue(app.staticTexts["Taken today"].waitForExistence(timeout: 8))
        tapLoopButton("meds.skipped")
        XCTAssertTrue(app.staticTexts["Skipped today"].waitForExistence(timeout: 8))
    }

    @MainActor
    func testClinicVisit() throws {
        try clinic("visit")
        XCTAssertTrue(app.buttons["dictation.visit topic"].firstMatch.waitForExistence(timeout: 8))
        assertDictationAvailable(for: "visit question")
        let toggle = app.switches["visit.share"].firstMatch
        for attempt in 1...2 {
            if !toggle.waitForExistence(timeout: 2) { app.swipeUp() }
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
        capture("Journal")
        let pill = app.staticTexts["journal.visibility"]
        XCTAssertEqual(pill.label, "Private")
        XCTAssertTrue(app.buttons["dictation.journal"].exists)
        assertDictationAvailable(for: "journal search")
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
    func testInsightsLetsMeReviewCoincidentScoresAndUnratedDays() throws {
        guard waveOneFixture else { throw XCTSkip("Requires the synthetic history.") }
        launchFixture("patterns")
        tapLoopButton("Insights")
        let back = app.buttons["insights.earlier"]
        XCTAssertTrue(back.waitForExistence(timeout: 10))
        let next = app.buttons["insights.later"]
        let readings = app.descendants(matching: .any)
        func reading(_ key: String) -> String? {
            readings["insights.reading." + key].firstMatch.value as? String
        }
        XCTAssertEqual(reading("mood"), "7 / 10")
        XCTAssertEqual(reading("wired"), "7 / 10")
        XCTAssertEqual(reading("anxiety"), "3 / 10")
        XCTAssertEqual(reading("sleep"), "7 h 15 min")
        XCTAssertFalse(next.isEnabled)
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.8))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.18))
        start.press(forDuration: 0.1, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.2)
        capture("Day-review")
        back.tap()
        XCTAssertEqual(reading("sleep"), "No reading")
        XCTAssertTrue(app.staticTexts["insights.day.detail"].label.contains("without ratings"))
        back.tap()
        XCTAssertEqual(reading("sleep"), "0 h")
        next.tap()
        next.tap()
        XCTAssertEqual(reading("sleep"), "7 h 15 min")
        XCTAssertFalse(next.isEnabled)
        let moodRow = readings["insights.reading.mood"].firstMatch.frame
        let origin = app.coordinate(withNormalizedOffset: .zero)
        // The third date has no entry. Tap the gap, then use the buttons
        // to navigate to its real neighbors without inventing a reading.
        let plotWidth = moodRow.width - 30
        let gap = origin.withOffset(CGVector(dx: moodRow.maxX - plotWidth * 11.5 / 14, dy: moodRow.maxY + 40))
        gap.tap()
        XCTAssertTrue(app.staticTexts["insights.day.detail"].label.contains("No check-in"))
        XCTAssertEqual(reading("mood"), "No reading")
        next.tap()
        XCTAssertEqual(reading("mood"), "3 / 10")
        back.tap()
        XCTAssertEqual(reading("mood"), "5 / 10")
    }

    @MainActor
    func testLiveInsightsWindow() throws {
        try launchLoops()
        tapLoopButton("Insights")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
        capture("Insights-sparse")
        tapLoopButton("30 days")
        XCTAssertTrue(app.staticTexts["insights.pattern.sleep"].waitForExistence(timeout: 10))
        capture("Insights")
        XCTAssertFalse(app.staticTexts["insights.empty"].exists)
        XCTAssertFalse(app.buttons["insights.reflection"].exists)
        tapLoopButton("14 days")
        XCTAssertTrue(app.staticTexts["insights.empty"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testVoiceMessageDraftRequiresExplicitSend() throws {
        app.launchEnvironment["COPE_UI_TEST_DICTATION"] = "1"
        try launchLoops()
        tapLoopButton("Care")
        XCTAssertTrue(app.buttons["messages.thread"].waitForExistence(timeout: 10))
        tapLoopButton("New conversation")
        assertDictationAvailable(for: "new message")
        tapMicrophone("new message")
        XCTAssertFalse(app.buttons["messages.newSend"].isEnabled)
        XCTAssertFalse(app.buttons["messages.thread"].isEnabled)
        tapMicrophone("new message", stop: true)
        let body = app.descendants(matching: .any)["messages.newBody"]
        waitForValue("A quiet walk", in: body)
        XCTAssertTrue(app.buttons["messages.newSend"].isEnabled)
        capture("Message-voice-draft")
        tapLoopButton("messages.thread")
        tapLoopButton("messages.reply.steady")
        tapMicrophone("reply")
        XCTAssertFalse(app.buttons["messages.send"].isEnabled)
        tapMicrophone("reply", stop: true)
        waitForValue("A quiet walk", in: app.descendants(matching: .any)["messages.body"])
        XCTAssertTrue(app.buttons["messages.send"].isEnabled)
        XCTAssertFalse(app.staticTexts["Sent"].exists)
    }

    @MainActor
    func testLiveMessageReply() throws {
        try launchLoops()
        tapLoopButton("Care")
        XCTAssertTrue(app.buttons["messages.thread"].waitForExistence(timeout: 10))
        capture("Care-connected")
        tapLoopButton("messages.thread")
        XCTAssertTrue(app.buttons["messages.reply.steady"].waitForExistence(timeout: 10))
        assertDictationAvailable(for: "reply")
        capture("Messages")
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
        capture("Profile-connected")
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
        capture("Consent-switches")
        try checkSwitchContrast(ai)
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
