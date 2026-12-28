#if os(iOS)
import AVFAudio
import Combine
import Speech
import UIKit

public enum DictationPrivacy {
    /// A sheet can cover an editor without triggering its onDisappear.
    @MainActor public static func stopForPresentation() {
        DictationEngine.stopCurrent()
    }

    /// Synchronous, even when permission or a final result is outstanding.
    @MainActor public static func stopForPrivacyLock() {
        DictationEngine.clearForLock()
    }
}

/// A single, user-initiated dictation. Audio stays in memory and never falls
/// back to server recognition, even if the device loses language support.
@MainActor
final class DictationEngine: ObservableObject {
    @Published private(set) var isActive = false
    @Published private(set) var isRecording = false
    @Published private(set) var isFinishing = false
    @Published private(set) var transcript = ""
    @Published private(set) var errorMessage: String?

    private static weak var current: DictationEngine?
    fileprivate static func stopCurrent() { current?.stop() }

    func clearTranscript() {
        guard !isActive else { return }
        transcript = ""
    }
    // Completed sessions can still belong to mounted views when a lock follows
    // a background interruption. Never retain a view's engine for this registry.
    private static let sessions = NSHashTable<DictationEngine>.weakObjects()

    fileprivate static func clearForLock() {
        for engine in sessions.allObjects {
            engine.stop()
            engine.transcript = ""
            engine.errorMessage = nil
        }
    }
    private var sessionID: UUID?
    private var capture: (any DictationSource)?
    private var timeout: Task<Void, Never>?
    private var observers = Set<AnyCancellable>()

    func start() {
        #if DEBUG && targetEnvironment(simulator)
        // UI tests exercise the same permission and final-result state machine
        // without ever opening the host microphone.
        if ProcessInfo.processInfo.environment["COPE_UI_TEST_DICTATION"] == "1" {
            start(using: FixtureSpeech())
            return
        }
        #endif
        start(using: DictationCapture())
    }

    func start(using audio: any DictationSource) {
        guard !isActive else { return }
        Self.current?.stop()
        Self.sessions.add(self)
        Self.current = self
        let id = UUID()
        sessionID = id
        transcript = ""
        errorMessage = nil
        isActive = true
        observe(UIApplication.didEnterBackgroundNotification, id: id)

        // Permission sheets cannot be dismissed programmatically. Ignore
        // late responses from a previous session.
        capture = audio
        Task { [weak self] in
            guard self?.sessionID == id else { return }
            let error = await audio.prepare()
            guard let self, self.sessionID == id else { return }
            if let error {
                self.fail(error)
                return
            }
            self.beginRecording(audio, id: id)
        }
    }

    func finishRecording() {
        guard let id = sessionID, isRecording else { return }
        isFinishing = true
        isRecording = false
        // Close the microphone immediately, but give Speech time to return
        // the last words. The most recent partial survives a timeout.
        capture?.endAudio()
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(1500))
            guard !Task.isCancelled, let self, self.sessionID == id else { return }
            self.fail("Dictation ended before all words were confirmed. Review your text.")
        }
    }

    func stop() {
        sessionID = nil
        timeout?.cancel()
        timeout = nil
        isFinishing = false
        observers.removeAll()
        capture?.cancel()
        capture = nil
        if Self.current === self { Self.current = nil }
        isRecording = false
        isActive = false
    }

    private func beginRecording(_ audio: any DictationSource, id: UUID) {
        guard UIApplication.shared.applicationState != .background else {
            stop()
            return
        }
        do {
            try audio.start() { [weak self] text, final, failed in
                Task { @MainActor in
                    guard let self, self.sessionID == id else { return }
                    if let text, !text.isEmpty { self.transcript = text }
                    if failed {
                        self.fail("Dictation stopped. Review your text and try again or type instead.")
                    } else if final {
                        self.stop()
                    }
                }
            }
            isRecording = true
            observe(AVAudioSession.interruptionNotification, id: id)
            observe(AVAudioSession.mediaServicesWereResetNotification, id: id)
            if let engine = audio.audioEngine { observe(.AVAudioEngineConfigurationChange, id: id, object: engine) }
        } catch {
            fail("Couldn’t start the microphone. Try again or type instead.")
        }
    }

    private func observe(_ name: Notification.Name, id: UUID, object: AnyObject? = nil) {
        NotificationCenter.default.publisher(for: name, object: object)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                guard let self, self.sessionID == id else { return }
                guard !self.isFinishing || name == UIApplication.didEnterBackgroundNotification else { return }
                self.fail("Dictation was interrupted. Review your text before continuing.")
            }
            .store(in: &observers)
    }

    private func fail(_ message: String) {
        errorMessage = message
        stop()
    }
}

