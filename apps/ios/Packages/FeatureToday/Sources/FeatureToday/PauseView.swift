import SwiftUI
import DesignSystem

/// Prompts, not questions. There is deliberately no answer, score or saved progress.
enum PauseSense: Int, CaseIterable {
    case touch, look, listen

    var previous: Self? { Self(rawValue: rawValue - 1) }
    var next: Self? { Self(rawValue: rawValue + 1) }

    var label: String {
        switch self {
        case .touch: "Touch"
        case .look: "Look"
        case .listen: "Listen"
        }
    }

    var icon: String {
        switch self {
        case .touch: "hand.raised"
        case .look: "eye"
        case .listen: "ear"
        }
    }

    var prompt: String {
        switch self {
        case .touch: "Notice one texture."
        case .look: "Find one color."
        case .listen: "Listen for one sound."
        }
    }

    var example: String {
        switch self {
        case .touch: "Try the smooth edge of your phone or the fabric of your sleeve."
        case .look: "Pick a color nearby. Notice where it gets lighter or darker."
        case .listen: "Maybe a fan humming or a bird outside. Quiet is fine, too."
        }
    }
}

/// Works before sign-in, without requesting permission or starting a session.
public struct PauseView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AccessibilityFocusState private var focusedPrompt: PauseSense?
    @State private var sense: PauseSense = .touch
    @State private var showingSupport = false

    public init() {}

    public var body: some View {
        VStack(spacing: 0) {
            header
            GeometryReader { bounds in
                let height = bounds.size.height
                let compact = height < 540 || bounds.size.width < 365
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(spacing: 0) {
                            Spacer(minLength: 10)
                            if !typeSize.isAccessibilitySize && height > 420 {
                                PausePond(position: CGFloat(sense.rawValue))
                                    .animation(reduceMotion ? nil : .easeInOut(duration: 0.9), value: sense)
                                    .frame(height: min(280, height * 0.38, max(80, height - 380)))
                                    .accessibilityHidden(true)
                                    .padding(.bottom, compact ? 14 : 26)
                            }
                            prompt.id("prompt")
                            Spacer(minLength: compact ? 16 : 28)
                            sensePicker
                            Text("Choose any sense. Stop anytime.")
                                .font(CopeFont.callout)
                                .foregroundStyle(CopeColor.ink2)
                                .padding(.top, 12)
                            Spacer(minLength: 24)
                            navigation
                                .padding(.bottom, 16)
                        }
                        .padding(.horizontal, CopeSpacing.screenH)
                        .frame(maxWidth: 500, minHeight: height)
                        .frame(maxWidth: .infinity)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .onChange(of: sense) { _, newSense in
                        scroll.scrollTo("prompt", anchor: .top)
                        focusedPrompt = newSense
                    }
                }
            }
        }
        .foregroundStyle(CopeColor.ink)
        .multilineTextAlignment(.center)
        .background(CopeColor.canvas.ignoresSafeArea())
        .copeFullCover(isPresented: $showingSupport) { SafetyPlanView() }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .semibold))
                    .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                    .background(CopeColor.surface, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close pause")
            .accessibilityIdentifier("pause.close")
            Spacer(minLength: 0)
            CrisisButton { showingSupport = true }
                .accessibilityIdentifier("pause.support")
        }
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.vertical, 10)
    }

    private var prompt: some View {
        VStack(spacing: 10) {
            Text("Take a pause").copeSectionLabel(CopeColor.brandInk)
            Text(sense.prompt).font(CopeFont.fraunces(30, .semibold, relativeTo: .title))
            Text(sense.example)
                .font(CopeFont.body)
                .foregroundStyle(CopeColor.ink2)
                .lineSpacing(3)
                .frame(maxWidth: 315)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityFocused($focusedPrompt, equals: sense)
        .accessibilityIdentifier("pause.prompt")
    }

    private var sensePicker: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 6))
            : AnyLayout(HStackLayout(spacing: 6))
        return layout {
            ForEach(PauseSense.allCases, id: \.self) { option in
                let selected = option == sense
                Button { sense = option } label: {
                    VStack(spacing: 7) {
                        Image(systemName: option.icon).font(.title3).accessibilityHidden(true)
                        Text(option.label).font(CopeFont.bodyStrong)
                    }
                    .foregroundStyle(selected ? CopeColor.brandInk : CopeColor.ink2)
                    .frame(maxWidth: .infinity, minHeight: CopeLayout.minTarget)
                    .padding(.vertical, 10)
                    .background(selected ? CopeColor.brandSoft : Color.clear,
                                in: RoundedRectangle(cornerRadius: CopeRadius.button))
                    .overlay {
                        if selected {
                            RoundedRectangle(cornerRadius: CopeRadius.button)
                                .strokeBorder(CopeColor.brandDeep, lineWidth: 1.5)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityValue("\(option.rawValue + 1) of \(PauseSense.allCases.count)")
                .accessibilityIdentifier("pause." + option.label.lowercased())
            }
        }
    }

    private var navigation: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))
        return layout {
            if let previous = sense.previous {
                Button("Back") { sense = previous }
                    .buttonStyle(.copeSecondary)
                    .accessibilityIdentifier("pause.back")
            }
            if let next = sense.next {
                Button { sense = next } label: {
                    HStack {
                        Text("Next")
                        Image(systemName: "arrow.forward").accessibilityHidden(true)
                    }
                }
                .buttonStyle(.copePrimary)
                .accessibilityHint("Move to \(next.label.lowercased())")
                .accessibilityIdentifier("pause.next")
            } else {
                Button("Done") { dismiss() }
                    .buttonStyle(.copePrimary)
                    .accessibilityIdentifier("pause.finish")
            }
        }
    }
}

