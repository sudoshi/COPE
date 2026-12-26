import UIKit
import XCTest
@testable import COPE

final class PrivacyShieldTests: XCTestCase {
    @MainActor
    private func makeHost() throws -> (UIWindowScene, UIWindow, PrivacyShieldAnchor) {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive })
        let window = UIWindow(windowScene: scene)
        let anchor = PrivacyShieldAnchor()
        // Simulated lifecycle changes must not modify the app's real state.
        anchor.events = NotificationCenter()
        window.addSubview(anchor)
        return (scene, window, anchor)
    }

    @MainActor
    func testCoverIsOpaqueAccessibleAndRechecksBeforeReveal() async throws {
        let (scene, window, anchor) = try makeHost()
        defer { anchor.removeFromSuperview() }
        anchor.events.post(name: UIScene.willDeactivateNotification, object: scene)
        let cover = try XCTUnwrap(anchor.cover)
        XCTAssertGreaterThan(cover.windowLevel, window.windowLevel)
        XCTAssertTrue(cover.isOpaque)
        XCTAssertFalse(cover.isHidden)
        XCTAssertFalse(cover.isKeyWindow)
        let surface = try XCTUnwrap(cover.rootViewController?.view)
        XCTAssertEqual(surface.accessibilityIdentifier, "privacy.cover")
        XCTAssertTrue(surface.accessibilityViewIsModal)
        XCTAssertTrue(surface.isAccessibilityElement)
        XCTAssertTrue(surface.isOpaque)
        XCTAssertEqual(surface.backgroundColor?.cgColor.alpha, 1)

        var resumed = false
        anchor.onResume = {
            XCTAssertFalse(cover.isHidden)
            resumed = true
        }
        anchor.events.post(name: UIScene.didActivateNotification, object: scene)
        XCTAssertTrue(resumed)
        for _ in 0..<100 where !cover.isHidden { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertTrue(cover.isHidden)
        XCTAssertNil(anchor.cover)
    }

    @MainActor
    func testRepeatedDeactivationCancelsRevealAndOnlyOwnWindowReportsActivity() async throws {
        let (scene, window, anchor) = try makeHost()
        defer { anchor.removeFromSuperview() }
        var count = 0
        anchor.onActivity = { count += 1 }
        let field = UITextField()
        anchor.events.post(name: UITextField.textDidChangeNotification, object: field)
        XCTAssertEqual(count, 0)
        window.addSubview(field)
        anchor.events.post(name: UITextField.textDidChangeNotification, object: field)
        anchor.events.post(name: UIAccessibility.elementFocusedNotification, object: nil,
                           userInfo: [UIAccessibility.focusedElementUserInfoKey: field])
        XCTAssertEqual(count, 2)
        anchor.events.post(name: UIScene.willDeactivateNotification, object: scene)
        let cover = try XCTUnwrap(anchor.cover)
        anchor.events.post(name: UIScene.didActivateNotification, object: scene)
        anchor.events.post(name: UIScene.willDeactivateNotification, object: scene)
        anchor.events.post(name: UITextField.textDidChangeNotification, object: field)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(count, 2)
        XCTAssertTrue(anchor.cover === cover)
        XCTAssertFalse(cover.isHidden)
        anchor.detach()
        XCTAssertTrue(cover.isHidden)
        anchor.events.post(name: UITextField.textDidChangeNotification, object: field)
        XCTAssertEqual(count, 2)
    }
}