protocol DictationSource: AnyObject {
    var audioEngine: AVAudioEngine? { get }
    @MainActor func prepare() async -> String?
    func start(update: @escaping @Sendable (String?, Bool, Bool) -> Void) throws
    func endAudio()
    func cancel()
}

#if DEBUG && targetEnvironment(simulator)
private final class FixtureSpeech: DictationSource {
    var audioEngine: AVAudioEngine? { nil }
    private var update: (@Sendable (String?, Bool, Bool) -> Void)?
    @MainActor func prepare() async -> String? { nil }
    func start(update: @escaping @Sendable (String?, Bool, Bool) -> Void) {
        self.update = update
        update("A quiet", false, false)
    }
    func endAudio() {
        update?("A quiet walk", true, false)
        cancel()
    }
    func cancel() { update = nil }
}
#endif

/// Scope audio resources to the owning view's session, including failed starts.
/// Framework callbacks run off the main actor and only forward value types.
private final class DictationCapture: DictationSource {
    var audioEngine: AVAudioEngine? { engine }
    private var recognizer: SFSpeechRecognizer?
    private var cancelled = false
    private var ended = false

    @MainActor func prepare() async -> String? {
        guard let speech = SFSpeechRecognizer(locale: .current), speech.supportsOnDeviceRecognition else {
            return "On-device dictation isn’t available for this language. You can still type."
        }
        let authorized = await Self.authorizeSpeech()
        guard !cancelled, authorized else {
            return "Allow Speech Recognition in Settings to dictate, or type instead."
        }
        guard await AVAudioApplication.requestRecordPermission() else {
            return "Allow Microphone access in Settings to dictate, or type instead."
        }
        guard speech.isAvailable, speech.supportsOnDeviceRecognition else {
            return "On-device dictation is unavailable. Try again later or type instead."
        }
        recognizer = speech
        return nil
    }

    private static func authorizeSpeech() async -> Bool {
        await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status == .authorized)
            }
        }
    }

    let engine = AVAudioEngine()
    private let request = SFSpeechAudioBufferRecognitionRequest()
    private let session = AVAudioSession.sharedInstance()
    private var task: SFSpeechRecognitionTask?
    private var installedTap = false
    private var activated = false

    func start(
        update: @escaping @Sendable (String?, Bool, Bool) -> Void
    ) throws {
        guard let recognizer, recognizer.supportsOnDeviceRecognition else {
            throw CocoaError(.featureUnsupported)
        }
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true)
        activated = true
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw CocoaError(.featureUnsupported)
        }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [request] buffer, _ in
            request.append(buffer)
        }
        installedTap = true
        engine.prepare()
        try engine.start()
        task = recognizer.recognitionTask(with: request) { result, error in
            update(result?.bestTranscription.formattedString, result?.isFinal == true, error != nil)
        }
    }

    func endAudio() {
        guard !ended else { return }
        ended = true
        if installedTap { engine.inputNode.removeTap(onBus: 0) }
        engine.stop()
        request.endAudio()
        if activated { try? session.setActive(false, options: .notifyOthersOnDeactivation) }
    }

    func cancel() {
        guard !cancelled else { return }
        cancelled = true
        endAudio()
        task?.cancel()
    }

    deinit { cancel() }
}
#endif
