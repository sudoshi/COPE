import SwiftUI
import DesignSystem

public extension EnvironmentValues {
    @Entry var revealCareDetails: (@MainActor () -> Void)? = nil
}

/// Public support also works without an authenticated session.
public struct CareView: View {
    private let messages: (() -> AnyView)?
    @Environment(\.personalSafetyPlan) private var personalPlan
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showPlan = false

    public init(messages: (() -> AnyView)? = nil) { self.messages = messages }

    public var body: some View {
        ScrollViewReader { proxy in
            page
                .environment(\.revealCareDetails, {
                    // Reveal the expanded text and its collapse control together,
                    // even with large type or a short viewport above the tab bar.
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) {
                        proxy.scrollTo("care.details", anchor: .top)
                    }
                })
        }
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                // When embedded in an assessment or account recovery, the parent
                // already provides the heading and screen margins.
                if messages != nil {
                    CareProfileHeading(section: "Care", title: "Reach out")
                }
                CrisisResources()
                if personalPlan != nil {
                    Button { showPlan = true } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "shield.lefthalf.filled")
                                .font(.title3)
                                .accessibilityHidden(true)
                            Text("My safety plan")
                                .font(CopeFont.bodyStrong)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.forward")
                                .font(.footnote.bold())
                                .accessibilityHidden(true)
                        }
                        .foregroundStyle(CopeColor.brandInk)
                        .padding(.vertical, 12)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 56)
                        .background(CopeColor.brandSoft, in: RoundedRectangle(cornerRadius: CopeRadius.button))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("care.plan")
                }
                if let messages {
                    Divider().padding(.vertical, 4)
                    messages()
                        .font(CopeFont.body)
                        .privacySensitive()
                        .id("care.details")
                }
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, messages == nil ? 0 : CopeSpacing.screenH)
            .padding(.top, messages == nil ? 0 : 16)
            .padding(.bottom, 32)
        }
        .scrollBounceBehavior(.basedOnSize)
        .copeFullCover(isPresented: $showPlan) { SafetyPlanView(startWithPlan: true) }
    }
}

/// A shared, compact masthead leaves room for the first action at large text sizes.
struct CareProfileHeading: View {
    let section: String
    let title: String
    var initial: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(section).copeSectionLabel(CopeColor.brandInk)
                Text(verbatim: title)
                    .font(CopeFont.display)
                    .foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 0)
            if !typeSize.isAccessibilitySize {
                if let initial {
                    Text(verbatim: initial)
                        .font(CopeFont.fraunces(24, relativeTo: .title2))
                        .foregroundStyle(CopeColor.ink)
                        .frame(minWidth: 54, minHeight: 54)
                        .background(CopeColor.claySoft, in: Circle())
                        .accessibilityHidden(true)
                } else {
                    horizon
                }
            }
        }
    }

    private var horizon: some View {
        Canvas { context, size in
            let width = size.width
            let y = size.height * 0.60
            let sun = CGRect(x: width * 0.44, y: 3, width: 34, height: 34)
            context.fill(Path(ellipseIn: sun), with: .color(CopeColor.clay))
            for index in 0...2 {
                let height = y + 8 * CGFloat(index)
                let inset = 2 + 9 * CGFloat(index)
                var wave = Path()
                wave.move(to: CGPoint(x: inset, y: height))
                wave.addCurve(to: CGPoint(x: width - inset, y: height - 4),
                              control1: CGPoint(x: width * 0.42, y: height - 14),
                              control2: CGPoint(x: width * 0.62, y: height + 10))
                if index == 0 {
                    var shore = wave
                    shore.addLine(to: CGPoint(x: width, y: size.height))
                    shore.addLine(to: CGPoint(x: 0, y: size.height))
                    shore.closeSubpath()
                    context.fill(shore, with: .color(CopeColor.canvas))
                }
                context.stroke(wave, with: .color(CopeColor.brandInk.opacity(1 - Double(index) * 0.25)),
                               style: StrokeStyle(lineWidth: 2, lineCap: .round))
            }
        }
        .frame(width: 82, height: 54)
        .accessibilityHidden(true)
    }
}
