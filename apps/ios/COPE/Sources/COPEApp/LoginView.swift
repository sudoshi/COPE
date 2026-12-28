import SwiftUI
import FeatureToday
import SwiftPieces
import DesignSystem

struct LoginView: View {
    @EnvironmentObject private var session: SessionViewModel
    @State private var mode: AuthenticationMode
    @State private var support = false
    @State private var isDictating = false
    private let back: () -> Void

    init(register: Bool = false, back: @escaping () -> Void = {}) {
        _mode = State(initialValue: register ? .register : .signIn)
        self.back = back
    }

    @State private var email = ""
    @State private var password = ""
    @State private var inviteToken = ""
    @State private var firstName = ""
    @State private var lastName = ""
    @State private var dateOfBirth = Calendar.current.date(byAdding: .year, value: -18, to: .now) ?? .now
    @State private var confirmPassword = ""
    @State private var acceptedRegistrationConsentTypes: Set<PatientConsentType> = []

    var body: some View {
        ZStack {
            CopeColor.background.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    HStack {
                        Button(action: back) {
                            Image(systemName: "chevron.backward")
                                .font(.headline).frame(width: 44, height: 44)
                                .background(CopeColor.surface, in: Circle())
                        }
                        .disabled(session.isLoading)
                        .accessibilityLabel("Back to welcome")
                        .accessibilityIdentifier("login.back")
                        Spacer()
                        CrisisButton { support = true }
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("COPE").copeSectionLabel(CopeColor.primaryDark)
                        Text(mode == .signIn ? "Welcome back." : "Your invitation")
                            .font(CopeFont.display)
                            .foregroundStyle(CopeColor.text)
                            .accessibilityIdentifier("login.title")
                    }
                    Text("Use your assigned test account and fictional information only. No one monitors this beta for emergencies.")
                        .font(CopeFont.callout)
                        .foregroundStyle(CopeColor.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("login.beta-notice")

                    Picker("Authentication", selection: $mode) {
                        ForEach(AuthenticationMode.allCases) { mode in
                            Label(mode.title, systemImage: mode.systemImage)
                                .tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .disabled(isDictating || session.isLoading)
                    .accessibilityIdentifier("login.mode.picker")

                    if mode == .signIn {
                        signInForm
                    } else {
                        registrationForm
                    }

                    if let errorMessage = session.errorMessage {
                        Text(errorMessage)
                            .font(.system(size: 14))
                            .foregroundStyle(CopeColor.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.vertical, 10)
                .frame(maxWidth: 520, alignment: .leading)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(CopeColor.background)
        .tint(CopeColor.primaryDark)
        .fullScreenCover(isPresented: $support) { SafetyPlanView() }
        .accessibilityIdentifier("login.screen")
        .onAppear(perform: applyPendingInviteToken)
        .onChange(of: session.pendingInviteToken) {
            applyPendingInviteToken()
        }
        .sheet(
            isPresented: Binding(
                get: { session.pendingMFAToken != nil },
                set: { isPresented in
                    if !isPresented {
                        session.cancelMFA()
                    }
                }
            )
        ) {
            MFAVerificationView()
                .environmentObject(session)
                .presentationDetents([.medium, .large])
        }
    }

    private var signInForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            AuthTextField(
                title: "Email",
                text: $email,
                contentType: .emailAddress,
                keyboardType: .emailAddress,
                autocapitalization: .never,
                accessibilityIdentifier: "login.email"
            )
            .dictationInput(text: $email, isActive: $isDictating, field: "email", kind: .email)
            .disabled(session.isLoading)

            SecureEntry("Password", text: $password, showsStrength: false, showsRequirements: false,
                        submitLabel: .go, style: .auth)
                .accessibilityIdentifier("login.password")
                .disabled(isDictating)

            if isDictating { voiceReminder }
            CopeCommitButton("Sign In", isLoading: session.isLoading, isDisabled: isDictating) {
                Task {
                    await session.signIn(email: email, password: password)
                }
            }
            .accessibilityIdentifier("login.sign-in.button")
            SecureVoiceEntryHelp(label: "Enter a password by voice").disabled(isDictating)
        }
    }

    private var registrationForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            AuthTextField(
                title: "Invite Code",
                text: $inviteToken,
                contentType: .oneTimeCode,
                keyboardType: .default,
                autocapitalization: .never,
                accessibilityIdentifier: "register.invite-code"
            )
            .disabled(isDictating)
            SecureVoiceEntryHelp(label: "Enter codes and passwords by voice").disabled(isDictating)

            VStack(spacing: 16) {
                AuthTextField(
                    title: "First Name",
                    text: $firstName,
                    contentType: .givenName,
                    accessibilityIdentifier: "register.first-name"
                )
                .dictationInput(text: $firstName, isActive: $isDictating, field: "first name", kind: .value)
                AuthTextField(
                    title: "Last Name",
                    text: $lastName,
                    contentType: .familyName,
                    accessibilityIdentifier: "register.last-name"
                )
                .dictationInput(text: $lastName, isActive: $isDictating, field: "last name", kind: .value)
            }
            .disabled(session.isLoading)

            AuthTextField(
                title: "Email",
                text: $email,
                contentType: .emailAddress,
                keyboardType: .emailAddress,
                autocapitalization: .never,
                accessibilityIdentifier: "register.email"
            )
            .dictationInput(text: $email, isActive: $isDictating, field: "email", kind: .email)
            .disabled(session.isLoading)

            DatePicker("Date of Birth", selection: $dateOfBirth, displayedComponents: .date)
                .disabled(isDictating)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(CopeColor.text)
                .padding(14)
                .background(CopeColor.surface)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(CopeColor.border, lineWidth: 1)
                )

            AuthSecureField(
                title: "Password",
                text: $password,
                contentType: .newPassword,
                accessibilityIdentifier: "register.password"
            )
            .disabled(isDictating)
            AuthSecureField(
                title: "Confirm Password",
                text: $confirmPassword,
                contentType: .newPassword,
                accessibilityIdentifier: "register.confirm-password"
            )
            .disabled(isDictating)

            VStack(spacing: 12) {
                ForEach(PatientConsentType.requiredOnboardingConsents) { type in
                    ConsentAcceptanceRow(
                        type: type,
                        isOn: Binding(
                            get: { acceptedRegistrationConsentTypes.contains(type) },
                            set: { isAccepted in
                                if isAccepted {
                                    acceptedRegistrationConsentTypes.insert(type)
                                } else {
                                    acceptedRegistrationConsentTypes.remove(type)
                                }
                            }
                        )
                    )
                }
            }

            if isDictating { voiceReminder }
            CopeCommitButton("Create Account", isLoading: session.isLoading, isDisabled: isDictating, action: submitRegistration)
                .accessibilityIdentifier("register.create-account.button")
        }
    }

