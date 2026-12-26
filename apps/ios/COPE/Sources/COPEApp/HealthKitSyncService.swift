import Foundation
import HealthKit
import CopeCore

/// Protocol seam so HealthKit queries, silent read denial, and sync filtering
/// are 100% unit-testable without physical HealthKit hardware.
protocol HealthKitStoreProviding: Sendable {
    var isAvailable: Bool { get }
    func requestReadAuthorization(for signals: Set<HealthSignal>) async throws
    func fetchRecentSamples(
        days: Int,
        enabledSignals: Set<HealthSignal>,
        timezone: TimeZone
    ) async throws -> [DailyHealthSample]
}

final class AppleHealthKitStore: HealthKitStoreProviding, @unchecked Sendable {
    private let store = HKHealthStore()

    var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    func requestReadAuthorization(for signals: Set<HealthSignal>) async throws {
        guard isAvailable else { return }
        let readTypes = Self.objectTypes(for: signals)
        guard !readTypes.isEmpty else { return }
        try await store.requestAuthorization(toShare: [], read: readTypes)
    }

    func fetchRecentSamples(
        days: Int,
        enabledSignals: Set<HealthSignal>,
        timezone: TimeZone
    ) async throws -> [DailyHealthSample] {
        guard isAvailable, !enabledSignals.isEmpty else { return [] }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timezone
        let now = Date()
        let todayStart = cal.startOfDay(for: now)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = cal
        formatter.timeZone = timezone
        formatter.dateFormat = "yyyy-MM-dd"

        var samples: [DailyHealthSample] = []
        for offset in 0..<max(1, min(days, 30)) {
            guard let dayStart = cal.date(byAdding: .day, value: -offset, to: todayStart),
                  let dayEnd = cal.date(byAdding: .day, value: 1, to: dayStart) else { continue }
            let dateKey = formatter.string(from: dayStart)

            let sleepHours: Double? = enabledSignals.contains(.sleep)
                ? await fetchAsleepHours(start: dayStart, end: dayEnd)
                : nil
            let steps: Int? = enabledSignals.contains(.activity)
                ? await fetchCumulativeSum(.stepCount, unit: .count(), start: dayStart, end: dayEnd).map { Int($0.rounded()) }
                : nil
            let calories: Int? = enabledSignals.contains(.activity)
                ? await fetchCumulativeSum(.activeEnergyBurned, unit: .kilocalorie(), start: dayStart, end: dayEnd).map { Int($0.rounded()) }
                : nil
            let hrv: Double? = enabledSignals.contains(.hrv)
                ? await fetchDiscreteAverage(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli), start: dayStart, end: dayEnd)
                : nil
            let restingHR: Int? = enabledSignals.contains(.hrv)
                ? await fetchDiscreteAverage(.restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute()), start: dayStart, end: dayEnd).map { Int($0.rounded()) }
                : nil

