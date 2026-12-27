import AVFAudio
import XCTest
@testable import COPE

@MainActor
private final class TestSleepLoop: SleepLoop {
    var numberOfLoops = 0
    var volume: Float = 1
    var isPlaying = false
    var canPlay = true
    var initialVolume: Float?
    var lastFade: TimeInterval?

    func play() -> Bool {
        initialVolume = volume
        isPlaying = canPlay
        return isPlaying
    }

    func setVolume(_ value: Float, fadeDuration: TimeInterval) {
        volume = value
        lastFade = fadeDuration
    }

    func stop() { isPlaying = false }
}

@MainActor
private final class TestSleepAudio {
    let events = NotificationCenter()
    var loops: [TestSleepLoop] = []
    var activations = 0
    var deactivations = 0
    var canOpen = true
    var canActivate = true
    var canPlay = true

    func player() -> SleepPlayer {
        SleepPlayer(open: { [self] _ in
            guard canOpen else { throw CocoaError(.fileNoSuchFile) }
            let loop = TestSleepLoop()
            loop.canPlay = canPlay
            loops.append(loop)
            return loop
        }, activate: { [self] in
            guard canActivate else { throw CocoaError(.featureUnsupported) }
            activations += 1
        }, deactivate: { [self] in
            deactivations += 1
        }, events: events)
    }

    func post(_ name: Notification.Name, _ info: [String: UInt] = [:]) async {
        events.post(name: name, object: nil, userInfo: info)
        // Allow the notification subscription to run on the main queue.
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { continuation.resume() }
        }
    }
}

