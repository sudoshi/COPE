import DesignSystem
import SwiftUI

struct PatientInsights: Decodable, Sendable {
    struct Summary: Decodable, Sendable {
        let check_in_days: Int
    }

    struct Row: Decodable, Sendable {
        let entry_date: String
        let mood: Int?
        let sleep_minutes: Int?
        let mania_score: Int?
        let anxiety_score: Int?
        let anhedonia_score: Int?

        init(
            entry_date: String,
            mood: Int? = nil,
            sleep_minutes: Int? = nil,
            mania_score: Int? = nil,
            anxiety_score: Int? = nil,
            anhedonia_score: Int? = nil
        ) {
            self.entry_date = entry_date
            self.mood = mood
            self.sleep_minutes = sleep_minutes
            self.mania_score = mania_score
            self.anxiety_score = anxiety_score
            self.anhedonia_score = anhedonia_score
        }
    }

    struct Correlation: Decodable, Sendable {
        let coefficient: Double?
        let data_points: Int
    }

    struct Patterns: Decodable, Sendable {
        let sleep_mood: Correlation?
        let exercise_mood: Correlation?
    }

    let period_days: Int
    let summary: Summary
    let mood_trend: [Row]
    let correlations: Patterns?
    let ai_reflection_allowed: Bool?

    struct Point: Identifiable, Equatable, Sendable {
        let id: Date
        let mood: Int?
        let hours: Double?
        let wired: Int?
        let anxiety: Int?

        init(id: Date, mood: Int?, hours: Double?, wired: Int?, anxiety: Int? = nil) {
            self.id = id
            self.mood = mood
            self.hours = hours
            self.wired = wired
            self.anxiety = anxiety
        }

        var hasAnyMeasurement: Bool {
            mood != nil || hours != nil || wired != nil || anxiety != nil
        }
    }

    struct DaySlot: Identifiable, Equatable, Sendable {
        enum Presence: Equatable, Sendable {
            case quiet
            case presentUnrated
            case measured
        }

        let id: Date
        let presence: Presence
    }

    struct WindowSnapshot: Equatable, Sendable {
        let periodDays: Int
        let checkIns: Int
        let moodRange: ClosedRange<Int>?
        let moodDays: Int
        let latestMood: Int?
        let averageSleepHours: Double?
        let sleepRangeHours: ClosedRange<Double>?
        let sleepNights: Int
        let wiredRange: ClosedRange<Int>?
        let wiredDays: Int
        let anxietyRange: ClosedRange<Int>?
        let anxietyDays: Int
        let unratedDays: Int
        let pairedSleepMoodDays: Int

        var remainingForChart: Int { max(0, 5 - checkIns) }
        var remainingForSleepPattern: Int { max(0, 7 - pairedSleepMoodDays) }

        static func formatScoreRange(_ range: ClosedRange<Int>) -> String {
            if range.lowerBound == range.upperBound {
                return "\(range.lowerBound)/10"
            }
            return "\(range.lowerBound)–\(range.upperBound)/10"
        }

        static func formatHours(_ value: Double, locale: Locale = .autoupdatingCurrent) -> String {
            let minutes = Int((value * 60).rounded())
            guard minutes > 0 else { return value > 0 ? "<1 min" : "0h" }
            let hours = (minutes / 60).formatted(.number.locale(locale))
            let part = (minutes % 60).formatted(.number.locale(locale))
            if minutes < 60 { return "\(part) min" }
            if minutes % 60 == 0 { return "\(hours)h" }
            return "\(hours)h \(part)m"
        }
    }

    struct Series: Sendable {
        let periodDays: Int
        let interval: ClosedRange<Date>
        let points: [Point]
        let checkIns: Int
        let complete: Bool
        let consistent: Bool

        init(
            periodDays: Int = 14,
            interval: ClosedRange<Date>,
            points: [Point],
            checkIns: Int,
            complete: Bool,
            consistent: Bool = true
        ) {
            self.periodDays = periodDays
            self.interval = interval
            self.points = points
            self.checkIns = checkIns
            self.complete = complete
            self.consistent = consistent
        }

        var enoughHistory: Bool { checkIns >= 5 }
        var hasMeasurements: Bool { points.contains { $0.hasAnyMeasurement } }

