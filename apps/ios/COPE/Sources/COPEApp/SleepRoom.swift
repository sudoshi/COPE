import SwiftUI
import DesignSystem
import FeatureToday

/// A dark reading and listening surface, with no account or network dependency.
struct SleepRoom: View {
    private typealias Palette = DesignSystem.CopeColor
    @ObservedObject private var player = SleepPlayer.shared
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.verticalSizeClass) private var heightClass
    @State private var confirmClose = false
    @State private var guide = false
    @State private var support = false
    @State private var browsing: SleepSound.Collection?
    @State private var lastNature = SleepSound.ocean
    @State private var lastIndoor = SleepSound.fan
    @AccessibilityFocusState private var noticeFocused: Bool

    init(startWithGuide: Bool = false) {
        _guide = State(initialValue: startWithGuide)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            GeometryReader { bounds in
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        banner(availableHeight: bounds.size.height)
                        VStack(spacing: 12) {
                            guideButton
                            library
                            timer
                            volume
                            if typeSize.isAccessibilitySize { status }
                        }
                        .padding(.horizontal, CopeSpacing.screenH)
                    }
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
                    .padding(.bottom, 12)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            VStack(spacing: 10) {
                if !typeSize.isAccessibilitySize { status }
                playback
            }
            .frame(maxWidth: 560)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.vertical, 12)
        }
        .preferredColorScheme(.dark)
        .foregroundStyle(Palette.ink)
        .background(Palette.canvas.ignoresSafeArea())
        .interactiveDismissDisabled(player.isPlaying)
        .onAppear { player.refresh() }
        .onChange(of: player.isPlaying) { _, playing in
            if !playing { browsing = nil }
        }
        .onChange(of: phase) { _, newPhase in
            if newPhase == .active { player.refresh() }
        }
        .onChange(of: player.stopReason) { _, reason in noticeFocused = reason != nil }
        .alert("Stop the sound and close?", isPresented: $confirmClose) {
            Button("Keep listening", role: .cancel) {}
            Button("Stop and close", role: .destructive) {
                player.stop()
                dismiss()
            }
            .accessibilityIdentifier("sleep.confirmStop")
        } message: {
            Text("You can leave this screen open and lock your phone to keep listening.")
        }
        .sheet(isPresented: $guide) {
            SleepGuide(onOpenSupport: { player.stop() }).preferredColorScheme(.dark)
        }
        .fullScreenCover(isPresented: $support) { SafetyPlanView() }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button {
                if player.isPlaying {
                    confirmClose = true
                } else {
                    player.clearNotice()
                    dismiss()
                }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                    .background(Palette.surface, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close sleep sounds")
            .accessibilityIdentifier("sleep.close")
            Spacer(minLength: 0)
            CrisisButton {
                player.stop()
                support = true
            }
            .accessibilityIdentifier("sleep.support")
        }
        .frame(maxWidth: 560)
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.vertical, 10)
    }

    private func banner(availableHeight: CGFloat) -> some View {
        let compact = typeSize.isAccessibilitySize || heightClass == .compact || availableHeight < 430
        // Leave room for the whole volume control above the fixed playback bar on an SE.
        let height = min(245, max(66, availableHeight - 453))
        return Text("Sleep sounds")
            .font(CopeFont.display)
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("sleep.title")
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.bottom, 4)
            .frame(maxWidth: .infinity, minHeight: compact ? 44 : height, alignment: .bottomLeading)
            .background {
                if !compact {
                    LandscapeArt(player.sound.landscape)
                        .frame(height: max(220, height))
                        .frame(height: height, alignment: .top)
                        .clipped()
                        .overlay(LinearGradient(
                            stops: [
                                .init(color: Palette.canvas, location: 0),
                                .init(color: .clear, location: 0.18),
                                .init(color: .clear, location: 0.52),
                                .init(color: Palette.canvas.opacity(0.9), location: 0.84),
                                .init(color: Palette.canvas, location: 1)
                            ],
                            startPoint: .top, endPoint: .bottom))
                }
            }
    }

    private var guideButton: some View {
        Button { guide = true } label: {
            HStack(spacing: 12) {
                if !typeSize.isAccessibilitySize {
                    Image(systemName: "book")
                        .font(.title3)
                        .foregroundStyle(Color(hex: 0xF8CC96))
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("Sleep guide").font(CopeFont.bodyStrong)
                    Text("Ideas for tonight and tomorrow")
                        .font(CopeFont.callout)
                        .foregroundStyle(Palette.ink2)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward").accessibilityHidden(true)
            }
            .multilineTextAlignment(.leading)
            .frame(minHeight: 50)
            .padding(.bottom, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("sleep.guide")
    }

    private var collection: SleepSound.Collection { browsing ?? player.sound.collection }

    private func browse(_ next: SleepSound.Collection) {
        guard next != collection else { return }
        browsing = next
        // Browsing a shelf while listening must not interrupt or change the sound.
        guard !player.isPlaying else { return }
        if player.sound.collection == .nature { lastNature = player.sound }
        else { lastIndoor = player.sound }
        player.select(next == .nature ? lastNature : lastIndoor)
    }

    private var library: some View {
        let sounds = collection.sounds
        let columns = typeSize >= .xxLarge ? 1 : 2
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(spacing: 4))
        return VStack(spacing: 10) {
            layout {
                ForEach(SleepSound.Collection.allCases, id: \.self) { group in
                    let selected = group == collection
                    Button { browse(group) } label: {
                        Text(group.rawValue)
                            .font(CopeFont.bodyStrong)
                            .foregroundStyle(selected ? Palette.canvas : Palette.ink)
                            .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget)
                            .background(selected ? Palette.brandInk : Color.clear, in: Capsule())
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier(group == .nature ? "sleep.nature" : "sleep.indoors")
                }
            }
            .padding(3)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 26))
            Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                ForEach(Array(stride(from: 0, to: sounds.count, by: columns)), id: \.self) { start in
                    GridRow {
                        ForEach(sounds[start...].prefix(columns)) { sound in
                            soundButton(sound)
                        }
                    }
                }
            }
        }
        .disabled(player.isFading)
    }

    private func soundButton(_ sound: SleepSound) -> some View {
        let selected = player.sound == sound
        let shape = RoundedRectangle(cornerRadius: CopeRadius.button)
        return Button { player.select(sound) } label: {
            VStack(alignment: .leading, spacing: 9) {
                if !typeSize.isAccessibilitySize {
                    HStack {
                        Image(systemName: sound.symbol)
                            .font(.title3)
                            .foregroundStyle(sound.accent)
                        Spacer(minLength: 2)
                        if selected { checkmark }
                    }
                    .accessibilityHidden(true)
                }
                HStack(spacing: 8) {
                    Text(sound.title)
                        .font(CopeFont.bodyStrong)
                        .multilineTextAlignment(.leading)
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    if typeSize.isAccessibilitySize && selected {
                        checkmark.accessibilityHidden(true)
                    }
                }
            }
            .padding(.horizontal, 15)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget)
            .background(selected ? Palette.surface3 : Palette.surface, in: shape)
            .overlay(shape.strokeBorder(selected ? Palette.brandInk : Palette.line, lineWidth: selected ? 2 : 1))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("sleep.sound." + sound.rawValue)
    }

    private var checkmark: some View {
        Image(systemName: "checkmark.circle.fill")
            .foregroundStyle(Palette.brandInk)
            .imageScale(.small)
    }

    private var timer: some View {
        Menu {
            ForEach(SleepPlayer.timers, id: \.self) { minutes in
                Button {
                    player.setTimer(minutes)
                } label: {
                    if minutes == player.minutes {
                        Label("\(minutes) min", systemImage: "checkmark")
                    } else {
                        Text("\(minutes) min")
                    }
                }
                .accessibilityIdentifier("sleep.timer.\(minutes)")
            }
            Button { player.setTimer(nil) } label: {
                if player.minutes == nil {
                    Label("Until I stop", systemImage: "checkmark")
                } else {
                    Text("Until I stop")
                }
            }
            .accessibilityIdentifier("sleep.timer.continuous")
        } label: {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: 8))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Label("Sleep timer", systemImage: "timer").font(CopeFont.body)
                if !typeSize.isAccessibilitySize { Spacer() }
                HStack(spacing: 8) {
                    Text(player.minutes.map { "\($0) min" } ?? "Until I stop")
                    Image(systemName: "chevron.up.chevron.down").font(.caption)
                }
                .foregroundStyle(Palette.brandInk)
                .font(CopeFont.bodyStrong)
            }
            .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Sleep timer")
        .accessibilityValue(player.minutes.map { "\($0) minutes" } ?? "Until I stop")
        .accessibilityHint("Choosing a duration starts the timer over during playback.")
        .accessibilityIdentifier("sleep.timer")
    }

    private var volume: some View {
        HStack(spacing: 12) {
            Image(systemName: player.volume == 0 ? "speaker.slash" : "speaker.wave.2")
                .accessibilityHidden(true)
            Slider(value: Binding(get: { player.volume }, set: { player.setVolume($0) }), in: 0...1)
                .tint(Palette.brand)
                .frame(minHeight: CopeLayout.minTarget)
                .accessibilityLabel("Sound volume")
                .accessibilityValue(player.volume.formatted(.percent.precision(.fractionLength(0))))
                .accessibilityIdentifier("sleep.volume")
            Text(player.volume.formatted(.percent.precision(.fractionLength(0))))
                .font(CopeFont.callout)
                .monospacedDigit()
                .foregroundStyle(Palette.ink2)
                .accessibilityHidden(true)
        }
        .disabled(player.isFading)
    }

    private var status: some View {
        Group {
            if let reason = player.stopReason {
                Text(reason.message)
            } else if player.volume == 0 {
                Text("Raise the sound volume to play.")
            } else if player.isFading {
                Text("Fading out…")
            } else if let deadline = player.deadline {
                TimelineView(.periodic(from: .now, by: 30)) { _ in
                    let seconds = ContinuousClock.now.duration(to: deadline).components.seconds
                    let minutes = max(1, (seconds + 59) / 60)
                    Text("About \(minutes) min left. You can lock your screen.")
                }
            } else if player.minutes == nil {
                Text("No timer. Use Stop to end the sound.")
            } else {
                Text("Plays offline and fades out when the timer ends.")
            }
        }
        .font(CopeFont.callout)
        .foregroundStyle(Palette.ink2)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityFocused($noticeFocused)
        .accessibilityIdentifier("sleep.status")
    }

    private var playback: some View {
        let action = player.isPlaying ? "Stop" : "Play"
        let fullLabel = action + " " + player.sound.title.lowercased()
        return Button {
            if player.isPlaying { player.stop() } else { player.play() }
        } label: {
            Label(typeSize.isAccessibilitySize ? action : fullLabel,
                  systemImage: player.isPlaying ? "stop.fill" : "play.fill")
        }
        .buttonStyle(.copePrimary)
        .disabled(!player.isPlaying && player.volume == 0)
        .accessibilityLabel(fullLabel)
        .accessibilityIdentifier(player.isPlaying ? "sleep.stop" : "sleep.play")
    }
}

