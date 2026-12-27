import SwiftUI
import SwiftPieces
import DesignSystem
import FeatureToday

struct OnboardingConsentView: View {
    @State private var support = false
    @EnvironmentObject private var session: SessionViewModel
    @State private var acceptedTypes: Set<PatientConsentType> = []
    @State private var isRefreshing = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Consent")
                            .font(CopeFont.display)
                            .foregroundStyle(CopeColor.text)

                        Text("Your journal starts private. You choose what to share and can stop sharing later. COPE hides your information in the app switcher.")
                            .fixedSize(horizontal: false, vertical: true)
                        Text(session.profile?.displayName ?? "Patient profile")
                            .font(CopeFont.body)
                            .foregroundStyle(CopeColor.textMuted)
                    }

                    VStack(spacing: 12) {
                        ForEach(PatientConsentType.requiredOnboardingConsents) { type in
                            ConsentAcceptanceRow(
                                type: type,
                                isOn: Binding(
                                    get: { acceptedTypes.contains(type) },
                                    set: { isAccepted in
                                        if isAccepted {
                                            acceptedTypes.insert(type)
                                        } else {
                                            acceptedTypes.remove(type)
                                        }
                                    }
                                )
                            )
                        }
                    }

                    if let errorMessage = session.errorMessage {
                        Text(errorMessage)
                            .font(CopeFont.callout)
                            .foregroundStyle(CopeColor.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    CopeCommitButton("Continue", isLoading: session.isLoading, isDisabled: !canContinue) {
                        Task {
                            await session.grantRequiredConsents(acceptedTypes: acceptedTypes)
                        }
                    }

                    Button {
                        Task {
                            await refreshConsentStatus()
                        }
                    } label: {
                        Label(isRefreshing ? "Refreshing" : "Refresh", systemImage: "arrow.clockwise")
                            .font(.system(size: 15, weight: .medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(CopeColor.text)
                    .background(CopeColor.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16)
                            .stroke(CopeColor.border, lineWidth: 1)
                    )
                    .disabled(isRefreshing || session.isLoading)
                }
                .padding(24)
                .frame(maxWidth: 560, alignment: .leading)
            }
            .background(CopeColor.background)
            .fullScreenCover(isPresented: $support) { SafetyPlanView() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { support = true } label: {
                        Label("Crisis support", systemImage: "lifepreserver").labelStyle(.titleAndIcon)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(role: .destructive) {
                        Task {
                            await session.signOut()
                        }
                    } label: {
                        Image(systemName: "rectangle.portrait.and.arrow.right")
                    }
                    .accessibilityLabel("Sign out")
                }
            }
        }
        .task {
            acceptedTypes.formUnion(session.grantedRequiredConsentTypes)
            if session.requiredConsentsSatisfied == nil || session.errorMessage != nil {
                await refreshConsentStatus()
            }
        }
        .onChange(of: session.grantedRequiredConsentTypes) {
            acceptedTypes.formUnion(session.grantedRequiredConsentTypes)
        }
    }

    private var canContinue: Bool {
        Set(PatientConsentType.requiredOnboardingConsents).isSubset(of: acceptedTypes)
    }

    private func refreshConsentStatus() async {
        isRefreshing = true
        await session.refreshRequiredConsentStatus()
        acceptedTypes.formUnion(session.grantedRequiredConsentTypes)
        isRefreshing = false
    }
}

struct ConsentAcceptanceRow: View {
    let type: PatientConsentType
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: type.systemImage)
                    .foregroundStyle(CopeColor.primary)
                    .frame(width: 24)

                VStack(alignment: .leading, spacing: 4) {
                    Text(type.title)
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(CopeColor.text)

                    Text(type.subtitle)
                        .font(CopeFont.callout)
                        .foregroundStyle(CopeColor.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .toggleStyle(.switch)
        .tint(CopeColor.primary)
        .padding(16)
        .background(CopeColor.surface)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(CopeColor.border, lineWidth: 1)
        )
    }
}

#Preview {
    OnboardingConsentView()
        .environmentObject(SessionViewModel())
}