        var snapshot: WindowSnapshot {
            let moods = points.compactMap(\.mood)
            let sleeps = points.compactMap(\.hours)
            let wireds = points.compactMap(\.wired)
            let anxieties = points.compactMap(\.anxiety)
            let moodRange = moods.min().flatMap { low in moods.max().map { low...$0 } }
            let sleepRange = sleeps.min().flatMap { low in sleeps.max().map { low...$0 } }
            let wiredRange = wireds.min().flatMap { low in wireds.max().map { low...$0 } }
            let anxietyRange = anxieties.min().flatMap { low in anxieties.max().map { low...$0 } }
            let avgSleep = sleeps.isEmpty ? nil : sleeps.reduce(0, +) / Double(sleeps.count)
            let unrated = points.filter { !$0.hasAnyMeasurement }.count
            let paired = points.filter { $0.hours != nil && $0.mood != nil }.count

            return WindowSnapshot(
                periodDays: periodDays,
                checkIns: checkIns,
                moodRange: moodRange,
                moodDays: moods.count,
                latestMood: moods.last,
                averageSleepHours: avgSleep,
                sleepRangeHours: sleepRange,
                sleepNights: sleeps.count,
                wiredRange: wiredRange,
                wiredDays: wireds.count,
                anxietyRange: anxietyRange,
                anxietyDays: anxieties.count,
                unratedDays: unrated,
                pairedSleepMoodDays: paired
            )
        }

        var daySlots: [DaySlot] {
            guard consistent, periodDays > 0 else { return [] }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            let byDate = Dictionary(uniqueKeysWithValues: points.map { ($0.id, $0) })
            return (0..<periodDays).compactMap { offset -> DaySlot? in
                guard let dayStart = calendar.date(byAdding: .day, value: offset, to: interval.lowerBound) else {
                    return nil
                }
                let noon = dayStart.addingTimeInterval(43_200)
                guard let point = byDate[noon] else {
                    return DaySlot(id: noon, presence: .quiet)
                }
                return DaySlot(id: noon, presence: point.hasAnyMeasurement ? .measured : .presentUnrated)
            }
        }

        func recentPoints(limit: Int = 5) -> [Point] {
            guard limit > 0 else { return [] }
            return Array(points.sorted { $0.id > $1.id }.prefix(limit))
        }
    }

    // API dates are civil days. Plot at UTC noon and format in UTC so the
    // device's current location and DST cannot shift a point to another day.
    func series(now: Date, timezone: TimeZone, bipolarEnabled: Bool) -> Series {
        var local = Calendar(identifier: .gregorian)
        local.timeZone = timezone
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let today = calendar.date(from: local.dateComponents([.year, .month, .day], from: now)) ?? now
        let start = calendar.date(byAdding: .day, value: 1 - period_days, to: today) ?? today
        let end = calendar.date(byAdding: .day, value: 1, to: today) ?? today
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .gmt
        formatter.dateFormat = "yyyy-MM-dd"
        let rows = mood_trend.compactMap { row -> Point? in
            guard let date = formatter.date(from: String(row.entry_date.prefix(10))),
                  date >= start, date < end else { return nil }
            let sleep = row.sleep_minutes.flatMap { (0...1440).contains($0) ? Double($0) / 60 : nil }
            let mood = row.mood.flatMap { (1...10).contains($0) ? $0 : nil }
            let wired = row.mania_score.flatMap { bipolarEnabled && (1...10).contains($0) ? $0 : nil }
            let anxiety = row.anxiety_score.flatMap { (1...10).contains($0) ? $0 : nil }
            return Point(id: date.addingTimeInterval(43_200), mood: mood, hours: sleep, wired: wired, anxiety: anxiety)
        }.sorted { $0.id < $1.id }
        // Older deployments included draft rows in trend but not in the summary.
        // Never present an ambiguous set of dates as submitted measurements.
        let consistent = summary.check_in_days == mood_trend.count && Set(rows.map(\.id)).count == rows.count
        return Series(
            periodDays: period_days,
            interval: start...end,
            points: consistent ? rows : [],
            checkIns: min(summary.check_in_days, rows.count),
            complete: consistent && rows.count == mood_trend.count,
            consistent: consistent
        )
    }

    static func pattern(_ correlation: Correlation?, subject: String, available: Int) -> String? {
        guard let correlation, let value = correlation.coefficient, (-1...1).contains(value),
              correlation.data_points >= 7, correlation.data_points <= available else { return nil }
        let count = correlation.data_points
        if abs(value) < 0.3 {
            return "Across \(count) days, there was no clear link between \(subject) and your mood."
        }
        let direction = value > 0 ? "higher" : "lower"
        return "Across \(count) days, your mood tended to be \(direction) on days with more \(subject). This pattern doesn’t show cause and effect."
    }

    static func civilDayLabel(_ date: Date, locale: Locale = .autoupdatingCurrent) -> String {
        let formatter = DateFormatter()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        formatter.calendar = calendar
        formatter.timeZone = .gmt
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("EEE MMM d")
        return formatter.string(from: date)
    }

