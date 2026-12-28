#if DEBUG
import SwiftUI
import Charts
import DesignSystem
#if os(iOS)
import SwiftPieces
#endif

/// Insights tab (build bible §6.7): a calm read of patterns. Demo data for now.
public struct InsightsView: View {
    private let model: InsightsModel

    public init(model: InsightsModel = .sample) {
        self.model = model
    }

    private struct MoodPoint: Identifiable {
        let id = UUID()
        let day: Int
        let value: Double
    }

    private var mood: [MoodPoint] {
        model.mood.enumerated().map { MoodPoint(day: $0.offset, value: $0.element) }
    }

    #if os(iOS)
    /// The model carries one value per day ending today.
    private var moodPoints: [ScrubChart<FloatingPointFormatStyle<Double>>.Point] {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: .now)
        return mood.map { point in
            let date = calendar.date(byAdding: .day, value: point.day - (mood.count - 1), to: today) ?? today
            return .init(date: date, value: point.value)
        }
    }
    #endif

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Insights").font(CopeFont.display).foregroundStyle(CopeColor.ink)
                    Text("Patterns from your check-ins — yours alone to share.")
                        .font(CopeFont.body).foregroundStyle(CopeColor.ink2)
                }
                .padding(.top, 4)
                .padding(.bottom, 6)

                moodCard
                correlationCard
                statsRow
                aiCard
            }
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.bottom, 40)
        }
        .background(Color.clear)
    }

    private var moodCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text("Mood").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
                Spacer()
                Text("Last 14 days").font(CopeFont.caption).foregroundStyle(CopeColor.ink3)
            }
            #if os(iOS)
            ScrubChart(series: [.init(label: "Mood", points: moodPoints)],
                       format: .number.precision(.fractionLength(1)), style: .cope)
                .frame(height: 210)
            #else
            Chart(mood) { point in
                AreaMark(x: .value("Day", point.day), y: .value("Mood", point.value))
                    .interpolationMethod(.catmullRom)
                    .foregroundStyle(LinearGradient(
                        colors: [CopeColor.brand.opacity(0.28), CopeColor.brand.opacity(0)],
                        startPoint: .top, endPoint: .bottom))
                LineMark(x: .value("Day", point.day), y: .value("Mood", point.value))
                    .interpolationMethod(.catmullRom)
                    .foregroundStyle(CopeColor.brand)
                    .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                if point.day == mood.last?.day {
                    PointMark(x: .value("Day", point.day), y: .value("Mood", point.value))
                        .foregroundStyle(CopeColor.brand)
                        .symbolSize(80)
                }
            }
            .chartXAxis(.hidden)
            .chartYAxis(.hidden)
            .chartYScale(domain: 0...10)
            .frame(height: 96)
            HStack {
                Text(model.moodStartLabel); Spacer(); Text(model.moodEndLabel)
            }
            .font(CopeFont.figtree(11)).foregroundStyle(CopeColor.ink3)
            #endif
        }
        .copeCard(padding: 18, radius: CopeRadius.cardLarge)
    }

    private var correlationCard: some View {
        FeatureCard(tint: .brand) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: "chart.line.uptrend.xyaxis")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(CopeColor.onBrand)
                        .frame(width: 30, height: 30)
                        .background(CopeColor.brand)
                        .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    Text("A pattern worth noticing").copeSectionLabel(CopeColor.brandInk)
                }
                (Text(model.correlationLead)
                 + Text(model.correlationHighlight).foregroundColor(CopeColor.brand)
                 + Text(model.correlationTail))
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var statsRow: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Sleep, avg").font(CopeFont.figtree(12.5, .medium)).foregroundStyle(CopeColor.ink2)
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(model.sleepAvg).font(CopeFont.numberMedium).foregroundStyle(CopeColor.ink)
                    Text("h").font(CopeFont.figtree(14)).foregroundStyle(CopeColor.ink3)
                }
                HStack(alignment: .bottom, spacing: 3) {
                    ForEach(Array(model.sleepBars.enumerated()), id: \.offset) { _, h in
                        Capsule().fill(CopeColor.brand.opacity(0.55)).frame(height: 24 * h)
                    }
                }
                .frame(height: 24)
            }
            .copeCard(padding: 16, radius: CopeRadius.card)

            VStack(alignment: .leading, spacing: 8) {
                Text("Mood check-in").font(CopeFont.figtree(12.5, .medium)).foregroundStyle(CopeColor.ink2)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(model.phq9Score).font(CopeFont.numberMedium).foregroundStyle(CopeColor.ink)
                    Text(model.phq9Delta).font(CopeFont.figtree(12, .semibold)).foregroundStyle(CopeColor.brand)
                }
                Text(model.phq9Note)
                    .font(CopeFont.figtree(11.5)).foregroundStyle(CopeColor.ink3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .copeCard(padding: 16, radius: CopeRadius.card)
        }
    }

    private var aiCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "sparkles")
                    .font(.system(size: 15))
                    .foregroundStyle(CopeColor.clay)
                    .frame(width: 30, height: 30)
                    .background(CopeColor.claySoft)
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                Text("Weekly reflection").font(CopeFont.bodyStrong).foregroundStyle(CopeColor.ink)
            }
            #if os(iOS)
            ExpandableText(model.aiReflection, lineLimit: 3, style: .cope)
                .font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
            #else
            Text(model.aiReflection)
                .font(CopeFont.callout).foregroundStyle(CopeColor.ink2)
                .fixedSize(horizontal: false, vertical: true)
            #endif
            Label("Generated privately, with your consent · not a diagnosis", systemImage: "lock.fill")
                .font(CopeFont.figtree(11)).foregroundStyle(CopeColor.ink3)
        }
        .copeCard(padding: 18, radius: CopeRadius.cardLarge)
    }
}

#Preview {
    InsightsView()
}
#endif
