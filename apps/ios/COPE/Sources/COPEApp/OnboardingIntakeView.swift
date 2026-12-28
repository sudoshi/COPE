import SwiftUI
import SwiftPieces
import DesignSystem
import FeatureToday

struct OnboardingIntakeView: View {
    var checkInOnly = false
    @State private var preferences = false
    @State private var support = false
    @EnvironmentObject private var session: SessionViewModel
    @State private var isDictating = false
    @State private var primaryConcern = ""
    @State private var emergencyContactName = ""
    @State private var emergencyContactPhone = ""
    @State private var emergencyContactRelationship = ""
    @State private var addMedication = false
    @State private var medicationName = ""
    @State private var medicationDose = ""
    @State private var medicationDoseUnit = "mg"
    @State private var medicationFrequency: MedicationFrequencyOption = .onceDailyMorning
    @State private var medicationFrequencyOther = ""
    @State private var medicationInstructions = ""
    @State private var symptomOptions: [OnboardingCatalogueItem] = []
    @State private var triggerOptions: [OnboardingCatalogueItem] = []
    @State private var strategyOptions: [OnboardingCatalogueItem] = []
    @State private var selectedSymptomIDs = Set<UUID>()
    @State private var selectedTriggerIDs = Set<UUID>()
    @State private var selectedStrategyIDs = Set<UUID>()
    @State private var isLoadingCatalogues = false
    @State private var hasLoadedCatalogues = false
    @State private var catalogueError: String?
    @State private var dailyReminderEnabled = true
    @State private var medicationReminderEnabled = true

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header
                    primaryConcernSection
                    if !checkInOnly {
                        emergencyContactSection.disabled(session.isLoading)
                        medicationSection.disabled(session.isLoading)
                        preferencesSection
                        remindersSection
                    }
                    messageSection
                    if isDictating {
                        Text("Finish dictating and review the text above to continue.")
                            .font(CopeFont.callout).foregroundStyle(CopeColor.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    submitButton
                    if checkInOnly {
                        Text("Quick check-in is ready to use. You can change your preferences any time in You.")
                        Button("Optional check-in preferences") { preferences = true }
                            .accessibilityIdentifier("intake.preferences")
                            .disabled(isDictating || session.isLoading)
                    }
                }
                .padding(24)
                .frame(maxWidth: 640, alignment: .leading)
            }
            .sheet(isPresented: $preferences) { TrackingSettings() }
            .background(CopeColor.background)
            .task {
                if !checkInOnly { await loadCataloguesIfNeeded() }
            }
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
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(checkInOnly ? "Where would you like to start?" : "Intake")
                .font(CopeFont.display)
                .foregroundStyle(CopeColor.text)

