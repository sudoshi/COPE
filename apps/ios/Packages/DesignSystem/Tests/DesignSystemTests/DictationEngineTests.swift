#if os(iOS)
import AVFAudio
import XCTest
@testable import DesignSystem

private final class FakeDictationSource: DictationSource {
    let audioEngine: AVAudioEngine? = nil
    var update: (@Sendable (String?, Bool, Bool) -> Void)?
    var ended = false
    var cancelled = false
    var failure: String?

    var permission: (@MainActor () async -> Void)?

    @MainActor func prepare() async -> String? {
        await permission?()
        return failure
    }
    func start(update: @escaping @Sendable (String?, Bool, Bool) -> Void) throws { self.update = update }
    func endAudio() { ended = true }
    func cancel() { cancelled = true }
}

final class DictationEngineTests: XCTestCase {
    @MainActor
    func testCoveringAnEditorStopsRecordingAndRejectsLateSpeech() async {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        engine.start(using: audio)
        await Task.yield()
        audio.update?("Draft", false, false)
        await Task.yield()
        DictationPrivacy.stopForPresentation()
        XCTAssertTrue(audio.cancelled)
        XCTAssertFalse(engine.isActive)
        XCTAssertEqual(engine.transcript, "Draft")
        engine.clearTranscript()
        audio.update?("Late", true, false)
        await Task.yield()
        XCTAssertEqual(engine.transcript, "")
    }

    @MainActor
    func testPrivacyLockCancelsRecordingAndDiscardsQueuedAndLateResults() async {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        engine.start(using: audio)
        await Task.yield()
        XCTAssertTrue(engine.isRecording)
        audio.update?("Partial", false, false)
        await Task.yield()
        XCTAssertEqual(engine.transcript, "Partial")
        audio.update?("Queued", false, false)
        DictationPrivacy.stopForPrivacyLock()
        XCTAssertTrue(audio.cancelled)
        XCTAssertFalse(engine.isRecording)
        XCTAssertFalse(engine.isActive)
        XCTAssertEqual(engine.transcript, "")
        audio.update?("Late", true, false)
        await Task.yield()
        XCTAssertEqual(engine.transcript, "")
        XCTAssertNil(engine.errorMessage)
    }

    @MainActor
    func testPrivacyLockWhileRequestingPermissionPreventsRecording() async {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        var grantPermission: CheckedContinuation<Void, Never>?
        audio.permission = {
            await withCheckedContinuation { grantPermission = $0 }
        }
        engine.start(using: audio)
        await Task.yield()
        XCTAssertNotNil(grantPermission)
        DictationPrivacy.stopForPrivacyLock()
        XCTAssertTrue(audio.cancelled)
        XCTAssertFalse(engine.isActive)
        grantPermission?.resume()
        await Task.yield()
        XCTAssertNil(audio.update)
        XCTAssertFalse(engine.isRecording)
        XCTAssertNil(engine.errorMessage)
    }

    @MainActor
    func testPrivacyLockScrubsAlreadyStoppedAndFinishingEngines() async {
        let stopped = DictationEngine()
        let first = FakeDictationSource()
        stopped.start(using: first)
        await Task.yield()
        first.update?("Completed", true, false)
        await Task.yield()
        XCTAssertFalse(stopped.isActive)
        XCTAssertEqual(stopped.transcript, "Completed")
        let finishing = DictationEngine()
        let second = FakeDictationSource()
        finishing.start(using: second)
        await Task.yield()
        second.update?("Partial", false, false)
        await Task.yield()
        finishing.finishRecording()
        XCTAssertTrue(finishing.isFinishing)
        DictationPrivacy.stopForPrivacyLock()
        XCTAssertEqual(stopped.transcript, "")
        XCTAssertTrue(second.cancelled)
        XCTAssertFalse(finishing.isFinishing)
        XCTAssertEqual(finishing.transcript, "")
    }

    @MainActor
    func testStopClosesMicrophoneAndAcceptsFinalWords() async throws {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        engine.start(using: audio)
        await Task.yield()
        XCTAssertTrue(engine.isRecording)
        audio.update?("I feel", false, false)
        await Task.yield()
        engine.finishRecording()
        XCTAssertTrue(audio.ended)
        XCTAssertTrue(engine.isFinishing)
        XCTAssertFalse(engine.isRecording)
        XCTAssertTrue(engine.isActive)
        audio.update?("I feel better.", true, false)
        await Task.yield()
        XCTAssertEqual(engine.transcript, "I feel better.")
        XCTAssertFalse(engine.isActive)
        XCTAssertTrue(audio.cancelled)
        XCTAssertNil(engine.errorMessage)
    }

    @MainActor
    func testTimeoutRetainsPartialAndIgnoresStaleCallback() async throws {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        engine.start(using: audio)
        await Task.yield()
        audio.update?("Partial", false, false)
        await Task.yield()
        engine.finishRecording()
        try await Task.sleep(for: .seconds(2))
        XCTAssertFalse(engine.isActive)
        XCTAssertEqual(engine.transcript, "Partial")
        XCTAssertNotNil(engine.errorMessage)
        let next = FakeDictationSource()
        engine.start(using: next)
        audio.update?("Too late", true, false)
        await Task.yield()
        XCTAssertTrue(engine.isRecording)
        XCTAssertEqual(engine.transcript, "")
        engine.stop()
    }

    @MainActor
    func testDeniedOrCancelledBeforeStart() async {
        let engine = DictationEngine()
        let audio = FakeDictationSource()
        audio.failure = "Denied"
        engine.start(using: audio)
        await Task.yield()
        XCTAssertEqual(engine.errorMessage, "Denied")
        XCTAssertFalse(engine.isActive)
        XCTAssertNil(audio.update)
        let next = FakeDictationSource()
        engine.start(using: next)
        engine.stop()
        await Task.yield()
        XCTAssertTrue(next.cancelled)
        XCTAssertNil(next.update)
        XCTAssertFalse(engine.isActive)
    }
}
#endif