    static func windowRangeLabel(_ interval: ClosedRange<Date>, locale: Locale = .autoupdatingCurrent) -> String {
        let firstNoon = interval.lowerBound.addingTimeInterval(43_200)
        let lastNoon = max(firstNoon, interval.upperBound.addingTimeInterval(-43_200))
        let formatter = DateFormatter()
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        formatter.calendar = calendar
        formatter.timeZone = .gmt
        formatter.locale = locale
        formatter.setLocalizedDateFormatFromTemplate("MMM d")
        let startText = formatter.string(from: firstNoon)
        let endText = formatter.string(from: lastNoon)
        return startText == endText ? startText : "\(startText) – \(endText)"
    }
}

struct PatientReflection: Decodable, Sendable {
    struct Insight: Decodable, Sendable {
        let insight_type: String
        let narrative: String
    }

    let ai_reflection_allowed: Bool?
    let latest_insight: Insight?

    static func consentActive(_ records: [ConsentRecord], now: Date = .now) -> Bool {
        let grants = records.filter { $0.type == .aiInsights }
        guard let latest = grants.map(\.grantedAt).max(), latest <= now else { return false }
        return grants.filter { $0.grantedAt == latest }.allSatisfy {
            $0.granted && $0.revokedAt == nil && ($0.expiresAt.map { $0 > now } ?? true)
        }
    }

    var text: String? {
        guard ai_reflection_allowed == true, let insight = latest_insight,
              ["weekly_summary", "trend_narrative"].contains(insight.insight_type) else { return nil }
        let narrative = insight.narrative.trimmingCharacters(in: .whitespacesAndNewlines)
        return narrative.isEmpty ? nil : narrative
    }
}

struct PatientInsightsView: View {
    let api: APIClient
    let bipolarEnabled: Bool
    let timezone: String?

    init(api: APIClient, bipolarEnabled: Bool = false, timezone: String? = nil) {
        self.api = api
        self.bipolarEnabled = bipolarEnabled
        self.timezone = timezone
    }

    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var days = 14
    @State private var report: PatientInsights?
    @State private var failed = false
    @State private var retry = 0
    @State private var reflection: String?
    @State private var canRequest = false
    @State private var requestReflection = false
    @State private var showAllRecent = false

    private struct Query: Equatable {
        let days: Int
        let active: Bool
        let reload: Int
    }

    private var resolvedSeries: PatientInsights.Series? {
        guard let report, report.period_days == days else { return nil }
        let zone = timezone.flatMap(TimeZone.init(identifier:)) ?? .current
        return report.series(now: .now, timezone: zone, bipolarEnabled: bipolarEnabled)
    }