final class SleepPlayerTests: XCTestCase {
    func testSoundFilesAreBundledAndBackgroundAudioIsEnabled() throws {
        let modes = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])
        XCTAssertTrue(modes.contains("audio"))
        XCTAssertEqual(SleepSound.allCases, [.ocean, .rain, .river, .pines, .fan, .hearth, .train, .window])
        XCTAssertEqual(SleepSound.Collection.allCases.flatMap(\.sounds), SleepSound.allCases)
        for group in SleepSound.Collection.allCases {
            XCTAssertTrue(group.sounds.allSatisfy { $0.collection == group })
        }
        for sound in SleepSound.allCases {
            let file = try sound.file()
            XCTAssertTrue(file.isFileURL)
            if sound.collection == .indoors {
                let image = try XCTUnwrap(Bundle.main.url(forResource: "room-" + sound.rawValue, withExtension: "jpg"))
                XCTAssertTrue(image.isFileURL)
            }
            let audio = try AVAudioPlayer(contentsOf: file)
            XCTAssertGreaterThanOrEqual(audio.duration, 39.9)
            XCTAssertFalse(audio.isPlaying)
        }
    }

    @MainActor
    func testSilentUntilExplicitPlayAndSwitchPreservesDeadline() async throws {
        let audio = TestSleepAudio()
        let player = audio.player()
        player.select(.rain)
        player.setVolume(0.2)
        XCTAssertFalse(player.isPlaying)
        XCTAssertEqual(audio.activations, 0)
        XCTAssertNil(player.deadline)
        XCTAssertEqual(player.minutes, 30)
        player.play()
        player.play()
        let first = try XCTUnwrap(audio.loops.first)
        let due = try XCTUnwrap(player.deadline)
        XCTAssertEqual(audio.loops.count, 1)
        XCTAssertEqual(first.numberOfLoops, -1)
        XCTAssertEqual(first.initialVolume, 0)
        XCTAssertEqual(first.volume, 0.2)
        XCTAssertGreaterThan(try XCTUnwrap(first.lastFade), 0)
        player.select(.river)
        XCTAssertEqual(player.deadline, due)
        XCTAssertEqual(first.volume, 0)
        XCTAssertEqual(audio.activations, 1)
        XCTAssertEqual(audio.loops.count, 2)
        XCTAssertEqual(audio.loops.last?.volume, 0.2)
        player.refresh(now: due)
        XCTAssertFalse(audio.loops.contains { $0.isPlaying })
        XCTAssertEqual(audio.deactivations, 1)
    }

    @MainActor
    func testContinuousChoiceDoesNotStartOrRestartSoundAndCanBeRetimed() async throws {
        let audio = TestSleepAudio()
        let player = audio.player()
        player.setTimer(nil)
        XCTAssertNil(player.minutes)
        XCTAssertFalse(player.isPlaying)
        player.select(.window)
        XCTAssertEqual(audio.activations, 0)
        player.play()
        XCTAssertNil(player.deadline)
        player.refresh(now: .now + .seconds(86_400))
        XCTAssertTrue(player.isPlaying)
        player.select(.fan)
        XCTAssertNil(player.deadline)
        player.setTimer(15)
        let deadline = try XCTUnwrap(player.deadline)
        player.refresh(now: deadline - .seconds(4))
        XCTAssertTrue(player.isFading)
        player.setTimer(nil)
        XCTAssertFalse(player.isFading)
        XCTAssertEqual(audio.loops.last?.volume, player.volume)
        player.refresh(now: deadline + .seconds(1))
        XCTAssertTrue(player.isPlaying)
        XCTAssertNil(player.deadline)
        await audio.post(AVAudioSession.interruptionNotification,
                         [AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue])
        XCTAssertEqual(player.stopReason, .interrupted)
        XCTAssertFalse(player.isPlaying)
        XCTAssertFalse(audio.loops.contains { $0.isPlaying })
    }

    @MainActor
    func testDeadlineFadeTimerChangeAndLateWake() async throws {
        let audio = TestSleepAudio()
        let player = audio.player()
        player.play()
        let firstEnd = try XCTUnwrap(player.deadline)
        let loop = try XCTUnwrap(audio.loops.first)
        player.refresh(now: firstEnd - .seconds(8))
        XCTAssertTrue(player.isFading)
        XCTAssertEqual(loop.lastFade, 8)
        XCTAssertEqual(loop.volume, 0)
        player.setVolume(0.9)
        XCTAssertEqual(loop.volume, 0)
        player.setTimer(60)
        let later = try XCTUnwrap(player.deadline)
        XCTAssertFalse(player.isFading)
        XCTAssertGreaterThan(later, firstEnd)
        XCTAssertEqual(loop.volume, player.volume)
        player.setTimer(-1)
        XCTAssertEqual(player.deadline, later)
        player.refresh(now: later + .seconds(100))
        XCTAssertFalse(loop.isPlaying)
        XCTAssertFalse(player.isPlaying)
        XCTAssertEqual(player.stopReason, .timer)
        XCTAssertNil(player.deadline)
        XCTAssertEqual(audio.deactivations, 1)
    }

    @MainActor
    func testDisconnectedOutputStopsBothTracksAndNeverRestarts() async {
        let audio = TestSleepAudio()
        let player = audio.player()
        player.play()
        player.select(.pines)
        await audio.post(AVAudioSession.routeChangeNotification,
                         [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue])
        XCTAssertFalse(player.isPlaying)
        XCTAssertFalse(audio.loops.contains { $0.isPlaying })
        XCTAssertEqual(player.stopReason, .disconnected)
        await audio.post(AVAudioSession.routeChangeNotification,
                         [AVAudioSessionRouteChangeReasonKey: AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue])
        XCTAssertFalse(player.isPlaying)
        XCTAssertEqual(audio.activations, 1)
        XCTAssertEqual(audio.deactivations, 1)
    }

    @MainActor
    func testInterruptionsAndServiceResetRequireExplicitReplay() async {
        let audio = TestSleepAudio()
        let player = audio.player()
        for event in [AVAudioSession.interruptionNotification, AVAudioSession.mediaServicesWereResetNotification,
                      AVAudioSession.mediaServicesWereLostNotification] {
            player.play()
            XCTAssertTrue(player.isPlaying)
            await audio.post(event, [AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.began.rawValue])
            await audio.post(AVAudioSession.interruptionNotification,
                             [AVAudioSessionInterruptionTypeKey: AVAudioSession.InterruptionType.ended.rawValue])
            player.refresh()
            XCTAssertFalse(player.isPlaying)
            XCTAssertNil(player.deadline)
            XCTAssertEqual(player.stopReason, .interrupted)
        }
        XCTAssertEqual(audio.activations, 3)
        XCTAssertEqual(audio.deactivations, 3)
    }

    @MainActor
    func testUnavailableFileActivationFailureAndFailedPlayNeverReportSuccess() async {
        let audio = TestSleepAudio()
        let player = audio.player()
        audio.canOpen = false
        player.play()
        XCTAssertEqual(player.stopReason, .unavailable)
        XCTAssertFalse(player.isPlaying)
        audio.canOpen = true
        audio.canActivate = false
        player.play()
        XCTAssertEqual(audio.activations, 0)
        XCTAssertFalse(player.isPlaying)
        audio.canActivate = true
        audio.canPlay = false
        player.play()
        XCTAssertEqual(audio.deactivations, 1)
        XCTAssertFalse(player.isPlaying)
        XCTAssertNil(player.deadline)
        audio.canPlay = true
        player.play()
        XCTAssertNil(player.stopReason)
        audio.canOpen = false
        player.select(.rain)
        XCTAssertEqual(player.stopReason, .unavailable)
        XCTAssertFalse(audio.loops.contains { $0.isPlaying })
        XCTAssertEqual(audio.deactivations, 2)
    }

    @MainActor
    func testManualStopFadesAndFastReplayKeepsTheNewSession() async throws {
        let audio = TestSleepAudio()
        let player = audio.player()
        player.play()
        let first = try XCTUnwrap(audio.loops.first)
        player.stop()
        XCTAssertFalse(player.isPlaying)
        XCTAssertNil(player.deadline)
        XCTAssertEqual(first.volume, 0)
        XCTAssertGreaterThan(try XCTUnwrap(first.lastFade), 0)
        player.play()
        for _ in 0..<100 where first.isPlaying { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(first.isPlaying)
        XCTAssertTrue(player.isPlaying)
        XCTAssertEqual(audio.deactivations, 0)
        player.setVolume(2)
        player.setVolume(.nan)
        XCTAssertEqual(player.volume, 1)
        player.setVolume(0)
        player.play()
        XCTAssertFalse(player.isPlaying)
        for _ in 0..<100 where audio.deactivations == 0 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(audio.deactivations, 1)
    }
}