/// Still until the person changes the prompt. Only the leaf and its ripples move.
private struct PausePond: View, Animatable {
    @Environment(\.colorScheme) private var colorScheme
    nonisolated var position: CGFloat
    nonisolated var animatableData: CGFloat {
        get { position }
        set { position = newValue }
    }

    var body: some View {
        Canvas { context, size in
            let scale = min(size.width, size.height) / 240
            context.translateBy(x: size.width / 2, y: size.height / 2)
            context.scaleBy(x: scale, y: scale)
            context.translateBy(x: -120, y: -120)
            context.clip(to: Path(ellipseIn: CGRect(x: 0, y: 0, width: 240, height: 240)))
            drawHorizon(in: &context)
            drawLeaf(in: &context)
        }
    }

    private func drawHorizon(in context: inout GraphicsContext) {
        let dark = colorScheme == .dark
        let sky = dark ? [0x0C1C38, 0x355381, 0xE6A178] : [0xABD5FA, 0xF7E8C4, 0xFFC291]
        let water = dark ? [0x5D87B7, 0x214577, 0x0C1E3A] : [0xC8E2FA, 0x71A9DF, 0x234E8A]
        let glow = Color(hex: dark ? 0xFFDFB0 : 0xFFFCDF)
        let pine = Color(hex: dark ? 0x09172A : 0x173E69)

        func wash(_ colors: [Int], from: CGFloat, to: CGFloat) -> GraphicsContext.Shading {
            .linearGradient(Gradient(colors: colors.map { Color(hex: UInt32($0)) }),
                            startPoint: CGPoint(x: 120, y: from), endPoint: CGPoint(x: 120, y: to))
        }
        context.fill(Path(CGRect(x: 0, y: 0, width: 240, height: 128)), with: wash(sky, from: 0, to: 112))
        for radius: CGFloat in [42, 32, 23] {
            let disk = CGRect(x: 145 - radius, y: 75 - radius, width: radius * 2, height: radius * 2)
            context.fill(Path(ellipseIn: disk), with: .color(glow.opacity(radius == 23 ? 1 : 0.16)))
        }

        for (x, y, span): (CGFloat, CGFloat, CGFloat) in [(65, 49, 9), (78, 57, 6), (87, 42, 5)] {
            var bird = Path()
            bird.move(to: CGPoint(x: x - span, y: y - 2))
            bird.addQuadCurve(to: CGPoint(x: x, y: y + 2), control: CGPoint(x: x - 4, y: y - 3))
            bird.addQuadCurve(to: CGPoint(x: x + span, y: y - 3), control: CGPoint(x: x + 2, y: y - 2))
            context.stroke(bird, with: .color(dark ? glow : pine), lineWidth: 1.2)
        }

        // Each overlapping bank reaches the waterline, leaving space for the sun.
        func ridge(_ points: [(CGFloat, CGFloat)]) -> Path {
            var path = Path()
            path.addLines(points.map { CGPoint(x: $0.0, y: $0.1) })
            path.addLine(to: CGPoint(x: 240, y: 128))
            path.addLine(to: CGPoint(x: 0, y: 128))
            path.closeSubpath()
            return path
        }
        let peaks = ridge([(0, 86), (62, 69), (78, 78), (93, 75), (139, 101),
                           (172, 88), (181, 91), (215, 67), (240, 77)])
        context.fill(peaks, with: .color(Color(hex: dark ? 0x536470 : 0xD9A986)))
        let hills = ridge([(0, 69), (54, 91), (93, 88), (118, 99), (149, 107),
                            (176, 102), (197, 86), (217, 82), (240, 62)])
        context.fill(hills, with: .color(Color(hex: dark ? 0x345476 : 0x87A6CC)))
        let forest = ridge([(0, 82), (62, 99), (101, 114), (147, 118), (174, 109),
                            (210, 105), (240, 80)])
        context.fill(forest, with: .color(Color(hex: dark ? 0x172F53 : 0x416D97)))
        context.fill(Path(CGRect(x: 0, y: 126, width: 240, height: 114)), with: wash(water, from: 126, to: 240))

        for (x, y, width): (CGFloat, CGFloat, CGFloat) in [
            (145, 127, 44), (148, 130, 29), (137, 134, 22), (152, 138, 18),
            (141, 143, 25), (149, 150, 16), (135, 155, 10), (150, 160, 8)
        ] {
            context.fill(Path(ellipseIn: CGRect(x: x - width / 2, y: y, width: width, height: 2.5)),
                         with: .color(glow.opacity(0.82)))
        }

        var shore = Path()
        shore.addLines([.init(x: 0, y: 94), .init(x: 90, y: 132), .init(x: 0, y: 142)])
        shore.addLines([.init(x: 240, y: 90), .init(x: 240, y: 135), .init(x: 172, y: 131)])
        let trees: [(CGFloat, CGFloat, CGFloat)] = [
            (9, 115, 56), (23, 121, 36), (32, 117, 62), (42, 121, 31), (52, 125, 42),
            (59, 129, 22), (66, 131, 29), (75, 131, 14), (81, 132, 9), (182, 131, 11),
            (189, 130, 23), (198, 128, 18), (207, 123, 34), (217, 119, 23), (226, 117, 58),
            (234, 114, 29)
        ]
        for (x, y, height) in trees {
            for tier: CGFloat in [0, 1, 2] {
                let width = height * (0.09 + tier * 0.05)
                let top = y - height + tier * height * 0.25
                let base = top + height * 0.5
                shore.addLines([.init(x: x, y: top), .init(x: x + width, y: base), .init(x: x - width, y: base)])
            }
        }
        let reflection = CGAffineTransform(translationX: 0, y: 191).scaledBy(x: 1, y: -0.4)
        context.fill(shore.applying(reflection), with: .color(pine.opacity(0.22)))
        context.fill(shore, with: .color(pine))
    }

