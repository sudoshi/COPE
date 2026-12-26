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

    func prepare() async -> String? { failure }
    func start(update: @escaping @Sendable (String?, Bool, Bool) -> Void) throws { self.update = update }
    func endAudio() { ended = true }
    func cancel() { cancelled = true }
}

final class DictationEngineTests: XCTestCase {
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
