import Charts
import DesignSystem
import SwiftUI

extension PatientInsights {
    enum Measure: String, CaseIterable, Identifiable {
        case mood, sleep, anxiety, wired
        var id: String { rawValue }

        var title: String {
            switch self {
            case .mood: "Mood"
            case .sleep: "Sleep"
            case .anxiety: "Anxiety"
            case .wired: "Wired energy"
            }
        }

        var color: Color {
            switch self {
            case .mood: DesignSystem.CopeColor.brandInk
            case .sleep: DesignSystem.CopeColor.sleepMark
            case .anxiety: DesignSystem.CopeColor.anxietyMark
            case .wired: DesignSystem.CopeColor.ink
            }
        }

        func value(_ point: Point) -> Double? {
            switch self {
            case .mood: point.mood.map(Double.init)
            case .sleep: point.hours
            case .anxiety: point.anxiety.map(Double.init)
            case .wired: point.wired.map(Double.init)
            }
        }

        func reading(_ point: Point?) -> String {
            guard let point, let value = value(point) else { return "—" }
            if self != .sleep { return "\(Int(value)) / 10" }
            // Minutes matter here. Rounding small values to hours could turn a
            // brief sleep into a displayed zero.
            let minutes = Int((value * 60).rounded())
            if minutes == 0 { return "0 h" }
            if minutes < 60 { return "\(minutes) min" }
            if minutes % 60 == 0 { return "\(minutes / 60) h" }
            return "\(minutes / 60) h \(minutes % 60) min"
        }
    }

    struct InspectedDay {
        let date: Date
        let point: Point?
        let earlier: Date?
        let later: Date?

        var caption: String {
            guard let point else { return "No check-in on this day." }
            return point.hasAnyMeasurement ? "Tap a day or use the arrows to visit other check-ins." :
                "You checked in without ratings on this day."
        }
    }
}

extension PatientInsights.Series {
    var measures: [PatientInsights.Measure] {
        guard consistent else { return [] }
        return PatientInsights.Measure.allCases.filter { measure in
            points.contains { measure.value($0) != nil }
        }
    }

    /// Points have already been sorted and pinned to civil noon in GMT.
    /// Tap an empty date to see an empty date. The arrow buttons are separate
    /// shortcuts through actual entries, including those without ratings.
    func inspect(_ selected: Date?) -> PatientInsights.InspectedDay? {
        guard consistent, let latest = points.last else { return nil }
        let date: Date
        if let selected, selected >= interval.lowerBound, selected < interval.upperBound {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            date = calendar.startOfDay(for: selected).addingTimeInterval(43_200)
        } else {
            date = latest.id
        }
        return .init(
            date: date, point: points.first { $0.id == date },
            earlier: points.last { $0.id < date }?.id,
            later: points.first { $0.id > date }?.id
        )
    }
}

/// Each reading gets its own labelled row. Even with identical scores or a
/// night longer than ten hours, no other measurement can obscure the mark.
struct InsightDayChart: View {
    private typealias Palette = DesignSystem.CopeColor
    let series: PatientInsights.Series
    @State private var selected: Date?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let day = series.inspect(selected) {
            CopeCard(padding: 18, radius: CopeRadius.cardLarge) {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Your last \(series.periodDays) days")
                        .copeSectionLabel(Palette.brandInk)
                        .accessibilityAddTraits(.isHeader)
                    daySelector(day)
                    ForEach(series.measures) { measure in
                        row(measure, day: day)
                    }
                    // This axis and all the rows above it share one date range.
                    HStack {
                        Text("\(series.periodDays - 1) days ago")
                        Spacer(minLength: 8)
                        Text("Today")
                    }
                    .font(CopeFont.caption)
                    .foregroundStyle(Palette.ink2)
                    .accessibilityHidden(true)
                    Text(series.points.contains { $0.hours == 0 }
                         ? "Gaps and dashes mean no reading. A square marks zero hours of sleep."
                         : "Gaps and dashes mean no reading.")
                        .font(CopeFont.caption)
                        .foregroundStyle(Palette.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("insights.chart")
            }
        }
    }

