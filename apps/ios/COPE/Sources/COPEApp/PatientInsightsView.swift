import Charts
import DesignSystem
import SwiftUI

struct PatientInsights: Decodable, Sendable {
    struct Summary: Decodable { let check_in_days: Int }
    struct Row: Decodable {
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
    struct Correlation: Decodable {
        let coefficient: Double?
        let data_points: Int
    }
    struct Patterns: Decodable {
        let sleep_mood: Correlation?
        let exercise_mood: Correlation?
    }

    let period_days: Int
    let summary: Summary
    let mood_trend: [Row]
    let correlations: Patterns?
    let ai_reflection_allowed: Bool?

    struct Point: Identifiable {
        let id: Date
        let mood: Int?
        let hours: Double?
        let wired: Int?
    }

    struct Series {
        let interval: ClosedRange<Date>
        let points: [Point]
        let checkIns: Int
        let complete: Bool
        var enoughHistory: Bool { checkIns >= 5 }
        var hasMeasurements: Bool { points.contains { $0.mood != nil || $0.hours != nil || $0.wired != nil } }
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
            return Point(id: date.addingTimeInterval(43_200), mood: mood, hours: sleep, wired: wired)
        }.sorted { $0.id < $1.id }
        // Older deployments included draft rows in trend but not in the summary.
        // Never present an ambiguous set of dates as submitted measurements.
        let consistent = summary.check_in_days == mood_trend.count && Set(rows.map(\.id)).count == rows.count
        return Series(interval: start...end, points: consistent ? rows : [],
                      checkIns: min(summary.check_in_days, rows.count),
                      complete: consistent && rows.count == mood_trend.count)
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
}

struct PatientReflection: Decodable {
    struct Insight: Decodable {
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
    @State private var days = 14
    @State private var report: PatientInsights?
    @State private var failed = false
    @State private var retry = 0
    @State private var reflection: String?
    @State private var canRequest = false
    @State private var requestReflection = false

    private struct Query: Equatable {
        let days: Int
        let active: Bool
        let reload: Int
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Insights").font(CopeFont.display).accessibilityAddTraits(.isHeader)
                Picker("Time range", selection: $days) {
                    Text("14 days").tag(14)
                    Text("30 days").tag(30)
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("insights.period")
                if let report, report.period_days == days {
                    let zone = timezone.flatMap(TimeZone.init(identifier:)) ?? .current
                    content(report, report.series(now: .now, timezone: zone, bipolarEnabled: bipolarEnabled))
                } else if failed {
                    CopeCard {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("We couldn’t load your check-ins. Check your connection and try again.")
                            Button("Retry") { retry += 1 }
                                .frame(minHeight: 44)
                                .accessibilityIdentifier("insights.retry")
                        }
                    }
                } else {
                    ProgressView("Loading check-ins").frame(maxWidth: .infinity)
                }
            }
            .foregroundStyle(DesignSystem.CopeColor.ink)
            .padding(.horizontal, CopeSpacing.screenH)
            .padding(.vertical, 16)
        }
        .refreshable { retry += 1 }
        .task(id: Query(days: days, active: phase == .active, reload: retry)) { await load() }
    }

    @ViewBuilder
    private func content(_ report: PatientInsights, _ series: PatientInsights.Series) -> some View {
        if !series.enoughHistory {
            FeatureCard {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Make room for a pattern").font(.headline)
                    Text("\(series.checkIns) of 5 check-in days. We’ll show your trends when there are five days in this range. Take your time.")
                        .accessibilityIdentifier("insights.empty")
                }
            }
        } else if series.points.isEmpty {
            CopeCard { Text("Your submitted days and trend data don’t match yet. Pull down to refresh.") }
        } else if !series.hasMeasurements {
            CopeCard { Text("Your check-ins count. There aren’t any ratings or sleep hours to plot in this range.") }
        } else {
            chart(series)
            if series.complete {
                let pairs = series.points.filter { $0.hours != nil && $0.mood != nil }.count
                let moodDays = series.points.filter { $0.mood != nil }.count
                let sleep = PatientInsights.pattern(report.correlations?.sleep_mood, subject: "sleep", available: pairs)
                let exercise = PatientInsights.pattern(report.correlations?.exercise_mood, subject: "exercise", available: moodDays)
                if let sleep {
                    FeatureCard { Text(sleep).accessibilityIdentifier("insights.pattern.sleep") }
                }
                if let exercise {
                    FeatureCard(tint: .clay) { Text(exercise).accessibilityIdentifier("insights.pattern.exercise") }
                }
                if sleep == nil && exercise == nil {
                    Text("Patterns need at least seven days with both measurements and enough variation.")
                        .font(.callout).foregroundStyle(DesignSystem.CopeColor.ink2)
                }
            }
            if canRequest {
                CopeCard {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("AI reflection").font(.headline)
                        Text("Reflection aid — not a clinical diagnosis").font(.callout)
                        if let reflection {
                            Text(verbatim: reflection)
                        } else if requestReflection {
                            ProgressView("Checking access")
                        } else {
                            Button("Show latest reflection") { requestReflection = true }
                                .frame(minHeight: 44).accessibilityIdentifier("insights.reflection")
                        }
                    }
                }
                .task(id: requestReflection) {
                    if requestReflection { await loadReflection() }
                }
            }
        }
    }

    private func chart(_ series: PatientInsights.Series) -> some View {
        let top = max(10, ceil(series.points.compactMap(\.hours).max() ?? 0))
        return CopeCard {
            VStack(alignment: .leading, spacing: 10) {
                Text("Your last \(days) days").font(.headline).accessibilityAddTraits(.isHeader)
                Label("Mood · 1–10", systemImage: "circle.fill").foregroundStyle(DesignSystem.CopeColor.tealInk)
                Label("Sleep · hours", systemImage: "rectangle.portrait.fill").foregroundStyle(DesignSystem.CopeColor.ink2)
                if bipolarEnabled {
                    Label("Wired energy · 1–10", systemImage: "diamond.fill")
                }
                Chart(series.points) { point in
                    if let hours = point.hours {
                        BarMark(x: .value("Date", point.id), y: .value("Sleep", hours), width: .fixed(6))
                            .foregroundStyle(DesignSystem.CopeColor.ink2.opacity(0.45))
                            .accessibilityLabel("Sleep")
                            .accessibilityValue("\(hours.formatted()) hours")
                    }
                    if let mood = point.mood {
                        PointMark(x: .value("Date", point.id), y: .value("Mood", mood))
                            .foregroundStyle(DesignSystem.CopeColor.tealInk)
                            .symbol(.circle)
                    }
                    if let wired = point.wired {
                        PointMark(x: .value("Date", point.id), y: .value("Wired energy", wired))
                            .foregroundStyle(DesignSystem.CopeColor.ink)
                            .symbol(.diamond)
                            .symbolSize(30)
                    }
                }
                .chartXScale(domain: series.interval)
                .chartYScale(domain: 0...top)
                .chartXAxis {
                    AxisMarks(values: .automatic(desiredCount: 4)) { _ in
                        AxisValueLabel(format: .dateTime.month(.abbreviated).day())
                    }
                }
                .environment(\.timeZone, .gmt)
                .frame(height: 195)
                .accessibilityIdentifier("insights.chart")
                Text("Only recorded values are shown. A gap means no measurement.")
                    .font(.footnote).foregroundStyle(DesignSystem.CopeColor.ink2)
            }
        }
    }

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