            // Silent read denial produces all-nil metrics -> omit empty day rather than inventing zeros
            if sleepHours != nil || steps != nil || calories != nil || hrv != nil || restingHR != nil {
                samples.append(DailyHealthSample(
                    snapshotDate: dateKey,
                    sleepHours: sleepHours,
                    stepCount: steps,
                    activeCalories: calories,
                    restingHR: restingHR,
                    hrvMS: hrv.map { ($0 * 10).rounded() / 10 }
                ))
            }
        }
        return samples.sorted { $0.snapshotDate < $1.snapshotDate }
    }

    private static func objectTypes(for signals: Set<HealthSignal>) -> Set<HKObjectType> {
        var types = Set<HKObjectType>()
        if signals.contains(.sleep), let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            types.insert(sleep)
        }
        if signals.contains(.activity) {
            if let steps = HKObjectType.quantityType(forIdentifier: .stepCount) { types.insert(steps) }
            if let energy = HKObjectType.quantityType(forIdentifier: .activeEnergyBurned) { types.insert(energy) }
        }
        if signals.contains(.hrv) {
            if let hrv = HKObjectType.quantityType(forIdentifier: .heartRateVariabilitySDNN) { types.insert(hrv) }
            if let rhr = HKObjectType.quantityType(forIdentifier: .restingHeartRate) { types.insert(rhr) }
        }
        if signals.contains(.mindfulMinutes), let mindful = HKObjectType.categoryType(forIdentifier: .mindfulSession) {
            types.insert(mindful)
        }
        if signals.contains(.stateOfMind) {
            types.insert(HKObjectType.stateOfMindType())
        }
        return types
    }

    private func fetchAsleepHours(start: Date, end: Date) async -> Double? {
        guard let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        return await withCheckedContinuation { continuation in
            let query = HKSampleQuery(sampleType: sleepType, predicate: predicate, limit: HKObjectQueryNoLimit, sortDescriptors: nil) { _, results, _ in
                guard let categorySamples = results as? [HKCategorySample], !categorySamples.isEmpty else {
                    // Apple silent read denial returns empty array -> nil (NEVER 0 hours slept)
                    continuation.resume(returning: nil)
                    return
                }
                let asleepValues: Set<Int> = [
                    HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue,
                    HKCategoryValueSleepAnalysis.asleepCore.rawValue,
                    HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
                    HKCategoryValueSleepAnalysis.asleepREM.rawValue,
                ]
                let intervals = categorySamples
                    .filter { asleepValues.contains($0.value) }
                    .map { SleepInterval(start: $0.startDate, end: $0.endDate) }
                let totalSeconds = PassiveHealthRhythm.clippedMergedAsleepSeconds(
                    intervals: intervals,
                    windowStart: start,
                    windowEnd: end
                )
                continuation.resume(returning: PassiveHealthRhythm.prefillSleepHours(totalAsleepSeconds: totalSeconds))
            }
            store.execute(query)
        }
    }

    private func fetchCumulativeSum(_ id: HKQuantityTypeIdentifier, unit: HKUnit, start: Date, end: Date) async -> Double? {
        guard let type = HKObjectType.quantityType(forIdentifier: id) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate, options: .cumulativeSum) { _, stats, _ in
                guard let sum = stats?.sumQuantity()?.doubleValue(for: unit), sum > 0 else {
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: sum)
            }
            store.execute(query)
        }
    }

    private func fetchDiscreteAverage(_ id: HKQuantityTypeIdentifier, unit: HKUnit, start: Date, end: Date) async -> Double? {
        guard let type = HKObjectType.quantityType(forIdentifier: id) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate, options: .discreteAverage) { _, stats, _ in
                guard let avg = stats?.averageQuantity()?.doubleValue(for: unit), avg > 0 else {
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: avg)
            }
            store.execute(query)
        }
    }
}

extension DailyEntryDraftStore {
    private func healthPrefsURL(_ account: UUID) throws -> URL {
        try storageDirectory().appendingPathComponent("health-prefs-" + account.uuidString)
    }

    func healthPreferences(_ account: UUID) throws -> PassiveHealthPreferences {
        try secureStore.load(PassiveHealthPreferences.self, from: healthPrefsURL(account), allowPlaintextMigration: false)
            ?? PassiveHealthPreferences()
    }

    func saveHealthPreferences(_ prefs: PassiveHealthPreferences, account: UUID) throws {
        try secureStore.save(prefs, to: healthPrefsURL(account))
    }
}

struct HealthSyncPayload: Encodable {
    struct Snapshot: Encodable, Equatable {
        let snapshot_date: String
        let source: String
        let step_count: Int?
        let active_calories: Int?
        let resting_hr: Int?
        let hrv_ms: Double?
        let sleep_hours: Double?
    }
    let snapshots: [Snapshot]
}

@MainActor
final class HealthKitSyncService: ObservableObject {
    @Published private(set) var preferences = PassiveHealthPreferences()
    @Published private(set) var derivedRhythm: DerivedRhythmSummary?
    @Published private(set) var morningSleepPrefill: Double?
    @Published private(set) var lastSyncedCount = 0
    @Published private(set) var statusMessage = ""
    @Published private(set) var isSyncing = false

    private let store: any HealthKitStoreProviding
    private let drafts: DailyEntryDraftStore

    init(
        store: any HealthKitStoreProviding = AppleHealthKitStore(),
        drafts: DailyEntryDraftStore = .shared
    ) {
        self.store = store
        self.drafts = drafts
    }