    private var voiceReminder: some View {
        Text("Finish dictating and review the text above to continue.")
            .font(CopeFont.callout).foregroundStyle(CopeColor.textMuted)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("auth.voice.reminder")
    }

    private func submitRegistration() {
        guard Set(PatientConsentType.requiredOnboardingConsents).isSubset(of: acceptedRegistrationConsentTypes) else {
            session.errorMessage = "Accept the required consent items to create your account."
            return
        }

        guard password == confirmPassword else {
            session.errorMessage = "Passwords must match."
            return
        }

        Task {
            await session.register(
                PatientRegistration(
                    inviteToken: inviteToken,
                    email: email,
                    password: password,
                    firstName: firstName,
                    lastName: lastName,
                    dateOfBirth: Self.birthDateFormatter.string(from: dateOfBirth),
                    timezone: TimeZone.current.identifier
                )
            )
        }
    }

    private func applyPendingInviteToken() {
        guard let pendingInviteToken = session.pendingInviteToken else {
            return
        }

        inviteToken = pendingInviteToken
        mode = .register
    }

    private static let birthDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()
}

private enum AuthenticationMode: String, CaseIterable, Identifiable {
    case signIn
    case register

    var id: String { rawValue }

    var title: String {
        switch self {
        case .signIn:
            return "Sign In"
        case .register:
            return "Register"
        }
    }

    var systemImage: String {
        switch self {
        case .signIn:
            return "person.crop.circle"
        case .register:
            return "person.badge.plus"
        }
    }
}

/// Voice Control can spell directly into secure fields. Never pass account
/// secrets to COPE's recognizer or render them in its review UI.
private struct SecureVoiceEntryHelp: View {
    let label: String

    var body: some View {
        DisclosureGroup {
            Text("In a private place, turn on Voice Control in Settings under Accessibility. Select the field, say “Spelling mode,” then speak one character at a time. Say “Dictation mode” to return to words.")
                .font(CopeFont.callout)
                .foregroundStyle(CopeColor.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("auth.voice.instructions")
        } label: {
            Label(label, systemImage: "waveform")
                .font(CopeFont.bodyStrong)
                .fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: 44)
        }
        .tint(CopeColor.primaryDark)
    }
}

