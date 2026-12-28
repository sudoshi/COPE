import SwiftUI
import DesignSystem
import FeatureToday

/// All suggestions work offline. No choices or symptoms are stored.
struct SleepGuide: View {
    private typealias Palette = DesignSystem.CopeColor
    private enum Timeframe { case tonight, tomorrow }

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var timeframe = Timeframe.tonight
    @State private var showSupport = false
    private let onOpenSupport: () -> Void

    init(onOpenSupport: @escaping () -> Void = {}) {
        self.onOpenSupport = onOpenSupport
    }

    var body: some View {
        VStack(spacing: 0) {
            controls
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Sleep guide")
                        .font(CopeFont.display)
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("sleep.guide.title")
                    timeChoice
                    if timeframe == .tonight { tonight } else { tomorrow }
                    help
                    sources
                }
                .frame(maxWidth: 560, alignment: .leading)
                .padding(.horizontal, CopeSpacing.screenH)
                .padding(.vertical, 12)
                .padding(.bottom, 18)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Palette.canvas.ignoresSafeArea())
        .font(CopeFont.body)
        .foregroundStyle(Palette.ink)
        .fullScreenCover(isPresented: $showSupport) { SafetyPlanView() }
    }

    private var controls: some View {
        HStack(spacing: 12) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                    .background(Palette.surface, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close sleep guide")
            .accessibilityIdentifier("sleep.guide.close")
            Spacer(minLength: 0)
            CrisisButton {
                onOpenSupport()
                showSupport = true
            }
            .accessibilityIdentifier("sleep.guide.support")
        }
        .frame(maxWidth: 560)
        .padding(.horizontal, CopeSpacing.screenH)
        .padding(.vertical, 10)
    }

    private var timeChoice: some View {
        let layout = typeSize >= .xLarge
            ? AnyLayout(VStackLayout(spacing: 8))
            : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            choice(.tonight, title: "Tonight", icon: "moon.stars", id: "tonight")
            choice(.tomorrow, title: "Tomorrow", icon: "sunrise", id: "tomorrow")
        }
    }

    private func choice(_ option: Timeframe, title: String, icon: String, id: String) -> some View {
        let selected = timeframe == option
        let shape = RoundedRectangle(cornerRadius: CopeRadius.button)
        return Button { timeframe = option } label: {
            HStack(spacing: 8) {
                if !typeSize.isAccessibilitySize {
                    Image(systemName: icon).accessibilityHidden(true)
                }
                Text(title).fixedSize(horizontal: false, vertical: true)
            }
            .font(selected ? CopeFont.bodyStrong : CopeFont.body)
            .foregroundStyle(selected ? Palette.brandInk : Palette.ink2)
            .padding(.horizontal, 8)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(selected ? Palette.brandSoft : Palette.surface, in: shape)
            .overlay(shape.strokeBorder(selected ? Palette.brandInk : Palette.line, lineWidth: selected ? 2 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("sleep.guide." + id)
    }

    @ViewBuilder private var tonight: some View {
        idea("Let yourself rest", "Try turning the clock away and setting your phone face down. You don’t have to force sleep.")
        VStack(spacing: 4) {
            suggestion("Worries keeping you up?", id: "worries",
                       "Try writing one worry on paper with a small step you can take tomorrow.")
            Divider()
            suggestion("Still wide awake?", id: "awake",
                       "If it’s safe to get up, try reading in a quiet, dim spot. Return to bed when you feel sleepy.")
        }
    }

    @ViewBuilder private var tomorrow: some View {
        idea("A familiar rhythm", "Aim for a similar wake-up time each day. Leave room for enough sleep.")
        VStack(spacing: 4) {
            suggestion("Low on energy?", id: "energy",
                       "Start small. You could spend a little time outside or take a short walk if you feel up to it.")
            Divider()
            suggestion("Planning for bedtime?", id: "bedtime",
                       "If you drink caffeine, try having it earlier. A cool, quiet room and dim lights can help you wind down.")
        }
    }

    private func idea(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(CopeFont.title).accessibilityAddTraits(.isHeader)
            Text(detail).foregroundStyle(Palette.ink2).lineSpacing(2)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 4)
    }

    private func suggestion(_ title: String, id: String, _ detail: String) -> some View {
        DisclosureGroup {
            Text(detail)
                .foregroundStyle(Palette.ink2)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.bottom, 10)
                .accessibilityIdentifier("sleep.guide." + id + ".tip")
        } label: {
            Text(title)
        }
        .disclosureGroupStyle(ReadingRow(id: id))
    }

    private var help: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("When to reach out")
                .font(CopeFont.sectionTitle)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("sleep.guide.help")
            Text("Tired but can’t sleep? If it affects your day, talk with a clinician about sleep and any anxiety or depression.")
            Text("If you need much less sleep and feel unusually energetic, seek urgent medical advice, especially if you have bipolar disorder.")
            Text("No one monitors this beta. If you’re in immediate danger, call local emergency services.")
                .font(CopeFont.callout)
                .foregroundStyle(Palette.ink2)
        }
        .lineSpacing(2)
        .fixedSize(horizontal: false, vertical: true)
        .padding(16)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: CopeRadius.card))
    }

    private var sources: some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 8) {
                Text("For ongoing insomnia, ask a clinician about cognitive behavioral therapy for insomnia (CBT-I).")
                Text("These links open outside COPE and need an internet connection.")
                    .font(CopeFont.callout)
                    .foregroundStyle(Palette.ink2)
                source("NHS · Sleep and worries", "https://www.nhs.uk/every-mind-matters/mental-wellbeing-tips/how-to-fall-asleep-faster-and-sleep-better/")
                source("NIH · Healthy sleep habits", "https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits")
                source("NIH · When to ask about insomnia", "https://www.nhlbi.nih.gov/health/insomnia/diagnosis")
                source("NIH · Insomnia care and CBT-I", "https://www.nhlbi.nih.gov/health/insomnia/treatment")
                source("NIMH · Depression and sleep", "https://www.nimh.nih.gov/health/publications/depression")
                source("NIMH · Bipolar disorder", "https://www.nimh.nih.gov/health/publications/bipolar-disorder")
                source("NICE · Bipolar care and urgent referrals", "https://www.nice.org.uk/guidance/cg185/chapter/recommendations")
            }
            .padding(.top, 8)
        } label: {
            Text("Sources and insomnia care")
        }
        .disclosureGroupStyle(ReadingRow(id: "sources"))
    }

    @ViewBuilder private func source(_ title: String, _ address: String) -> some View {
        if let url = URL(string: address) {
            Link(destination: url) {
                HStack(spacing: 12) {
                    Text(title)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.forward").accessibilityHidden(true)
                }
                .frame(minHeight: CopeLayout.minTarget)
                .foregroundStyle(Palette.brandInk)
                .contentShape(Rectangle())
            }
        }
    }

    /// The entire line is tappable, including the space before the chevron.
    private struct ReadingRow: DisclosureGroupStyle {
        let id: String

        func makeBody(configuration: Configuration) -> some View {
            VStack(alignment: .leading, spacing: 4) {
                Button { configuration.isExpanded.toggle() } label: {
                    HStack(spacing: 12) {
                        configuration.label
                            .font(CopeFont.bodyStrong)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                        Image(systemName: configuration.isExpanded ? "chevron.up" : "chevron.down")
                            .font(.footnote.bold())
                            .accessibilityHidden(true)
                    }
                    .foregroundStyle(Palette.brandInk)
                    .frame(minHeight: CopeLayout.minTarget)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(configuration.isExpanded ? "Expanded" : "Collapsed")
                .accessibilityIdentifier("sleep.guide." + id)
                if configuration.isExpanded { configuration.content }
            }
        }
    }
}
