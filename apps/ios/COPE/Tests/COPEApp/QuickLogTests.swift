import AppIntents
import UserNotifications
import XCTest
@testable import COPE

final class QuickLogTests: XCTestCase {
    func testBundledFontsHaveTheirOriginalNotices() throws {
        for name in ["Figtree", "Fraunces"] {
            let url = try XCTUnwrap(Bundle.main.url(forResource: "OFL-" + name, withExtension: "txt"))
            let notice = try String(contentsOf: url, encoding: .utf8)
            XCTAssertTrue(notice.contains("The \(name) Project Authors"))
            XCTAssertTrue(notice.contains("SIL Open Font License, Version 1.1"))
        }
    }

    func testShortcutsHaveADevelopmentLanguageAndNoInternalDocsInTheApp() {
        // With no development region Xcode can finish an archive while
        // silently omitting the default-language shortcut training data.
        XCTAssertEqual(Bundle.main.infoDictionary?["CFBundleDevelopmentRegion"] as? String, "en")
        XCTAssertNil(Bundle.main.url(forResource: "DEPRECATED", withExtension: "md"))
    }

    @MainActor
    func testIntentOpensAnAuthenticatedOneShotRequestOnly() async throws {
        let router = QuickLogRouter.shared
        router.clear()
        defer { router.clear() }
        XCTAssertTrue(LogMood.openAppWhenRun)
        guard case .requiresLocalDeviceAuthentication = LogMood.authenticationPolicy else {
            return XCTFail("Quick log must require device authentication")
        }
        _ = try await LogMood().perform()
        XCTAssertNotNil(router.pending)
        XCTAssertTrue(router.consume())
        XCTAssertNil(router.pending)
        XCTAssertFalse(router.consume())
    }

    @MainActor
    func testExpiredClearedAndInjectedRequestsDoNotOpen() throws {
        let router = QuickLogRouter()
        for raw in ["cope://open?score=5", "cope://open#note", "cope://open/record", "https://open", "cope://other"] {
            router.accept(try XCTUnwrap(URL(string: raw)))
            XCTAssertNil(router.pending)
        }
        router.accept(QuickLogSurface.url)
        XCTAssertFalse(router.consume(at: .now.advanced(by: .seconds(121))))
        router.accept(QuickLogSurface.url)
        router.clear()
        XCTAssertFalse(router.consume())
    }

    func testWidgetSnapshotUsesOnlyFixedNeutralCopyAndBareLink() {
        XCTAssertEqual(QuickLogSurface.name, "COPE")
        XCTAssertEqual(QuickLogSurface.action, "Take a moment")
        XCTAssertEqual(QuickLogSurface.description, "Open COPE for a quiet moment.")
        XCTAssertEqual(QuickLogSurface.url.absoluteString, "cope://open")
    }

    func testServiceDropsAllServerFieldsAndFinishesExactlyOnce() {
        let input = UNMutableNotificationContent()
        input.title = "Sensitive example"
        input.subtitle = "A private detail"
        input.body = "Example medication"
        input.userInfo = ["record": "private data"]
        input.badge = 42
        input.sound = .default
        input.threadIdentifier = "private-thread"
        input.categoryIdentifier = "private-category"
        input.targetContentIdentifier = "sensitive-url"
        let request = UNNotificationRequest(identifier: "fixture", content: input, trigger: nil)
        let service = NoteService()
        var calls = 0
        service.didReceive(request) { output in
            calls += 1
            XCTAssertEqual(output.title, "New note in COPE")
            XCTAssertEqual(output.body, "A quiet moment for you, whenever you're ready.")
            XCTAssertEqual(output.subtitle, "")
            XCTAssertTrue(output.userInfo.isEmpty)
            XCTAssertTrue(output.attachments.isEmpty)
            XCTAssertNil(output.badge)
            XCTAssertNil(output.sound)
            XCTAssertEqual(output.threadIdentifier, "")
            XCTAssertEqual(output.categoryIdentifier, "")
            XCTAssertTrue(output.targetContentIdentifier?.isEmpty ?? true)
        }
        service.serviceExtensionTimeWillExpire()
        XCTAssertEqual(calls, 1)
    }
}