private struct MFAVerificationView: View {
    @EnvironmentObject private var session: SessionViewModel
    @Environment(\.dismiss) private var dismiss
    @State private var code = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    AuthTextField(
                        title: "Verification Code",
                        text: $code,
                        contentType: .oneTimeCode,
                        keyboardType: .numberPad,
                        autocapitalization: .never,
                        accessibilityIdentifier: "mfa.verification-code"
                    )

                    if let errorMessage = session.errorMessage {
                        Text(errorMessage)
                            .font(.system(size: 14))
                            .foregroundStyle(CopeColor.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    CopeCommitButton("Verify", isLoading: session.isLoading) {
                        Task {
                            await session.verifyMFA(code: code)
                            if session.pendingMFAToken == nil {
                                dismiss()
                            }
                        }
                    }
                    .accessibilityIdentifier("mfa.verify.button")
                    SecureVoiceEntryHelp(label: "Enter a code by voice")

                    Button(role: .cancel) {
                        session.cancelMFA()
                        dismiss()
                    } label: {
                        Label("Use Different Account", systemImage: "arrow.uturn.backward.circle")
                            .font(.system(size: 15, weight: .medium))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(CopeColor.text)
                    .background(CopeColor.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(CopeColor.border, lineWidth: 1)
                    )
                }
                .padding(24)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(CopeColor.background.ignoresSafeArea())
            .navigationTitle("Verification")
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationBackground(CopeColor.background)
        .statusBarHidden(true)
    }
}

// Auth fields inherit the current appearance.
private extension FormField.Style {
    static let auth = FormField.Style(
        field: CopeColor.surface, label: CopeColor.text, secondaryLabel: CopeColor.textMuted,
        focusRing: CopeColor.primary, caret: CopeColor.primary, error: CopeColor.danger,
        success: CopeColor.primary, ink: CopeColor.text
    )
}

private extension SecureEntry.Style {
    static let auth = SecureEntry.Style(
        field: CopeColor.surface, label: CopeColor.text, secondaryLabel: CopeColor.text.opacity(0.8),
        button: CopeColor.surface, ink: CopeColor.text, caret: CopeColor.primary, error: CopeColor.danger
    )
}

private struct AuthTextField: View {
    let title: String
    @Binding var text: String
    var contentType: UITextContentType?
    var keyboardType: UIKeyboardType = .default
    var autocapitalization: TextInputAutocapitalization = .words
    var accessibilityIdentifier: String?

    var body: some View {
        field
            .accessibilityIdentifier(accessibilityIdentifier ?? "text-field.\(title)")
    }

    /// FormField overrides autocapitalization and autocorrection for anything but
    /// email, which would rewrite names and invite codes, so those stay native.
    @ViewBuilder
    private var field: some View {
        if keyboardType == .emailAddress || keyboardType == .numberPad {
            FormField(title, text: $text, textContentType: contentType, keyboardType: keyboardType, style: .auth)
        } else {
            TextField(title, text: $text, prompt: Text(title).foregroundStyle(CopeColor.textMuted))
                .textContentType(contentType)
                .keyboardType(keyboardType)
                .textInputAutocapitalization(autocapitalization)
                .autocorrectionDisabled()
                .textFieldStyle(.plain)
                .padding(.horizontal, 16)
                .frame(minHeight: 56)
                .background(CopeColor.surface)
                .foregroundStyle(CopeColor.text)
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .stroke(CopeColor.border, lineWidth: 1)
                )
        }
    }
}

/// Registration only. SecureEntry always asks for a saved password, which would
/// stop iOS from offering to create a strong one here.
private struct AuthSecureField: View {
    let title: String
    @Binding var text: String
    var contentType: UITextContentType?
    var accessibilityIdentifier: String?

    var body: some View {
        SecureField(title, text: $text, prompt: Text(title).foregroundStyle(CopeColor.textMuted))
            .textContentType(contentType)
            .textFieldStyle(.plain)
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(CopeColor.surface)
            .foregroundStyle(CopeColor.text)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(CopeColor.border, lineWidth: 1)
            )
            .accessibilityIdentifier(accessibilityIdentifier ?? "secure-field.\(title)")
    }
}

#Preview {
    LoginView()
        .environmentObject(SessionViewModel())
}