    var isHealthAvailable: Bool { store.isAvailable }

    func load(account: UUID) async {
        preferences = (try? await drafts.healthPreferences(account)) ?? PassiveHealthPreferences()
    }

    func setSignal(_ signal: HealthSignal, enabled: Bool, account: UUID) async {
        if enabled && !store.isAvailable {
            statusMessage = "Apple Health is unavailable on this device."
            return
        }
        var next = preferences
        if enabled {
            next.enabledSignals.insert(signal)
        } else {
            next.enabledSignals.remove(signal)
        }
        preferences = next
        try? await drafts.saveHealthPreferences(next, account: account)

        if enabled {
            do {
                try await store.requestReadAuthorization(for: [signal])
                statusMessage = "Apple Health permission requested for \(signal.title). Manage access anytime in Apple Health → Sharing → Apps → COPE."
            } catch {
                statusMessage = "Could not request Apple Health access on this device."
            }
        } else {
            statusMessage = "\(signal.title) turned off."
            if !next.enabledSignals.contains(.sleep) { morningSleepPrefill = nil }
        }
    }

    /// Builds strictly filtered sync payload respecting per-signal consent (never includes disabled signals or GPS).
    static func buildSyncPayload(
        samples: [DailyHealthSample],
        enabledSignals: Set<HealthSignal>
    ) -> HealthSyncPayload {
        let snapshots = samples.compactMap { sample -> HealthSyncPayload.Snapshot? in
            let sleep = enabledSignals.contains(.sleep) ? sample.sleepHours : nil
            let steps = enabledSignals.contains(.activity) ? sample.stepCount : nil
            let calories = enabledSignals.contains(.activity) ? sample.activeCalories : nil
            let rhr = enabledSignals.contains(.hrv) ? sample.restingHR : nil
            let hrv = enabledSignals.contains(.hrv) ? sample.hrvMS : nil
            guard sleep != nil || steps != nil || calories != nil || rhr != nil || hrv != nil else { return nil }
            return HealthSyncPayload.Snapshot(
                snapshot_date: sample.snapshotDate,
                source: "healthkit",
                step_count: steps,
                active_calories: calories,
                resting_hr: rhr,
                hrv_ms: hrv,
                sleep_hours: sleep
            )
        }
        return HealthSyncPayload(snapshots: snapshots)
    }

    func sync(api: APIClient, account: UUID, timezone: String) async {
        guard !isSyncing else { return }
        guard preferences.isAnyEnabled else {
            statusMessage = "Turn on any signal above to sync optional summaries."
            return
        }
        guard store.isAvailable else {
            statusMessage = "Apple Health is unavailable on this device."
            return
        }
        isSyncing = true
        defer { isSyncing = false }

        let zone = TimeZone(identifier: timezone) ?? .current
        do {
            try await store.requestReadAuthorization(for: preferences.enabledSignals)
            let samples = try await store.fetchRecentSamples(
                days: 14,
                enabledSignals: preferences.enabledSignals,
                timezone: zone
            )
            derivedRhythm = PassiveHealthRhythm.deriveRhythm(from: samples)

            let todayKey = PatientHomeStore.todayString(in: zone)
            morningSleepPrefill = preferences.enabledSignals.contains(.sleep)
                ? samples.first(where: { $0.snapshotDate == todayKey })?.sleepHours
                : nil

            let payload = Self.buildSyncPayload(samples: samples, enabledSignals: preferences.enabledSignals)
            guard !payload.snapshots.isEmpty else {
                // Silent read denial or no data yet: degrade invisibly, never invent 0h sleep
                statusMessage = "No new Apple Health summaries found yet."
                return
            }

            struct SyncReceipt: Decodable { let synced: Int }
            let encoded = try JSONEncoder().encode(payload)
            let receipt = try await api.liveRequest(
                path: "/api/v1/health-data/sync",
                method: "POST",
                body: encoded,
                as: SyncReceipt.self
            )
            lastSyncedCount = receipt.synced
            statusMessage = "Synced \(receipt.synced) day\(receipt.synced == 1 ? "" : "s") of optional summaries."
        } catch {
            statusMessage = "Couldn’t sync Apple Health right now. Your check-ins still work normally."
        }
    }
}