    private func drawLeaf(in context: inout GraphicsContext) {
        context.translateBy(x: 88 + position * 29, y: 174 + position * 7)
        for radius: CGFloat in [27, 42, 63] {
            let ring = CGRect(x: -radius, y: -radius * 0.24, width: 2 * radius, height: radius * 0.48)
            context.stroke(Path(ellipseIn: ring), with: .color(.white.opacity(0.75 - radius * 0.008)),
                           lineWidth: 1.3)
        }
        context.fill(Path(ellipseIn: CGRect(x: -17, y: -1, width: 37, height: 5)),
                     with: .color(Color(hex: 0x13345D, alpha: 0.5)))
        var leaf = Path()
        leaf.move(to: CGPoint(x: -14, y: 0))
        leaf.addQuadCurve(to: CGPoint(x: 22, y: -11), control: CGPoint(x: -2, y: -18))
        leaf.addQuadCurve(to: CGPoint(x: -14, y: 0), control: CGPoint(x: 7, y: 9))
        context.fill(leaf, with: .color(Color(hex: 0xFFBA66)))
        var vein = Path()
        vein.move(to: CGPoint(x: -22, y: 2))
        vein.addQuadCurve(to: CGPoint(x: 17, y: -9), control: CGPoint(x: 2, y: -3))
        context.stroke(vein, with: .color(Color(hex: 0xA65332)), lineWidth: 1.2)
    }
}

#Preview { PauseView() }
