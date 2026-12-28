import SwiftUI
import CoreHaptics
import struct DesignSystem.CopeCard

enum Sanctuary: String, CaseIterable, Identifiable {
    case breath, ground, anchor, sleep
    var id: String { rawValue }
    var name: String {
        switch self {
        case .breath: "Steady breath"
        case .ground: "Sensory grounding"
        case .anchor: "One tiny anchor"
        case .sleep: "Wind down"
        }
    }
    var icon: String {
        switch self {
        case .breath: "wind"
        case .ground: "hand.raised"
        case .anchor: "leaf"
        case .sleep: "moon.stars"
        }
    }

    static func order(highAnxiety: Bool, lowMood: Bool, protectSleep: Bool) -> [Self] {
        var first = [Self]()
        if highAnxiety { first += [.breath, .ground] }
        if lowMood { first.append(.anchor) }
        if protectSleep { first.append(.sleep) }
        return first + allCases.filter { !first.contains($0) }
    }

    func cue(second: Int) -> String? {
        guard (0..<60).contains(second) else { return nil }
        switch self {
        case .breath:
            guard second < 48 else { return "Return to your usual breathing." }
            return ["Breathe in", "Hold gently", "Breathe out", "Rest"][second / 4 % 4]
        case .ground:
            switch second {
            case 0..<20: return "Notice five things you can see."
            case 20..<36: return "Feel four surfaces or textures."
            case 36..<48: return "Listen for three sounds."
            case 48..<56: return "Notice two scents."
            default: return "Notice one taste."
            }
        case .anchor, .sleep: return nil
        }
    }

    func pulse(second: Int, reduced: Bool) -> Bool {
        !reduced && cue(second: second) != nil && cue(second: second) != cue(second: second - 1)
    }

    func diameter(second: Int, reduced: Bool) -> CGFloat {
        guard self == .breath, !reduced, (0..<48).contains(second) else { return 116 }
        return second % 16 < 8 ? 166 : 94
    }
}

struct SanctuaryStrategy: Decodable, Identifiable {
    let id: UUID
    let name: String
}

struct SanctuaryCard: View {
    let api: APIClient
    let highAnxiety: Bool
    let lowMood: Bool
    let protectSleep: Bool
    @State private var selection: Sanctuary?

    var body: some View {
        CopeCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("A moment for you").font(.headline).accessibilityAddTraits(.isHeader)
                ForEach(Sanctuary.order(highAnxiety: highAnxiety, lowMood: lowMood, protectSleep: protectSleep)) { tool in
                    if tool == .breath && highAnxiety { Text("Would a quiet minute help?") }
                    if tool == .anchor && lowMood { Text("No big goals today. Pick one small thing if you like.") }
                    if tool == .sleep && protectSleep { Text("Want help settling into a quieter evening?") }
                    Button {
                        selection = tool
                    } label: {
                        HStack {
                            Label(tool.name, systemImage: tool.icon)
                            Spacer()
                            if tool.cue(second: 0) != nil { Text("60s").font(.caption) }
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("sanctuary." + tool.id)
                }
            }
        }
        .sheet(item: $selection) { tool in
            SanctuarySession(api: api, tool: tool)
        }
    }
}

@MainActor
private final class SanctuaryHaptics: ObservableObject {
    private var engine: CHHapticEngine?
    private var player: (any CHHapticPatternPlayer)?

    func play() {
        guard !UIAccessibility.isReduceMotionEnabled,
              CHHapticEngine.capabilitiesForHardware().supportsHaptics else { return }
        do {
            if engine == nil {
                engine = try CHHapticEngine()
                engine?.playsHapticsOnly = true
            }
            try engine?.start()
            let event = CHHapticEvent(eventType: .hapticTransient, parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.3),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.15)
            ], relativeTime: 0)
            let pattern = try CHHapticPattern(events: [event], parameters: [])
            player = try engine?.makePlayer(with: pattern)
            try player?.start(atTime: CHHapticTimeImmediate)
        } catch { stop() }
    }

    func stop() {
        try? player?.stop(atTime: CHHapticTimeImmediate)
        player = nil
        engine?.stop(completionHandler: nil)
        engine = nil
    }
}

