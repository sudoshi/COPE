import SwiftUI
import UIKit

/// Mount on the persistent WindowGroup root. The observer and cover belong to
/// its scene, even while a sheet or full-screen presentation owns the screen.
struct PrivacyShield: UIViewRepresentable {
    let onActivity: () -> Void
    let onResume: () -> Void

    func makeUIView(context: Context) -> PrivacyShieldAnchor {
        let anchor = PrivacyShieldAnchor()
        anchor.isUserInteractionEnabled = false
        anchor.accessibilityElementsHidden = true
        return anchor
    }

    func updateUIView(_ anchor: PrivacyShieldAnchor, context: Context) {
        anchor.onActivity = onActivity
        anchor.onResume = onResume
    }

    static func dismantleUIView(_ anchor: PrivacyShieldAnchor, coordinator: ()) {
        anchor.detach()
    }
}

final class PrivacyShieldAnchor: UIView {
    var events = NotificationCenter.default
    var onActivity: () -> Void = {}
    var onResume: () -> Void = {}
    private(set) var cover: UIWindow?
    private var reveal: Task<Void, Never>?
    private var activity: ActivityRecognizer?

    override func didMoveToWindow() {
        super.didMoveToWindow()
        detach()
        guard let window, let scene = window.windowScene else { return }

        events.addObserver(self, selector: #selector(conceal), name: UIScene.willDeactivateNotification, object: scene)
        events.addObserver(self, selector: #selector(conceal), name: UIScene.didEnterBackgroundNotification, object: scene)
        events.addObserver(self, selector: #selector(resume), name: UIScene.didActivateNotification, object: scene)
        for name in [UITextField.textDidChangeNotification, UITextView.textDidChangeNotification] {
            events.addObserver(self, selector: #selector(edit(_:)), name: name, object: nil)
        }
        events.addObserver(self, selector: #selector(focus(_:)), name: UIAccessibility.elementFocusedNotification, object: nil)

        let observer = ActivityRecognizer(target: nil, action: nil)
        observer.cancelsTouchesInView = false
        observer.delaysTouchesBegan = false
        observer.delaysTouchesEnded = false
        observer.signal = { [weak self] in self?.recordActivity() }
        window.addGestureRecognizer(observer)
        activity = observer

        if scene.activationState != .foregroundActive { conceal() }
    }

    func detach() {
        events.removeObserver(self)
        if let activity { activity.view?.removeGestureRecognizer(activity) }
        activity = nil
        reveal?.cancel()
        reveal = nil
        cover?.isHidden = true
        cover = nil
    }

    @objc private func edit(_ notification: Notification) {
        guard let field = notification.object as? UIView, field.window === window else { return }
        recordActivity()
    }

    @objc private func focus(_ notification: Notification) {
        let item = notification.userInfo?[UIAccessibility.focusedElementUserInfoKey]
        let view = item as? UIView ?? (item as? UIAccessibilityElement)?.accessibilityContainer as? UIView
        guard let view, view.window === window else { return }
        recordActivity()
    }

    private func recordActivity() {
        guard cover == nil, window?.windowScene?.activationState == .foregroundActive else { return }
        onActivity()
    }

    @objc private func conceal() {
        reveal?.cancel()
        reveal = nil
        guard cover == nil, let scene = window?.windowScene else { return }
        // A separate non-key window hides presented controllers too. Never
        // render a blurred copy of patient content into a system snapshot.
        let shield = UIWindow(windowScene: scene)
        shield.windowLevel = .alert + 1
        let controller = UIViewController()
        controller.view.backgroundColor = .systemBackground
        controller.view.isOpaque = true
        controller.view.isAccessibilityElement = true
        controller.view.accessibilityViewIsModal = true
        controller.view.accessibilityLabel = "Privacy screen"
        controller.view.accessibilityIdentifier = "privacy.cover"
        shield.rootViewController = controller
        shield.backgroundColor = .systemBackground
        shield.isOpaque = true
        cover = shield
        shield.isHidden = false
    }

    @objc private func resume() {
        guard let cover else { return }
        onResume()
        // Give SwiftUI a turn to install the lock screen while still covered.
        // A second deactivation invalidates this reveal.
        reveal?.cancel()
        reveal = Task { @MainActor [weak self, weak cover] in
            await Task.yield()
            guard !Task.isCancelled, let self, let cover, self.cover === cover,
                  self.window?.windowScene?.activationState == .foregroundActive else { return }
            cover.isHidden = true
            self.cover = nil
        }
    }
}

/// Observe interaction without reading touch locations, keys or field values.
/// Never compete with scrolling, control taps, or system gestures.
private final class ActivityRecognizer: UIGestureRecognizer {
    var signal: () -> Void = {}

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        signal()
        state = .failed
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent) {
        signal()
        state = .failed
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}