            if checkInOnly {
                Text("A few words are enough. Try a fictional goal like “notice how I sleep.” No one monitors this beta.")
                    .foregroundStyle(CopeColor.text)
            }
            Text(session.profile?.displayName ?? "Patient profile")
                .font(CopeFont.body)
                .foregroundStyle(CopeColor.textMuted)
        }
    }

    private var primaryConcernSection: some View {
        OnboardingSection(title: checkInOnly ? "Your goal" : "Primary Concern", systemImage: "leaf") {
            ZStack(alignment: .topLeading) {
                if primaryConcern.isEmpty {
                    Text("What would you like to track?")
                        .font(CopeFont.body)
                        .foregroundStyle(CopeColor.textMuted)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 8)
                }

                TextEditor(text: $primaryConcern)
                    .disabled(isDictating)
                    .accessibilityIdentifier("intake.concern")
                    .font(CopeFont.body)
                    .foregroundStyle(CopeColor.text)
                    .scrollContentBackground(.hidden)
                    .frame(minHeight: 132)
            }
            .padding(10)
            .background(CopeColor.surface)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(CopeColor.border, lineWidth: 1)
            )
            DictationControl(text: $primaryConcern, isActive: $isDictating, field: "primary concern")
                .disabled(session.isLoading)
        }
    }

    private var emergencyContactSection: some View {
        OnboardingSection(title: "Emergency Contact", systemImage: "phone.fill") {
            VStack(alignment: .leading, spacing: 12) {
                IntakeTextField(title: "Name", text: $emergencyContactName, isDictating: $isDictating,
                                field: "contact name", contentType: .name)
                IntakeTextField(title: "Phone", text: $emergencyContactPhone, isDictating: $isDictating,
                                field: "contact phone", contentType: .telephoneNumber, keyboardType: .phonePad)
                IntakeTextField(title: "Relationship", text: $emergencyContactRelationship, isDictating: $isDictating,
                                field: "contact relationship")
            }
        }
    }

    private var medicationSection: some View {
        OnboardingSection(title: "Medication Setup", systemImage: "pills.fill") {
            VStack(alignment: .leading, spacing: 12) {
                Toggle("Add a medication now", isOn: $addMedication)
                    .copeSwitch()
                    .disabled(isDictating)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(CopeColor.text)

                if addMedication {
                    IntakeTextField(title: "Medication name", text: $medicationName, isDictating: $isDictating,
                                    field: "medication name")
                    IntakeTextField(title: "Dose", text: $medicationDose, isDictating: $isDictating,
                                    field: "medication dose", keyboardType: .decimalPad)
                    IntakeTextField(title: "Unit", text: $medicationDoseUnit, isDictating: $isDictating,
                                    field: "dose unit")

                    Menu {
                        ForEach(MedicationFrequencyOption.allCases) { option in
                            Button(option.label) {
                                medicationFrequency = option
                            }
                        }
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("Frequency")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(CopeColor.textMuted)
                                Text(medicationFrequency.label)
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(CopeColor.text)
                            }

                            Spacer()
                            Image(systemName: "chevron.up.chevron.down")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(CopeColor.primary)
                        }
                        .padding(14)
                        .background(CopeColor.surface)
                        .clipShape(RoundedRectangle(cornerRadius: 16))
                        .overlay(
                            RoundedRectangle(cornerRadius: 16)
                                .stroke(CopeColor.border, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                    .disabled(isDictating)

                    if medicationFrequency == .other {
                        IntakeTextField(title: "Frequency details", text: $medicationFrequencyOther,
                                        isDictating: $isDictating, field: "frequency details")
                    }

                    IntakeTextField(title: "Instructions", text: $medicationInstructions, isDictating: $isDictating,
                                    field: "medication instructions", kind: .prose)
                }
            }
        }
    }

    private var preferencesSection: some View {
        OnboardingSection(title: "Preferences", systemImage: "slider.horizontal.3") {
            VStack(alignment: .leading, spacing: 18) {
                if isLoadingCatalogues {
                    HStack(spacing: 10) {
                        ProgressView()
                            .tint(CopeColor.primary)
                        Text("Loading options")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(CopeColor.textMuted)
                    }
                }

                if let catalogueError {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(catalogueError)
                            .font(CopeFont.callout)
                            .foregroundStyle(CopeColor.danger)
                            .fixedSize(horizontal: false, vertical: true)

                        Button {
                            Task {
                                await reloadCatalogues()
                            }
                        } label: {
                            Label("Retry", systemImage: "arrow.clockwise")
                                .font(.system(size: 14, weight: .semibold))
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(CopeColor.primary)
                    }
                }

                CataloguePicker(
                    title: "Symptoms",
                    systemImage: "heart.text.square.fill",
                    options: symptomOptions,
                    selectedIDs: $selectedSymptomIDs,
                    emptyText: "No symptom options available.",
                    badgeProvider: { $0.isSafetySymptom ? "Safety" : $0.category }
                )

                CataloguePicker(
                    title: "Triggers",
                    systemImage: "bolt.heart.fill",
                    options: triggerOptions,
                    selectedIDs: $selectedTriggerIDs,
                    emptyText: "No trigger options available.",
                    badgeProvider: { $0.category }
                )

                CataloguePicker(
                    title: "Wellness Strategies",
                    systemImage: "figure.mind.and.body",
                    options: strategyOptions,
                    selectedIDs: $selectedStrategyIDs,
                    emptyText: "No strategy options available.",
                    badgeProvider: { $0.hasQualityRating ? "Quality" : $0.category }
                )
            }
        }
    }

    private var remindersSection: some View {
        OnboardingSection(title: "Reminders", systemImage: "bell.badge.fill") {
            VStack(alignment: .leading, spacing: 12) {
                ReminderToggleRow(
                    title: "Daily check-in",
                    systemImage: "calendar.badge.clock",
                    isOn: $dailyReminderEnabled
                )

                ReminderToggleRow(
                    title: "Medication",
                    systemImage: "pills.fill",
                    isOn: $medicationReminderEnabled
                )
            }
        }
    }

    @ViewBuilder
    private var messageSection: some View {
        if let errorMessage = session.errorMessage {
            Text(errorMessage)
                .font(CopeFont.callout)
                .foregroundStyle(CopeColor.danger)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var submitButton: some View {
        CopeCommitButton("Complete Intake", isLoading: session.isLoading, isDisabled: isDictating) {
            Task {
                await session.completeIntake(
                    primaryConcern: primaryConcern,
                    emergencyContactName: emergencyContactName,
                    emergencyContactPhone: emergencyContactPhone,
                    emergencyContactRelationship: emergencyContactRelationship,
                    addMedication: addMedication,
                    medicationName: medicationName,
                    medicationDose: medicationDose,
                    medicationDoseUnit: medicationDoseUnit,
                    medicationFrequency: medicationFrequency,
                    medicationFrequencyOther: medicationFrequencyOther,
                    medicationInstructions: medicationInstructions,
                    selectedSymptomIDs: selectedSymptomIDs,
                    selectedTriggerIDs: selectedTriggerIDs,
                    selectedStrategyIDs: selectedStrategyIDs,
                    dailyReminderEnabled: dailyReminderEnabled,
                    medicationReminderEnabled: medicationReminderEnabled,
                    updateReminders: !checkInOnly
                )
            }
        }
    }

    @MainActor
    private func loadCataloguesIfNeeded() async {
        guard !hasLoadedCatalogues, !isLoadingCatalogues else {
            return
        }

        isLoadingCatalogues = true
        catalogueError = nil

        do {
            async let symptoms = session.apiClient.symptomCatalogue()
            async let triggers = session.apiClient.triggerCatalogue()
            async let strategies = session.apiClient.strategyCatalogue()

            symptomOptions = try await symptoms
            triggerOptions = try await triggers
            strategyOptions = try await strategies
            hasLoadedCatalogues = true
        } catch {
            catalogueError = SessionViewModel.message(for: error)
        }

        isLoadingCatalogues = false
    }

    @MainActor
    private func reloadCatalogues() async {
        hasLoadedCatalogues = false
        await loadCataloguesIfNeeded()
    }
}

private struct OnboardingSection<Content: View>: View {
    let title: String
    let systemImage: String
    private let content: Content

    init(title: String, systemImage: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.systemImage = systemImage
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: systemImage)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(CopeColor.primary)

                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(CopeColor.text)
            }

            content
        }
        .padding(16)
        .background(CopeColor.surfaceElevated)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(CopeColor.border, lineWidth: 1)
        )
    }
}