private struct SanctuarySession: View {
    let api: APIClient
    let tool: Sanctuary
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduced
    @StateObject private var haptics = SanctuaryHaptics()
    @State private var elapsed = 0
    @State private var completed = false
    @State private var chosen: String?
    @State private var started = ContinuousClock.now
    @State private var strategies = [SanctuaryStrategy]()
    @State private var unavailable = false
    @State private var tactile = true
    @State private var diameter: CGFloat = 94
    private var still: Bool { reduced || UIAccessibility.isReduceMotionEnabled }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    if completed {
                        Text(chosen ?? "Take another moment if you like.")
                            .font(.title2).accessibilityIdentifier("sanctuary.complete")
                    } else {
                        switch tool {
                        case .breath, .ground: minute
                        case .anchor: anchors
                        case .sleep:
                            Text("Try a quieter evening").font(.title2)
                            Text("Dim the lights and set aside bright screens. Choose a quiet activity you enjoy.")
                            Text("If you’re lying awake, try a quiet spot away from bed and return when you feel sleepy.")
                            Text("Aim for a similar wake-up time each morning.")
                            Button("Finish wind-down") { finish() }
                                .buttonStyle(.borderedProminent)
                                .tint(CopeColor.actionFill)
                                .accessibilityIdentifier("sanctuary.finish")
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(24)
            }
            .navigationTitle(tool.name)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(completed ? "Done" : "Close") { dismiss() }
                        .accessibilityIdentifier("sanctuary.done")
                }
            }
        }
        .privacySensitive()
        .onDisappear { haptics.stop() }
        .onChange(of: reduced) { _, value in
            if value { haptics.stop() }
        }
        .onChange(of: phase) { _, value in
            if value != .active { haptics.stop(); dismiss() }
        }
    }

    private var minute: some View {
        VStack(spacing: 20) {
            ZStack {
                Circle().fill(CopeColor.primary.opacity(0.16))
                    .frame(width: still ? 116 : diameter, height: still ? 116 : diameter)
                    .accessibilityHidden(true)
                Text("\(max(0, 60 - elapsed))").font(.largeTitle.monospacedDigit())
                    .accessibilityLabel("\(max(0, 60 - elapsed)) seconds remaining")
            }.frame(height: 172)
            Text(tool.cue(second: elapsed) ?? "").font(.title.bold())
                .multilineTextAlignment(.center).accessibilityIdentifier("sanctuary.cue")
            Text(tool == .breath
                 ? "Use a comfortable pace. Skip any hold or stop if you feel uncomfortable."
                 : "Skip any sense that doesn’t work for you.")
            if !still && CHHapticEngine.capabilitiesForHardware().supportsHaptics {
                Toggle("Gentle taps", isOn: $tactile)
                    .copeSwitch()
                    .onChange(of: tactile) { _, value in if !value { haptics.stop() } }
            }
        }
        .frame(maxWidth: .infinity)
        .task {
            started = .now
            for second in 0..<60 {
                guard !Task.isCancelled, phase == .active else { return }
                elapsed = second
                if let cue = tool.cue(second: second), tool.cue(second: second - 1) != cue {
                    if UIAccessibility.isVoiceOverRunning {
                        UIAccessibility.post(notification: .announcement, argument: cue)
                    }
                    if tactile && tool.pulse(second: second, reduced: still) { haptics.play() }
                    withAnimation(still ? nil : .easeInOut(duration: 4)) {
                        diameter = tool.diameter(second: second, reduced: still)
                    }
                }
                do { try await Task.sleep(until: started.advanced(by: .seconds(second + 1)), clock: .continuous) }
                catch { return }
            }
            if !Task.isCancelled && phase == .active { finish() }
        }
    }

    private var anchors: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Pick one small thing. You can also leave this for later.")
            ForEach(["Drink some water", "Open a window", "Step outside", "Text someone I trust", "Rest for a moment"], id: \.self) { name in
                Button(name) { finish(name) }.accessibilityIdentifier("sanctuary.pick")
            }
            if unavailable { Text("Couldn’t load your saved strategies.").font(.footnote) }
            if !strategies.isEmpty { Text("Your strategies").font(.headline) }
            ForEach(strategies) { strategy in
                Button { finish(strategy.name) } label: { Text(verbatim: strategy.name) }
                    .accessibilityIdentifier("sanctuary.strategy")
            }
        }
        .buttonStyle(.bordered)
        .task {
            do {
                strategies = try await api.liveRequest(path: "/api/v1/patients/me/strategies", as: [SanctuaryStrategy].self)
                    .filter { !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            } catch { unavailable = true }
        }
    }

    private func finish(_ choice: String? = nil) {
        guard !completed else { return }
        haptics.stop()
        chosen = choice
        completed = true
        let elapsed = started.duration(to: .now).components
        let duration = min(600_000, max(0, Int(elapsed.seconds) * 1000 + Int(elapsed.attoseconds / 1_000_000_000_000_000)))
        Task { await api.recordEvent(.microSanctuaryUsed, durationMS: duration) }
    }
}
