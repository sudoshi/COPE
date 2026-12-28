import SwiftUI
import CopeCore

struct HealthConnectionsView: View {
    let api: APIClient
    let account: UUID
    let timezone: String
    @StateObject private var service = HealthKitSyncService()

    var body: some View {
        Section {
            ForEach(HealthSignal.allCases) { signal in
                Toggle(isOn: Binding(
                    get: { service.preferences.enabledSignals.contains(signal) },
                    set: { enabled in
                        Task { await service.setSignal(signal, enabled: enabled, account: account) }
                    }
                )) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(signal.title).font(.body)
                        Text(signal.whyItHelps)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .copeSwitch()
                .accessibilityIdentifier("health.signal.\(signal.rawValue)")
            }

            if service.preferences.isAnyEnabled {
                Button {
                    Task { await service.sync(api: api, account: account, timezone: timezone) }
                } label: {
                    HStack {
                        Text(service.isSyncing ? "Syncing Apple Health…" : "Sync Apple Health summaries")
                        Spacer()
                        if service.isSyncing { ProgressView() }
                    }
                }
                .disabled(service.isSyncing)
                .accessibilityIdentifier("health.sync")
            }

            if let rhythm = service.derivedRhythm {
                if let delta = rhythm.sevenDaySleepDeltaHours {
                    Text(String(format: "Sleep vs 7-day average: %+.1f hrs", delta))
                        .font(.footnote)
                }
                if let reg = rhythm.sleepRegularityScore {
                    Text("Sleep regularity: \(Int(reg))/100")
                        .font(.footnote)
                }
            }

            if !service.statusMessage.isEmpty {
                Text(service.statusMessage)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        } header: {
            Text("Apple Health (Optional)")
        } footer: {
            Text("Choose only the signals that feel helpful. COPE reads daily summaries to reduce manual typing and never collects GPS or location history. You can turn any signal off anytime.")
        }
        .task {
            await service.load(account: account)
        }
    }
}