private struct CataloguePicker: View {
    let title: String
    let systemImage: String
    let options: [OnboardingCatalogueItem]
    @Binding var selectedIDs: Set<UUID>
    let emptyText: String
    let badgeProvider: (OnboardingCatalogueItem) -> String?

    private let columns = [
        GridItem(.adaptive(minimum: 150), spacing: 10)
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: systemImage)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(CopeColor.primary)

                Text(title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(CopeColor.text)

                Spacer()

                Text("\(selectedIDs.count)")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(CopeColor.textMuted)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(CopeColor.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
            }

            if options.isEmpty {
                Text(emptyText)
                    .font(CopeFont.callout)
                    .foregroundStyle(CopeColor.textMuted)
            } else {
                LazyVGrid(columns: columns, alignment: .leading, spacing: 10) {
                    ForEach(options) { option in
                        CatalogueOptionButton(
                            item: option,
                            isSelected: selectedIDs.contains(option.id),
                            badge: badgeProvider(option)
                        ) {
                            toggle(option.id)
                        }
                    }
                }
            }
        }
    }

    private func toggle(_ id: UUID) {
        if selectedIDs.contains(id) {
            selectedIDs.remove(id)
        } else {
            selectedIDs.insert(id)
        }
    }
}

private struct CatalogueOptionButton: View {
    let item: OnboardingCatalogueItem
    let isSelected: Bool
    let badge: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                        .font(CopeFont.bodyStrong)
                        .foregroundStyle(isSelected ? CopeColor.primary : CopeColor.textMuted)

                    Text(item.name)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(CopeColor.text)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                if let badge, !badge.isEmpty {
                    Text(badge)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(CopeColor.textMuted)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 62, alignment: .topLeading)
            .padding(10)
            .background(isSelected ? CopeColor.surfaceElevated : CopeColor.surface)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(isSelected ? CopeColor.primary : CopeColor.border, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}

private struct ReminderToggleRow: View {
    let title: String
    let systemImage: String
    @Binding var isOn: Bool

    var body: some View {
        Toggle(isOn: $isOn) {
            HStack(spacing: 10) {
                Image(systemName: systemImage)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(CopeColor.primary)
                    .frame(width: 24)

                Text(title)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(CopeColor.text)
            }
        }
        .copeSwitch()
        .padding(14)
        .background(CopeColor.surface)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(CopeColor.border, lineWidth: 1)
        )
    }
}

private struct IntakeTextField: View {
    let title: String
    @Binding var text: String
    @Binding var isDictating: Bool
    let field: String
    var kind: DictationInput = .value
    var contentType: UITextContentType?
    var keyboardType: UIKeyboardType = .default

    var body: some View {
        TextField(title, text: $text)
            .textContentType(contentType)
            .keyboardType(keyboardType)
            .textInputAutocapitalization(.words)
            .autocorrectionDisabled()
            .textFieldStyle(.plain)
            .padding(14)
            .background(CopeColor.surface)
            .foregroundStyle(CopeColor.text)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(CopeColor.border, lineWidth: 1)
            )
            .accessibilityLabel(title)
            .dictationInput(text: $text, isActive: $isDictating, field: field, kind: kind)
    }
}

#Preview {
    OnboardingIntakeView()
        .environmentObject(SessionViewModel())
}