    private func daySelector(_ day: PatientInsights.InspectedDay) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 8) {
                arrow(day.earlier, forward: false)
                Text(PatientInsights.civilDayLabel(day.date))
                    .font(CopeFont.sectionTitle)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("insights.day")
                arrow(day.later, forward: true)
            }
            Text(day.caption)
                .font(CopeFont.caption)
                .foregroundStyle(Palette.ink2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("insights.day.detail")
        }
    }

    private func arrow(_ date: Date?, forward: Bool) -> some View {
        Button { if let date { selected = date } } label: {
            Image(systemName: forward ? "chevron.forward" : "chevron.backward")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(date == nil ? Palette.ink3 : Palette.brandInk)
                .frame(width: CopeLayout.minTarget, height: CopeLayout.minTarget)
                .background(date == nil ? Palette.surface2 : Palette.brandSoft, in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(date == nil)
        .accessibilityLabel(forward ? "Next check-in" : "Previous check-in")
        .accessibilityValue(date.map { PatientInsights.civilDayLabel($0) } ?? "None in these dates")
        .accessibilityIdentifier(forward ? "insights.later" : "insights.earlier")
    }

    private func row(_ measure: PatientInsights.Measure, day: PatientInsights.InspectedDay) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        let reading = measure.reading(day.point)
        let largest = measure == .sleep ? max(10, ceil(series.points.compactMap(\.hours).max() ?? 0)) : 10
        return VStack(alignment: .leading, spacing: 5) {
            layout {
                Text(measure.title).font(CopeFont.bodyStrong)
                if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                Text(reading).font(CopeFont.bodyStrong).monospacedDigit()
                    .foregroundStyle(measure.color)
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(measure.title)
            .accessibilityValue(reading == "—" ? "No reading" : reading)
            .accessibilityIdentifier("insights.reading." + measure.id)

            Chart {
                RuleMark(x: .value("Selected day", day.date))
                    .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [3, 3]))
                    .foregroundStyle(Palette.ink2)
                    .accessibilityHidden(true)
                ForEach(series.points) { point in
                    if let value = measure.value(point) {
                        mark(measure, point: point, value: value)
                            .foregroundStyle(measure.color)
                            .accessibilityLabel("\(measure.title) on \(PatientInsights.civilDayLabel(point.id))")
                            .accessibilityValue(measure.reading(point))
                    }
                }
            }
            .chartXScale(domain: series.interval, range: .plotDimension(startPadding: 0, endPadding: 0))
            .chartYScale(domain: 0...largest, range: .plotDimension(startPadding: 6, endPadding: 6))
            .chartXAxis(.hidden)
            .chartYAxis {
                AxisMarks(position: .leading, values: [0.0, largest]) { value in
                    AxisGridLine().foregroundStyle(Palette.line)
                    AxisValueLabel {
                        if let number = value.as(Double.self) {
                            Text("\(Int(number))").font(CopeFont.micro).monospacedDigit()
                                .foregroundStyle(Palette.ink2)
                                .frame(minWidth: 24, alignment: .trailing)
                        }
                    }
                }
            }
            .environment(\.timeZone, .gmt)
            .chartGesture { proxy in
                SpatialTapGesture().onEnded { tap in
                    if let date: Date = proxy.value(atX: tap.location.x) { selected = date }
                }
            }
            .frame(height: typeSize.isAccessibilitySize ? 114 : 74)
        }
    }

    @ChartContentBuilder
    private func mark(_ measure: PatientInsights.Measure, point: PatientInsights.Point, value: Double) -> some ChartContent {
        let x = PlottableValue.value("Day", point.id)
        let y = PlottableValue.value(measure.title, value)
        switch measure {
        case .sleep where value > 0:
            BarMark(x: x, y: y, width: .fixed(series.periodDays == 30 ? 5 : 9)).cornerRadius(2)
        case .sleep:
            PointMark(x: x, y: y).symbol(.square).symbolSize(40)
        case .mood:
            PointMark(x: x, y: y).symbol(.circle).symbolSize(40)
        case .anxiety:
            PointMark(x: x, y: y).symbol(.triangle).symbolSize(44)
        case .wired:
            PointMark(x: x, y: y).symbol(.diamond).symbolSize(42)
        }
    }
}
