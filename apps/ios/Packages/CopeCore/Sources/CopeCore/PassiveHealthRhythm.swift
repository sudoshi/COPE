import Foundation

/// Granular, revocable per-signal HealthKit consent preferences (Wave 5.2).
/// Strictly derived rhythm & sleep indicators — never raw GPS or location traces.
public enum HealthSignal: String, CaseIterable, Codable, Identifiable, Sendable {
    case sleep
    case activity
    case hrv
    case mindfulMinutes = "mindful_minutes"
    case stateOfMind = "state_of_mind"

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .sleep: "Sleep"
        case .activity: "Steps & Activity"
        case .hrv: "Heart Rate Variability"
        case .mindfulMinutes: "Mindful Minutes"
        case .stateOfMind: "State of Mind"
        }
    }

    public var whyItHelps: String {
        switch self {
        case .sleep: "Pre-fills your morning sleep hours (always editable) and helps notice early sleep-rhythm shifts."
        case .activity: "Captures gentle daily movement patterns without manual entry."
        case .hrv: "Tracks autonomic recovery trends over time (never raw waveforms)."
        case .mindfulMinutes: "Reflects quiet breathing or mindfulness moments alongside your rhythm."
        case .stateOfMind: "Optional alignment with Apple Health reflections."
        }
    }
}

public struct PassiveHealthPreferences: Codable, Equatable, Sendable {
    public var enabledSignals: Set<HealthSignal>

    public init(enabledSignals: Set<HealthSignal> = []) {
        self.enabledSignals = enabledSignals
    }

    public var isAnyEnabled: Bool { !enabledSignals.isEmpty }
}

public struct DailyHealthSample: Codable, Equatable, Sendable {
    public let snapshotDate: String // YYYY-MM-DD
    public let sleepHours: Double?
    public let stepCount: Int?
    public let activeCalories: Int?
    public let restingHR: Int?
    public let hrvMS: Double?

    public init(
        snapshotDate: String,
        sleepHours: Double? = nil,
        stepCount: Int? = nil,
        activeCalories: Int? = nil,
        restingHR: Int? = nil,
        hrvMS: Double? = nil
    ) {
        self.snapshotDate = snapshotDate
        self.sleepHours = sleepHours
        self.stepCount = stepCount
        self.activeCalories = activeCalories
        self.restingHR = restingHR
        self.hrvMS = hrvMS
    }
}

/// On-device derived rhythm summary computed from passive samples (Wave 5.2).
public struct DerivedRhythmSummary: Equatable, Sendable {
    public let sevenDaySleepDeltaHours: Double?
    public let sleepRegularityScore: Double? // 0..100 (higher = more regular)
    public let activityVariancePct: Double?

    public init(
        sevenDaySleepDeltaHours: Double?,
        sleepRegularityScore: Double?,
        activityVariancePct: Double?
    ) {
        self.sevenDaySleepDeltaHours = sevenDaySleepDeltaHours
        self.sleepRegularityScore = sleepRegularityScore
        self.activityVariancePct = activityVariancePct
    }
}

public enum PassiveHealthRhythm {
    /// Apple HealthKit silently returns empty arrays when read permission is denied.
    /// NEVER treat an empty sleep result (or <= 0s total) as "0 hours slept" — return `nil`
    /// so morning check-in pre-fill degrades invisibly.
    public static func prefillSleepHours(totalAsleepSeconds: TimeInterval?) -> Double? {
        guard let seconds = totalAsleepSeconds, seconds > 0 else { return nil }
        let rawHours = min(24.0, seconds / 3600.0)
        // Round to quarter-hour increments matching COPE's sleep_hours contract (0.25)
        let quarterHours = (rawHours * 4.0).rounded()
        let rounded = quarterHours / 4.0
        return rounded > 0 ? rounded : nil
    }

    /// Computes on-device derived rhythm indicators without transmitting raw sensor streams.
    public static func deriveRhythm(from samples: [DailyHealthSample]) -> DerivedRhythmSummary {
        let ordered = samples.sorted { $0.snapshotDate < $1.snapshotDate }
        let sleeps = ordered.compactMap(\.sleepHours).filter { $0 > 0 && $0 <= 24 }

        let sleepDelta: Double?
        if sleeps.count >= 2, let latest = sleeps.last {
            let baselineWindow = sleeps.dropLast().suffix(7)
            let baselineAvg = baselineWindow.reduce(0, +) / Double(baselineWindow.count)
            sleepDelta = ((latest - baselineAvg) * 10.0).rounded() / 10.0
        } else {
            sleepDelta = nil
        }

        let regularity: Double?
        if sleeps.count >= 3 {
            let mean = sleeps.reduce(0, +) / Double(sleeps.count)
            let variance = sleeps.reduce(0) { $0 + pow($1 - mean, 2) } / Double(sleeps.count)
            let stdDev = sqrt(variance)
            // 0h stdDev => 100, >=3h stdDev => 0
            let score = max(0.0, min(100.0, (1.0 - stdDev / 3.0) * 100.0))
            regularity = score.rounded()
        } else {
            regularity = nil
        }

        let steps = ordered.compactMap(\.stepCount).filter { $0 > 0 }.map(Double.init)
        let activityVariance: Double?
        if steps.count >= 3 {
            let mean = steps.reduce(0, +) / Double(steps.count)
            if mean > 0 {
                let variance = steps.reduce(0) { $0 + pow($1 - mean, 2) } / Double(steps.count)
                activityVariance = ((sqrt(variance) / mean) * 100.0).rounded()
            } else {
                activityVariance = nil
            }
        } else {
            activityVariance = nil
        }

        return DerivedRhythmSummary(
            sevenDaySleepDeltaHours: sleepDelta,
            sleepRegularityScore: regularity,
            activityVariancePct: activityVariance
        )
    }
}
