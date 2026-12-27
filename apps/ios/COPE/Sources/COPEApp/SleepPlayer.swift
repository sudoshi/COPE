import AVFAudio
import Combine
import Foundation

enum SleepSound: String, CaseIterable, Identifiable {
    case ocean, rain, river, pines
    case fan, hearth, train, window
    var id: String { rawValue }

    enum Collection: String, CaseIterable {
        case nature = "Nature"
        case indoors = "Indoors"
        var sounds: [SleepSound] {
            switch self {
            case .nature: [.ocean, .rain, .river, .pines]
            case .indoors: [.fan, .hearth, .train, .window]
            }
        }
    }

    var collection: Collection {
        Collection.indoors.sounds.contains(self) ? .indoors : .nature
    }

    var title: String {
        switch self {
        case .ocean: "Ocean waves"
        case .rain: "Soft rain"
        case .river: "River"
        case .pines: "Pine forest"
        case .fan: "Soft fan"
        case .hearth: "Fireplace"
        case .train: "Night train"
        case .window: "Rain on glass"
        }
    }

    func file(in bundle: Bundle = .main) throws -> URL {
        guard let url = bundle.url(forResource: rawValue, withExtension: "m4a") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return url
    }
}

@MainActor
protocol SleepLoop: AnyObject {
    var numberOfLoops: Int { get set }
    var volume: Float { get set }
    var isPlaying: Bool { get }
    func play() -> Bool
    func setVolume(_ volume: Float, fadeDuration duration: TimeInterval)
    func stop()
}

extension AVAudioPlayer: SleepLoop {}

/// Independent of the account and its view hierarchy. A privacy lock can remove
/// the room while the chosen sound and its monotonic sleep timer keep running.
@MainActor
final class SleepPlayer: NSObject, ObservableObject {
    static let shared = SleepPlayer()
    static let timers = [15, 30, 45, 60, 90, 120]

    enum StopReason: Equatable {
        case timer, disconnected, interrupted, unavailable

        var message: String {
            switch self {
            case .timer: "Your sleep timer ended."
            case .disconnected: "Sound stopped when your audio device disconnected. Check the output before playing again."
            case .interrupted: "Audio was interrupted. Tap Play when you’re ready."
            case .unavailable: "This sound couldn’t play. Try another sound or check your audio output."
            }
        }
    }

    @Published private(set) var sound = SleepSound.ocean
    @Published private(set) var isPlaying = false
    @Published private(set) var stopReason: StopReason?
    /// The default is timed. Only an explicit “Until I stop” choice removes it.
    @Published private(set) var minutes: Int? = 30
    @Published private(set) var volume: Float = 0.3
    @Published private(set) var isFading = false
    private(set) var deadline: ContinuousClock.Instant?

    private let open: (SleepSound) throws -> any SleepLoop
    private let activate: () throws -> Void
    private let deactivate: () -> Void
    private let events: NotificationCenter
    private var subscriptions: Set<AnyCancellable> = []
    private var sessionID: UUID?
    private var current: (any SleepLoop)?
    private var outgoing: (any SleepLoop)?
    private var transition: Task<Void, Never>?
    private var timer: Task<Void, Never>?
    private static let fade: Duration = .seconds(12)

    init(open: @escaping (SleepSound) throws -> any SleepLoop = { try AVAudioPlayer(contentsOf: $0.file()) },
         activate: @escaping () throws -> Void = {
             let session = AVAudioSession.sharedInstance()
             try session.setCategory(.playback, mode: .default)
             try session.setActive(true)
         },
         deactivate: @escaping () -> Void = {
             // A newly started dictation session owns the route once it switches to recording.
             let session = AVAudioSession.sharedInstance()
             if session.category == .playback {
                 try? session.setActive(false, options: .notifyOthersOnDeactivation)
             }
         },
         events: NotificationCenter = .default) {
        self.open = open
        self.activate = activate
        self.deactivate = deactivate
        self.events = events
    }

    func select(_ choice: SleepSound) {
        guard choice != sound, !isFading else { return }
        sound = choice
        stopReason = nil
        if isPlaying { startLoop() }
    }

    func play() {
        guard !isPlaying, volume > 0 else { return }
        startLoop()
    }

    func clearNotice() {
        stopReason = nil
    }

    func stop() {
        guard let current else { return }
        self.current = nil
        cancelTimer()
        isPlaying = false
        fadeOut(current)
    }