private extension SleepSound {
    var landscape: Landscape {
        switch self {
        case .ocean: .coast
        case .rain: .garden
        case .river: .river
        case .pines: .pines
        case .fan, .hearth, .train, .window:
            indoorArt
        }
    }

    /// These four night prints are part of the offline player, independent of
    /// the rotating day/night collection and of network preferences.
    private var indoorArt: Landscape {
        guard let url = Bundle.main.url(forResource: "room-" + rawValue, withExtension: "jpg") else {
            return .lake
        }
        return Landscape(id: "sleep." + rawValue, title: title, description: title,
                         credit: "COPE · AI-generated illustration", license: "Created for COPE",
                         day: url, night: url)
    }

    var symbol: String {
        switch self {
        case .ocean: "water.waves"
        case .rain: "cloud.rain.fill"
        case .river: "drop.fill"
        case .pines: "tree.fill"
        case .fan: "fan.fill"
        case .hearth: "flame.fill"
        case .train: "tram.fill"
        case .window: "cloud.drizzle.fill"
        }
    }

    var accent: Color {
        switch self {
        case .ocean: Color(hex: 0x9AD5F0)
        case .rain: Color(hex: 0xCCBFE8)
        case .river: Color(hex: 0x91D8C8)
        case .pines: Color(hex: 0xB9D891)
        case .fan: Color(hex: 0xA5DCE8)
        case .hearth: Color(hex: 0xF3B383)
        case .train: Color(hex: 0xCCBFE8)
        case .window: Color(hex: 0x9AD5F0)
        }
    }
}
