import UserNotifications

/// Build fresh content rather than copying server-provided fields. The sender
/// must also supply a neutral alert if iOS bypasses this extension.
final class NoteService: UNNotificationServiceExtension {
    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let content = UNMutableNotificationContent()
        content.title = "New note in COPE"
        content.body = "A quiet moment for you, whenever you're ready."
        // Synchronous completion. No outstanding requests, retained PHI or
        // handler to invoke a second time on serviceExtensionTimeWillExpire.
        contentHandler(content)
    }
}