    func setVolume(_ value: Float) {
        guard value.isFinite, !isFading else { return }
        volume = min(1, max(0, value))
        if volume == 0 { stop(); return }
        current?.setVolume(volume, fadeDuration: 0.1)
    }

    func setTimer(_ value: Int?) {
        if let value, !Self.timers.contains(value) { return }
        minutes = value
        if isPlaying {
            if isFading { current?.setVolume(volume, fadeDuration: 1) }
            startTimer()
        }
    }

    private func startLoop() {
        do {
            let next = try open(sound)
            if sessionID == nil {
                try activate()
                observeAudio()
            }
            next.numberOfLoops = -1
            next.volume = 0
            (next as? AVAudioPlayer)?.delegate = self
            guard next.play() else {
                next.stop()
                throw CocoaError(.fileReadUnknown)
            }
            if let current { fadeOut(current) }
            current = next
            next.setVolume(volume, fadeDuration: 1.5)
            stopReason = nil
            isPlaying = true
            // Trying a different sound should never extend a sleep timer.
            if deadline == nil { startTimer() }
        } catch {
            end(.unavailable)
        }
    }

    private func fadeOut(_ loop: any SleepLoop) {
        transition?.cancel()
        outgoing?.stop()
        outgoing = loop
        loop.setVolume(0, fadeDuration: 0.35)
        transition = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            guard let self else { return }
            outgoing?.stop()
            outgoing = nil
            if current == nil { releaseSession() }
        }
    }

    private func startTimer() {
        cancelTimer()
        guard let minutes else { return }
        let due = ContinuousClock.now.advanced(by: .seconds(minutes * 60))
        deadline = due
        timer = Task { [weak self] in
            do {
                try await ContinuousClock().sleep(until: due - Self.fade)
                self?.refresh()
                try await ContinuousClock().sleep(until: due)
                self?.refresh()
            } catch { return }
        }
    }

    private func cancelTimer() {
        timer?.cancel()
        timer = nil
        deadline = nil
        isFading = false
    }

    /// Also checked when returning from the lock screen. Never restart here.
    func refresh(now: ContinuousClock.Instant = .now) {
        guard let current else { return }
        if let deadline, now >= deadline {
            end(.timer)
        } else if !current.isPlaying {
            end(.interrupted)
        } else if let deadline, !isFading, now >= deadline - Self.fade {
            isFading = true
            let remaining = now.duration(to: deadline).components
            let seconds = Double(remaining.seconds) + Double(remaining.attoseconds) / 1e18
            current.setVolume(0, fadeDuration: seconds)
        }
    }

    private func end(_ reason: StopReason) {
        cancelTimer()
        transition?.cancel()
        outgoing?.stop()
        outgoing = nil
        current?.stop()
        current = nil
        releaseSession()
        if isPlaying || reason == .unavailable { stopReason = reason }
        isPlaying = false
    }

    private func releaseSession() {
        guard sessionID != nil else { return }
        sessionID = nil
        subscriptions.removeAll()
        deactivate()
    }

    private func observeAudio() {
        let id = UUID()
        sessionID = id
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                     AVAudioSession.mediaServicesWereLostNotification, AVAudioSession.mediaServicesWereResetNotification] {
            events.publisher(for: name)
                .receive(on: DispatchQueue.main)
                .sink { [weak self] event in
                    guard let self, sessionID == id else { return }
                    switch event.name {
                    case AVAudioSession.routeChangeNotification:
                        let raw = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
                        switch raw.flatMap(AVAudioSession.RouteChangeReason.init(rawValue:)) {
                        case .oldDeviceUnavailable, .noSuitableRouteForCategory:
                            end(.disconnected)
                        case .categoryChange where AVAudioSession.sharedInstance().category != .playback:
                            end(.interrupted)
                        default: break
                        }
                    case AVAudioSession.interruptionNotification:
                        let raw = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                        if raw != AVAudioSession.InterruptionType.ended.rawValue { end(.interrupted) }
                    default: end(.interrupted)
                    }
                }
                .store(in: &subscriptions)
        }
    }
}

extension SleepPlayer: AVAudioPlayerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        unexpectedEnd(ObjectIdentifier(player))
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: (any Error)?) {
        unexpectedEnd(ObjectIdentifier(player))
    }

    private nonisolated func unexpectedEnd(_ id: ObjectIdentifier) {
        Task { @MainActor [weak self] in
            guard let self, let current, ObjectIdentifier(current) == id else { return }
            end(.unavailable)
        }
    }
}
