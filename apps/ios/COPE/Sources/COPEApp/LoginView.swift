import SwiftUI
import FeatureToday
import SwiftPieces

struct LoginView: View {
    @EnvironmentObject private var session: SessionViewModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var mode: AuthenticationMode = .signIn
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
            PhotoBackground(reduceMotion: reduceMotion)
            Color.black.opacity(0.36).ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Text("COPE")
                        .font(.system(size: 40, weight: .bold))
                        .foregroundStyle(CopeColor.text)
                        .accessibilityIdentifier("login.title")

                    Text("Test build · Use only your assigned test account and fictional information. No one monitors this app for emergencies.")
                        .font(.callout)
                        .foregroundStyle(CopeColor.text)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(14)
                        .background(CopeColor.surface, in: RoundedRectangle(cornerRadius: 12))
                        .accessibilityIdentifier("login.beta-notice")

                    Picker("Authentication", selection: $mode) {
                        ForEach(AuthenticationMode.allCases) { mode in
                            Label(mode.title, systemImage: mode.systemImage)
                                .tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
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
                .padding(24)
                .frame(maxWidth: 520, alignment: .leading)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(CopeColor.background)
        .statusBarHidden(true)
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
                .presentationDetents([.medium])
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

            SecureEntry("Password", text: $password, showsStrength: false, showsRequirements: false,
                        submitLabel: .go, style: .auth)
                // SecureEntry draws its own placeholder, which follows the colour scheme.
                .environment(\.colorScheme, .dark)
                .accessibilityIdentifier("login.password")

            CopeCommitButton("Sign In", isLoading: session.isLoading) {
                Task {
                    await session.signIn(email: email, password: password)
                }
            }
            .accessibilityIdentifier("login.sign-in.button")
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

            HStack(spacing: 12) {
                AuthTextField(
                    title: "First Name",
                    text: $firstName,
                    contentType: .givenName,
                    accessibilityIdentifier: "register.first-name"
                )
                AuthTextField(
                    title: "Last Name",
                    text: $lastName,
                    contentType: .familyName,
                    accessibilityIdentifier: "register.last-name"
                )
            }

            AuthTextField(
                title: "Email",
                text: $email,
                contentType: .emailAddress,
                keyboardType: .emailAddress,
                autocapitalization: .never,
                accessibilityIdentifier: "register.email"
            )

            DatePicker("Date of Birth", selection: $dateOfBirth, displayedComponents: .date)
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
            AuthSecureField(
                title: "Confirm Password",
                text: $confirmPassword,
                contentType: .newPassword,
                accessibilityIdentifier: "register.confirm-password"
            )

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

            CopeCommitButton("Create Account", isLoading: session.isLoading, action: submitRegistration)
            .accessibilityIdentifier("register.create-account.button")
        }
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

private struct MFAVerificationView: View {
    @EnvironmentObject private var session: SessionViewModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var code = ""

    var body: some View {
        NavigationStack {
            ZStack {
                PhotoBackground(reduceMotion: reduceMotion)
                Color.black.opacity(0.36).ignoresSafeArea()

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
            .navigationTitle("Verification")
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationBackground(CopeColor.background)
        .statusBarHidden(true)
    }
}

// The sign-in screens keep their own dark palette over the photo.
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
