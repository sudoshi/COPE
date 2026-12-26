import CryptoKit
import Foundation
import LocalAuthentication
import Security

enum BiometricFailure: Error, Equatable {
    case cancelled
    case unavailable
    case reauthenticationRequired
}

@MainActor
protocol BiometricUnlocking {
    func isEnabled() throws -> Bool
    func enable() async throws
    func unlock() async throws
    func disable() throws
}

/// Device-local gate, independent of server authentication. Only the unlocked
/// settings screen or recovery *after* clearing credentials may disable it.
@MainActor
final class BiometricVault: BiometricUnlocking {
    private struct Enrollment: Codable, Sendable, Equatable {
        // CryptoKit exports an opaque device-bound reference, never key bytes.
        let wrappedKey: Data
        let publicKey: Data
    }

    // Only invalidate() crosses executors, to interrupt a pending biometric
    // operation. The LAContext itself is configured and used by one task.
    private final class PromptCancellation: @unchecked Sendable {
        private let context: LAContext
        init(_ context: LAContext) { self.context = context }
        func cancel() { context.invalidate() }
    }

    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.cope.app",
            kSecAttrAccount as String: "cope.device.biometric-lock.v1"
        ]
    }

    // The record is deliberately independent of the biometric access control.
    // Re-enrolling biometrics or removing a passcode must invalidate the key
    // without turning a previously enabled lock into an opt-out.
    private func enrollment() throws -> Enrollment? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw BiometricFailure.unavailable }
        guard let data = result as? Data,
              let record = try? JSONDecoder().decode(Enrollment.self, from: data) else {
            throw BiometricFailure.reauthenticationRequired
        }
        return record
    }

    func isEnabled() throws -> Bool {
        try enrollment() != nil
    }

    func enable() async throws {
        guard try !isEnabled() else { throw BiometricFailure.reauthenticationRequired }
        let record = try await Self.provePossession(of: nil)
        guard !Task.isCancelled else { throw BiometricFailure.cancelled }
        var item = query
        item[kSecValueData as String] = try JSONEncoder().encode(record)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        // Add only. Never overwrite a concurrently established enrollment.
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else {
            throw BiometricFailure.unavailable
        }
    }

    func unlock() async throws {
        guard let expected = try enrollment() else { throw BiometricFailure.reauthenticationRequired }
        _ = try await Self.provePossession(of: expected)
        guard !Task.isCancelled, try enrollment() == expected else { throw BiometricFailure.cancelled }
    }

    func disable() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw BiometricFailure.unavailable
        }
    }

    // Signing can block for user interaction. Run it off the main actor, using
    // a fresh authentication context and random challenge for every attempt.
    private nonisolated static func provePossession(of expected: Enrollment?) async throws -> Enrollment {
        let context = LAContext()
        defer { context.invalidate() }
        context.localizedFallbackTitle = ""
        context.localizedReason = expected == nil ? "Enable biometric app lock for COPE" : "Unlock COPE"
        var error: NSError?
        guard SecureEnclave.isAvailable,
              context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) else {
            if expected != nil, error?.code != LAError.biometryLockout.rawValue {
                throw BiometricFailure.reauthenticationRequired
            }
            throw BiometricFailure.unavailable
        }

        do {
            let key: SecureEnclave.P256.Signing.PrivateKey
            if let expected {
                key = try .init(dataRepresentation: expected.wrappedKey, authenticationContext: context)
            } else {
                guard let access = SecAccessControlCreateWithFlags(
                    nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                    [.privateKeyUsage, .biometryCurrentSet], nil
                ) else { throw BiometricFailure.unavailable }
                key = try .init(accessControl: access, authenticationContext: context)
            }

            let record = expected ?? Enrollment(
                wrappedKey: key.dataRepresentation, publicKey: key.publicKey.x963Representation
            )
            let verifier = try P256.Signing.PublicKey(x963Representation: record.publicKey)
            var challenge = Data(count: 32)
            guard challenge.withUnsafeMutableBytes({ bytes in
                guard let base = bytes.baseAddress else { return false }
                return SecRandomCopyBytes(kSecRandomDefault, bytes.count, base) == errSecSuccess
            }) else { throw BiometricFailure.unavailable }
            let prompt = PromptCancellation(context)
            let signature = try await withTaskCancellationHandler {
                try Task.checkCancellation()
                return try key.signature(for: challenge)
            } onCancel: {
                prompt.cancel()
            }
            guard verifier.isValidSignature(signature, for: challenge) else {
                throw BiometricFailure.reauthenticationRequired
            }
            return record
        } catch let failure as BiometricFailure {
            throw failure
        } catch {
            if Task.isCancelled || (error as NSError).code == Int(errSecUserCanceled) {
                throw BiometricFailure.cancelled
            }
            if let local = error as? LAError {
                switch local.code {
                case .userCancel, .appCancel, .systemCancel: throw BiometricFailure.cancelled
                case .biometryLockout, .authenticationFailed: throw BiometricFailure.unavailable
                default: break
                }
            }
            throw expected == nil ? BiometricFailure.unavailable : BiometricFailure.reauthenticationRequired
        }
    }
}
