import SwiftUI
import FeatureToday
import DesignSystem

struct LockScreen: View {
    @ObservedObject var privacy: DevicePrivacy
    let unlock: () -> Void
    @State private var confirmReset = false
    @Environment(\.openSleepRoom) private var sleep
    @State private var pause = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Label("COPE is locked", systemImage: "lock.fill")
                    .font(CopeFont.display)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("privacy.locked")
                if let message = privacy.message { Text(message) }
                Button(action: unlock) {
                    Text("Unlock COPE").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.copePrimary)
                .accessibilityIdentifier("privacy.unlock")
                .disabled(privacy.busy)
                Button("Sign in again") { confirmReset = true }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("privacy.recover")
                    .disabled(privacy.busy)
                    .alert("Reset app lock?", isPresented: $confirmReset) {
                        Button("Cancel", role: .cancel) {}
                        Button("Reset and sign in", role: .destructive) {
                            Task { await privacy.recover() }
                        }
                    } message: {
                        Text("This removes the saved sign-in and turns off biometric unlock. Saved pending check-ins stay encrypted for the original account.")
                    }
                CrisisResources()
                Button("Take a pause") { pause = true }.buttonStyle(.copeSecondary)
                if let sleep {
                    Button("Sleep & sounds") { sleep() }.buttonStyle(.copeSecondary)
                }
            }
            .padding(24)
            .frame(maxWidth: 600, alignment: .leading)
        }
        .background(CopeColor.background.ignoresSafeArea())
        .fullScreenCover(isPresented: $pause) { PauseView() }
    }
}

struct PrivacySettings: View {
    @EnvironmentObject private var privacy: DevicePrivacy
    @Environment(\.dismiss) private var dismiss
    @State private var operation: Task<Void, Never>?
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("Biometric app lock", isOn: Binding(
                        get: { privacy.enabled },
                        set: { value in operation = Task { await privacy.setEnabled(value) } }
                    ))
                    .copeSwitch()
                    .accessibilityIdentifier("privacy.biometry")
                    .disabled(privacy.busy)
                    if privacy.enabled {
                        Picker("Lock after inactivity", selection: Binding(
                            get: { privacy.minutes }, set: { privacy.setMinutes($0) }
                        )) {
                            ForEach(2...5, id: \.self) { Text("\($0) minutes").tag($0) }
                        }
                        .accessibilityIdentifier("privacy.interval")
                        Button("Lock now", action: privacy.lock)
                            .accessibilityIdentifier("privacy.lockNow")
                            .disabled(privacy.busy)
                    }
                    if let message = privacy.message { Text(message) }
                } footer: {
                    Text("Use Face ID or Touch ID on this iPhone. Locking stops dictation and closes open forms. Unsaved edits are lost. Saved pending check-ins stay encrypted. If your biometrics change, sign in again.")
                }
                Section("App switcher") {
                    Text("COPE hides your screen whenever the app becomes inactive.")
                }
            }
            .navigationTitle("Privacy")
            .toolbar { Button("Done") { dismiss() }.disabled(privacy.busy) }
            .interactiveDismissDisabled(privacy.busy)
            .onChange(of: phase) { _, new in
                if new == .background { operation?.cancel() }
            }
            .onDisappear { operation?.cancel() }
        }
    }
}