    var body: some View {
        let currentSeries = resolvedSeries
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                masthead
                windowSelector(series: currentSeries)

                if let report, report.period_days == days, let currentSeries {
                    content(report, currentSeries)
                } else if failed {
                    failureCard
                } else {
                    loadingCard
                }
            }
            .foregroundStyle(DesignSystem.CopeColor.ink)
            .frame(maxWidth: 620, alignment: .leading)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.top, 16)
            .padding(.bottom, 36)
        }
        .scrollBounceBehavior(.basedOnSize)
        .refreshable { retry += 1 }
        .onChange(of: days) { _, _ in
            showAllRecent = false
        }
        .task(id: Query(days: days, active: phase == .active, reload: retry)) {
            await load()
        }
    }

    // MARK: - Masthead & Window Controls

    private var masthead: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Your rhythm & patterns")
                        .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                    Text("Insights")
                        .font(CopeFont.display)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer(minLength: 0)
                if !typeSize.isAccessibilitySize {
                    insightsMotif
                }
            }
            Text("Only submitted check-ins appear here. Days you skip stay blank.")
                .font(CopeFont.callout)
                .foregroundStyle(DesignSystem.CopeColor.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var insightsMotif: some View {
        Canvas { context, size in
            let sunRect = CGRect(x: size.width * 0.50, y: 4, width: 32, height: 32)
            context.fill(Path(ellipseIn: sunRect), with: .color(DesignSystem.CopeColor.claySoft))
            let coreRect = sunRect.insetBy(dx: 7, dy: 7)
            context.fill(Path(ellipseIn: coreRect), with: .color(DesignSystem.CopeColor.clay))

            var arc = Path()
            arc.move(to: CGPoint(x: 6, y: size.height * 0.74))
            arc.addCurve(
                to: CGPoint(x: size.width - 6, y: size.height * 0.52),
                control1: CGPoint(x: size.width * 0.34, y: size.height * 0.48),
                control2: CGPoint(x: size.width * 0.66, y: size.height * 0.84)
            )
            context.stroke(
                arc,
                with: .color(DesignSystem.CopeColor.brandInk.opacity(0.85)),
                style: StrokeStyle(lineWidth: 2, lineCap: .round)
            )

            let anchors: [CGPoint] = [
                CGPoint(x: 12, y: size.height * 0.70),
                CGPoint(x: size.width * 0.44, y: size.height * 0.63),
                CGPoint(x: size.width - 10, y: size.height * 0.54)
            ]
            for point in anchors {
                let dot = CGRect(x: point.x - 3.5, y: point.y - 3.5, width: 7, height: 7)
                context.fill(Path(ellipseIn: dot), with: .color(DesignSystem.CopeColor.brand))
            }
        }
        .frame(width: 80, height: 52)
        .accessibilityHidden(true)
    }

    private func windowSelector(series: PatientInsights.Series?) -> some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return CopeCard(padding: 14, radius: CopeRadius.card) {
            VStack(alignment: .leading, spacing: 10) {
                layout {
                    Text("Date range")
                        .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 4) }
                    if let series {
                        Text(PatientInsights.windowRangeLabel(series.interval))
                            .font(CopeFont.caption)
                            .foregroundStyle(DesignSystem.CopeColor.ink2)
                    }
                }
                let picker = Picker("Time range", selection: $days) {
                    Text("14 days").tag(14)
                    Text("30 days").tag(30)
                }
                .accessibilityIdentifier("insights.period")
                if typeSize.isAccessibilitySize {
                    picker.pickerStyle(.menu)
                } else {
                    picker.pickerStyle(.segmented)
                }
            }
        }
    }

    private var loadingCard: some View {
        CopeCard(padding: CopeSpacing.cardPaddingLarge, radius: CopeRadius.cardLarge) {
            HStack(spacing: 12) {
                ProgressView()
                    .tint(DesignSystem.CopeColor.brandInk)
                Text("Loading check-ins…")
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 6)
        }
    }

    private var failureCard: some View {
        CopeCard(padding: CopeSpacing.cardPaddingLarge, radius: CopeRadius.cardLarge) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    iconBadge(systemName: "wifi.exclamationmark", tint: .clay)
                    Text("Couldn’t load your check-ins")
                        .font(CopeFont.sectionTitle)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                }
                Text("Check your connection and try again. You can still use Take a pause and Sleep & sounds on Today.")
                    .font(CopeFont.body)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Retry") { retry += 1 }
                    .buttonStyle(.copeSecondary)
                    .frame(minHeight: CopeLayout.minTarget)
                    .accessibilityIdentifier("insights.retry")
            }
        }
    }

    // MARK: - Content Hierarchy

    @ViewBuilder
    private func content(_ report: PatientInsights, _ series: PatientInsights.Series) -> some View {
        if !series.consistent {
            mismatchCard
        } else if !series.enoughHistory {
            sparseContent(series)
        } else if series.points.isEmpty {
            mismatchCard
        } else if !series.hasMeasurements {
            unratedHistoryContent(series)
        } else {
            activeHistoryContent(report, series)
        }
    }

    // MARK: - Sparse History (< 5 days): Recorded days and available measures

    @ViewBuilder
    private func sparseContent(_ series: PatientInsights.Series) -> some View {
        FeatureCard(tint: .brand) {
            VStack(alignment: .leading, spacing: 12) {
                Text(series.checkIns == 0 ? "No check-ins in this range" :
                     series.checkIns == 1 ? "One day recorded" : "\(series.checkIns) days recorded")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)

                Text(series.checkIns == 0
                    ? "Whenever you’re ready, you can check in on Today. There’s nothing to make up."
                    : "You can look back at each day below. After five check-in days in this range, a chart can show any ratings you gave.")
                    .font(CopeFont.body)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("insights.empty")

                if days == 14 {
                    Text("For earlier check-ins, try the 30-day view.")
                        .font(CopeFont.caption)
                        .foregroundStyle(DesignSystem.CopeColor.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }

        if !series.points.isEmpty {
            sparseRecordedSnapshotCard(series)
            recentDaysCard(series, heading: "Recent check-ins")
        } else {
            howInsightsGrowsCard
        }
    }

    private func sparseRecordedSnapshotCard(_ series: PatientInsights.Series) -> some View {
        let snap = series.snapshot
        return CopeCard(padding: CopeSpacing.cardPadding, radius: CopeRadius.card) {
            VStack(alignment: .leading, spacing: 12) {
                Text("What you recorded")
                    .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                presenceStrip(series)

                let notes = earlyDescriptorLines(snap)
                if !notes.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(notes, id: \.self) { line in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Circle()
                                    .fill(DesignSystem.CopeColor.brand)
                                    .frame(width: 6, height: 6)
                                    .accessibilityHidden(true)
                                Text(line)
                                    .font(CopeFont.callout)
                                    .foregroundStyle(DesignSystem.CopeColor.ink)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
            }
        }
    }

    private func earlyDescriptorLines(_ snap: PatientInsights.WindowSnapshot) -> [String] {
        var lines: [String] = []
        if let moodRange = snap.moodRange {
            let word = snap.moodDays == 1 ? "day" : "days"
            lines.append("Mood was \(PatientInsights.WindowSnapshot.formatScoreRange(moodRange)) across \(snap.moodDays) \(word).")
        }
        if let avgSleep = snap.averageSleepHours {
            let word = snap.sleepNights == 1 ? "night" : "nights"
            lines.append("Sleep averaged \(PatientInsights.WindowSnapshot.formatHours(avgSleep)) across \(snap.sleepNights) \(word).")
        }
        if bipolarEnabled, let wiredRange = snap.wiredRange {
            let word = snap.wiredDays == 1 ? "day" : "days"
            lines.append("Wired energy was \(PatientInsights.WindowSnapshot.formatScoreRange(wiredRange)) across \(snap.wiredDays) \(word).")
        }
        if let anxietyRange = snap.anxietyRange {
            let word = snap.anxietyDays == 1 ? "day" : "days"
            lines.append("Anxiety was \(PatientInsights.WindowSnapshot.formatScoreRange(anxietyRange)) across \(snap.anxietyDays) \(word).")
        }
        if snap.unratedDays > 0 {
            let word = snap.unratedDays == 1 ? "day" : "days"
            lines.append("\(snap.unratedDays) check-in \(word) without ratings.")
        }
        return lines
    }

    private var howInsightsGrowsCard: some View {
        CopeCard(padding: CopeSpacing.cardPaddingLarge, radius: CopeRadius.cardLarge) {
            VStack(alignment: .leading, spacing: 14) {
                Text("How to read your history")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)

                guideRow(
                    badge: "1",
                    tint: .brand,
                    title: "Your first check-in",
                    detail: "Your history includes hard days you marked without ratings."
                )
                guideRow(
                    badge: "5",
                    tint: .brand,
                    title: "Five check-in days",
                    detail: "A chart shows the ratings you gave. Missing values stay blank."
                )
                guideRow(
                    badge: "7",
                    tint: .clay,
                    title: "Seven paired days",
                    detail: "If there’s enough information, you may see how sleep or activity varied with mood."
                )
            }
        }
    }

    private func guideRow(badge: String, tint: BadgeTint, title: String, detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if !typeSize.isAccessibilitySize {
                Text(badge)
                    .font(CopeFont.bodyStrong)
                    .foregroundStyle(tint == .brand ? DesignSystem.CopeColor.brandInk : DesignSystem.CopeColor.ink)
                    .frame(minWidth: 28, minHeight: 28)
                    .background(
                        tint == .brand ? DesignSystem.CopeColor.brandSoft : DesignSystem.CopeColor.claySoft,
                        in: Circle()
                    )
                    .accessibilityHidden(true)
            }

            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(CopeFont.bodyStrong)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(detail)
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - Mismatch & Unrated (>= 5 days without chartable scores)

    private var mismatchCard: some View {
        CopeCard(padding: CopeSpacing.cardPaddingLarge, radius: CopeRadius.cardLarge) {
            VStack(alignment: .leading, spacing: 12) {
                Text("Syncing your summary")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .accessibilityAddTraits(.isHeader)
                Text("Your submitted days and trend data don’t match yet. Pull down to refresh or tap below.")
                    .font(CopeFont.body)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Refresh") { retry += 1 }
                    .buttonStyle(.copeSecondary)
                    .frame(minHeight: CopeLayout.minTarget)
            }
        }
    }

    @ViewBuilder
    private func unratedHistoryContent(_ series: PatientInsights.Series) -> some View {
        FeatureCard(tint: .clay) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    iconBadge(systemName: "heart.fill", tint: .clay)
                    Text("Showing up counts")
                        .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                }
                Text("\(series.checkIns) check-in days in the last \(days) days")
                    .font(CopeFont.sectionTitle)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                Text("These days have no mood, anxiety, sleep or wired energy readings to plot. You can still see each day in your history.")
                    .font(CopeFont.body)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }

        CopeCard(padding: CopeSpacing.cardPadding, radius: CopeRadius.card) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Window rhythm")
                    .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                presenceStrip(series)
            }
        }

        recentDaysCard(series, heading: "Logged days in this window")
    }

    // MARK: - Active History (>= 5 days with measurements)

    @ViewBuilder
    private func activeHistoryContent(_ report: PatientInsights, _ series: PatientInsights.Series) -> some View {
        snapshotSection(series)
        InsightDayChart(series: series)
            .id(days)
        patternsSection(report, series)
        recentDaysCard(series, heading: "Recent logged days")
        if canRequest {
            reflectionCard
                .task(id: requestReflection) {
                    if requestReflection { await loadReflection() }
                }
        }
    }

    private func snapshotSection(_ series: PatientInsights.Series) -> some View {
        let snap = series.snapshot
        let presenceDetail = snap.unratedDays > 0
            ? "Includes \(snap.unratedDays) score-free \(snap.unratedDays == 1 ? "day" : "days")"
            : "Quiet days stay blank"
        let moodValue = snap.moodRange.map(PatientInsights.WindowSnapshot.formatScoreRange) ?? "—"
        let moodDetail = snap.moodDays > 0
            ? "Across \(snap.moodDays) rated \(snap.moodDays == 1 ? "day" : "days")"
            : "No mood ratings in range"
        let sleepValue = snap.averageSleepHours.map { PatientInsights.WindowSnapshot.formatHours($0) } ?? "—"
        let sleepDetail = snap.sleepNights > 0
            ? "Avg across \(snap.sleepNights) \(snap.sleepNights == 1 ? "night" : "nights")"
            : "No sleep hours in range"

        let fourthTile: (title: String, value: String, detail: String) = {
            if bipolarEnabled {
                let value = snap.wiredRange.map(PatientInsights.WindowSnapshot.formatScoreRange) ?? "—"
                let detail = snap.wiredDays > 0
                    ? "Across \(snap.wiredDays) rated \(snap.wiredDays == 1 ? "day" : "days")"
                    : "No wired ratings in range"
                return ("Wired energy", value, detail)
            } else if let anxietyRange = snap.anxietyRange {
                let detail = "Across \(snap.anxietyDays) rated \(snap.anxietyDays == 1 ? "day" : "days")"
                return ("Anxiety span", PatientInsights.WindowSnapshot.formatScoreRange(anxietyRange), detail)
            } else {
                return ("Paired days", "\(snap.pairedSleepMoodDays)", "Days with sleep & mood")
            }
        }()

        return Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    statTile(title: "Checked-in days", value: "\(snap.checkIns) of \(days)", detail: presenceDetail)
                    statTile(title: "Mood span", value: moodValue, detail: moodDetail)
                    statTile(title: "Recorded sleep", value: sleepValue, detail: sleepDetail)
                    statTile(title: fourthTile.title, value: fourthTile.value, detail: fourthTile.detail)
                }
            } else {
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        statTile(title: "Checked-in days", value: "\(snap.checkIns) of \(days)", detail: presenceDetail)
                        statTile(title: "Mood span", value: moodValue, detail: moodDetail)
                    }
                    HStack(spacing: 10) {
                        statTile(title: "Recorded sleep", value: sleepValue, detail: sleepDetail)
                        statTile(title: fourthTile.title, value: fourthTile.value, detail: fourthTile.detail)
                    }
                }
            }
        }
    }

    private func statTile(title: String, value: String, detail: String) -> some View {
        CopeCard(padding: 15, radius: CopeRadius.card) {
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(CopeFont.caption)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                Text(value)
                    .font(CopeFont.numberMedium)
                    .foregroundStyle(DesignSystem.CopeColor.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(detail)
                    .font(CopeFont.micro)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Presence strip

    @ViewBuilder
    private func presenceStrip(_ series: PatientInsights.Series) -> some View {
        let slots = series.daySlots
        if !slots.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: series.periodDays > 14 ? 3 : 5) {
                    ForEach(slots) { slot in
                        RoundedRectangle(cornerRadius: 3, style: .continuous)
                            .fill(fillColor(for: slot.presence))
                            .frame(height: 10)
                            .overlay {
                                RoundedRectangle(cornerRadius: 3, style: .continuous)
                                    .strokeBorder(borderColor(for: slot.presence), lineWidth: 1)
                            }
                    }
                }
                .accessibilityHidden(true)

                HStack {
                    Text("\(series.periodDays - 1) days ago")
                    Spacer(minLength: 8)
                    Text("Today")
                }
                .font(CopeFont.micro)
                .foregroundStyle(DesignSystem.CopeColor.ink3)
                .accessibilityHidden(true)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Window check-in presence")
            .accessibilityValue("\(series.checkIns) of \(series.periodDays) days checked in")
        }
    }

    private func fillColor(for presence: PatientInsights.DaySlot.Presence) -> Color {
        switch presence {
        case .measured:
            return DesignSystem.CopeColor.brand.opacity(0.82)
        case .presentUnrated:
            return DesignSystem.CopeColor.claySoft
        case .quiet:
            return DesignSystem.CopeColor.surface2
        }
    }

    private func borderColor(for presence: PatientInsights.DaySlot.Presence) -> Color {
        switch presence {
        case .measured:
            return DesignSystem.CopeColor.brandInk.opacity(0.45)
        case .presentUnrated:
            return DesignSystem.CopeColor.sleepMark
        case .quiet:
            return DesignSystem.CopeColor.line
        }
    }

    // MARK: - Patterns

    @ViewBuilder
    private func patternsSection(_ report: PatientInsights, _ series: PatientInsights.Series) -> some View {
        if series.complete {
            let pairs = series.points.filter { $0.hours != nil && $0.mood != nil }.count
            let moodDays = series.points.filter { $0.mood != nil }.count
            let sleep = PatientInsights.pattern(report.correlations?.sleep_mood, subject: "sleep", available: pairs)
            let exercise = PatientInsights.pattern(report.correlations?.exercise_mood, subject: "exercise", available: moodDays)

            if let sleep {
                FeatureCard(tint: .brand) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 10) {
                            iconBadge(systemName: "moon.stars.fill", tint: .brand)
                            Text("Sleep & mood observation")
                                .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                        }
                        Text(sleep)
                            .font(CopeFont.body)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("insights.pattern.sleep")
                    }
                }
            }

            if let exercise {
                FeatureCard(tint: .clay) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 10) {
                            iconBadge(systemName: "figure.walk", tint: .clay)
                            Text("Movement & mood observation")
                                .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                        }
                        Text(exercise)
                            .font(CopeFont.body)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("insights.pattern.exercise")
                    }
                }
            }

            if sleep == nil && exercise == nil {
                CopeCard(padding: CopeSpacing.cardPadding, radius: CopeRadius.card) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Paired observations")
                            .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                        Text(pairs == 1 ? "One day with both sleep and mood" : "\(pairs) days with both sleep and mood")
                            .font(CopeFont.bodyStrong)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        Text("To look for a pattern, we need at least seven days with both ratings and some variation. A connection can’t tell us what caused a change.")
                            .font(CopeFont.callout)
                            .foregroundStyle(DesignSystem.CopeColor.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    // MARK: - Plain-Language Logged Days Ledger

    @ViewBuilder
    private func recentDaysCard(_ series: PatientInsights.Series, heading: String) -> some View {
        let total = series.points.count
        let limit = showAllRecent ? total : 5
        let visible = series.recentPoints(limit: limit)
        if !visible.isEmpty {
            CopeCard(padding: CopeSpacing.cardPadding, radius: CopeRadius.card) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(heading)
                        .copeSectionLabel(DesignSystem.CopeColor.brandInk)

                    VStack(alignment: .leading, spacing: 10) {
                        ForEach(Array(visible.enumerated()), id: \.element.id) { index, point in
                            if index > 0 {
                                Divider().overlay(DesignSystem.CopeColor.line2)
                            }
                            loggedDayRow(point)
                        }
                    }

                    if total > 5 {
                        Button(showAllRecent ? "Show fewer days" : "Show all \(total) logged days") {
                            showAllRecent.toggle()
                        }
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(DesignSystem.CopeColor.brandInk)
                        .buttonStyle(.plain)
                        .frame(minHeight: CopeLayout.minTarget, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                }
            }
        }
    }

    private func loggedDayRow(_ point: PatientInsights.Point) -> some View {
        let dateText = PatientInsights.civilDayLabel(point.id)
        let chips = pointChips(point)

        return VStack(alignment: .leading, spacing: 6) {
            Text(dateText)
                .font(CopeFont.bodyStrong)
                .foregroundStyle(DesignSystem.CopeColor.ink)
            if chips.isEmpty {
                Text("Checked in · Score-free day")
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            } else if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(chips, id: \.label) { chip in
                        measurementPill(chip)
                    }
                }
            } else {
                Text(chips.map(\.label).joined(separator: "  ·  "))
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private struct MeasurementChip: Equatable {
        let label: String
        let warm: Bool
    }

    private func pointChips(_ point: PatientInsights.Point) -> [MeasurementChip] {
        var items: [MeasurementChip] = []
        if let mood = point.mood {
            items.append(MeasurementChip(label: "Mood \(mood)/10", warm: false))
        }
        if let hours = point.hours {
            items.append(MeasurementChip(label: "Sleep \(PatientInsights.WindowSnapshot.formatHours(hours))", warm: true))
        }
        if bipolarEnabled, let wired = point.wired {
            items.append(MeasurementChip(label: "Wired \(wired)/10", warm: true))
        }
        if let anxiety = point.anxiety {
            items.append(MeasurementChip(label: "Anxiety \(anxiety)/10", warm: false))
        }
        return items
    }

    private func measurementPill(_ chip: MeasurementChip) -> some View {
        Text(chip.label)
            .font(CopeFont.callout)
            .foregroundStyle(DesignSystem.CopeColor.ink)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(
                chip.warm ? DesignSystem.CopeColor.claySoft : DesignSystem.CopeColor.brandSoft,
                in: Capsule(style: .continuous)
            )
    }

    // MARK: - Consent-Gated AI Reflection

    private var reflectionCard: some View {
        CopeCard(padding: 18, radius: CopeRadius.cardLarge) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    iconBadge(systemName: "sparkles", tint: .clay)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Consent-enabled")
                            .copeSectionLabel(DesignSystem.CopeColor.brandInk)
                        Text("AI reflection")
                            .font(CopeFont.sectionTitle)
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .accessibilityAddTraits(.isHeader)
                    }
                }
                Text("Reflection aid — not a clinical diagnosis")
                    .font(CopeFont.callout)
                    .foregroundStyle(DesignSystem.CopeColor.ink2)
                    .fixedSize(horizontal: false, vertical: true)

                if let reflection {
                    Text(verbatim: reflection)
                        .font(CopeFont.body)
                        .foregroundStyle(DesignSystem.CopeColor.ink)
                        .fixedSize(horizontal: false, vertical: true)
                } else if requestReflection {
                    HStack(spacing: 10) {
                        ProgressView()
                            .tint(DesignSystem.CopeColor.brandInk)
                        Text("Checking access…")
                            .font(CopeFont.callout)
                            .foregroundStyle(DesignSystem.CopeColor.ink2)
                    }
                } else {
                    Button("Show latest reflection") { requestReflection = true }
                        .buttonStyle(.copeSecondary)
                        .frame(minHeight: CopeLayout.minTarget)
                        .accessibilityIdentifier("insights.reflection")
                }
            }
        }
    }

    private enum BadgeTint {
        case brand
        case clay
    }

    private func iconBadge(systemName: String, tint: BadgeTint) -> some View {
        Image(systemName: systemName)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(tint == .brand ? DesignSystem.CopeColor.brandInk : DesignSystem.CopeColor.clay)
            .frame(width: 30, height: 30)
            .background(
                tint == .brand ? DesignSystem.CopeColor.brandSoft : DesignSystem.CopeColor.claySoft,
                in: RoundedRectangle(cornerRadius: 9, style: .continuous)
            )
            .accessibilityHidden(true)
    }

    // MARK: - Network & Fail-Closed Consent State Machine

    private func load() async {
        canRequest = false
        requestReflection = false
        reflection = nil
        report = nil
        failed = false
        guard phase == .active else { return }
        let requested = days
        do {
            let response = try await api.liveRequest(path: "/api/v1/insights/me?days=\(requested)", as: PatientInsights.self)
            try Task.checkCancellation()
            guard response.period_days == requested, response.summary.check_in_days >= 0 else {
                failed = true
                return
            }
            report = response
            guard response.ai_reflection_allowed == true else { return }
            let records = try? await api.consentRecords()
            guard !Task.isCancelled, let records else { return }
            canRequest = PatientReflection.consentActive(records)
        } catch {
            if !Task.isCancelled { failed = true }
        }
    }

    private func loadReflection() async {
        guard report?.ai_reflection_allowed == true, canRequest else { return }
        do {
            guard PatientReflection.consentActive(try await api.consentRecords()) else {
                if !Task.isCancelled { canRequest = false }
                return
            }
            try Task.checkCancellation()
            let response = try await api.liveRequest(path: "/api/v1/insights/me/ai", as: PatientReflection.self)
            try Task.checkCancellation()
            guard response.ai_reflection_allowed == true else { canRequest = false; return }
            reflection = response.text ?? "No reflection has been shared yet."
        } catch {
            if !Task.isCancelled { canRequest = false }
        }
    }
}
