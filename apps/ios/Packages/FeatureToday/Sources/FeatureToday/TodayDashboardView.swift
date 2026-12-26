import SwiftUI
import DesignSystem
#if os(iOS)
import SwiftPieces
#endif

public struct TodayDashboardView: View {
    let model: TodayModel
    let begin: () -> Void
    @State private var showSafety = false

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                heroCard
                streakCard
                FeatureCard(tint: .teal) {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("TestFlight · Fictional answers only").font(CopeFont.bodyStrong)
                        Text("Nobody monitors these check-ins. For immediate support, open the resources below.")
                        Button("View crisis support") { showSafety = true }
                            .buttonStyle(.copeSecondary)
                    }.foregroundStyle(CopeColor.ink)
                }
            }
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.bottom, 40)
        }
        .copeFullCover(isPresented: $showSafety) { SafetyPlanView() }
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 5) {
                Text(model.greeting).copeSectionLabel(CopeColor.tealInk)
                Text("Hi, \(model.name)")
                    .font(CopeFont.display)
                    .foregroundStyle(CopeColor.ink)
            }
            Spacer()
            Text(model.avatarInitial)
                .font(CopeFont.fraunces(17))
                .foregroundStyle(CopeColor.clay)
                .frame(width: 44, height: 44)
                .background(CopeColor.claySoft)
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(CopeColor.line, lineWidth: 1))
        }
        .padding(.vertical, 10)
    }

    // MARK: Hero check-in card

    private var heroCard: some View {
        Button {
            begin()
        } label: {
            VStack(alignment: .leading, spacing: 0) {
                Text(model.heroLabel).copeSectionLabel(.white)
                Text(model.heroQuestion)
                    .font(CopeFont.fraunces(22))
                    .foregroundStyle(.white)
                    .padding(.top, 7)
                    .fixedSize(horizontal: false, vertical: true)
                Text(model.heroSubtitle)
                    .font(CopeFont.callout)
                    .foregroundStyle(.white)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 4)
                HStack(spacing: 8) {
                    Text("Begin")
                    Image(systemName: "arrow.right")
                }
                .font(CopeFont.figtree(13.5, .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
                .background(.white.opacity(0.18))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(.top, 16)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(22)
            .background(heroBackground)
            .clipShape(RoundedRectangle(cornerRadius: CopeRadius.hero, style: .continuous))
            .shadow(color: CopeColor.teal.opacity(0.4), radius: 18, x: 0, y: 14)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("today.begin")
    }

    private var heroBackground: some View {
        CopeGradient.primary
            .overlay(alignment: .topTrailing) {
                Circle().fill(.white.opacity(0.10)).frame(width: 150, height: 150).offset(x: 30, y: -30)
            }
            .overlay(alignment: .bottomTrailing) {
                Circle().fill(.white.opacity(0.07)).frame(width: 110, height: 110).offset(x: -30, y: 50)
            }
    }

    // MARK: Stats

    private var streakCard: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Gentle streak")
                .font(CopeFont.figtree(12, .medium))
                .foregroundStyle(CopeColor.ink2)
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                #if os(iOS)
                Odometer(value: Double(model.streakDays), showsDelta: false, style: .cope)
                    .font(CopeFont.numberMedium)
                #else
                Text("\(model.streakDays)")
                    .font(CopeFont.numberMedium)
                    .foregroundStyle(CopeColor.ink)
                #endif
                Text(model.streakDetail)
                    .font(CopeFont.figtree(12))
                    .foregroundStyle(CopeColor.ink3)
            }
        }
        .copeCard(padding: 14)
    }
}
