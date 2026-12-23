import CryptoKit
import Foundation
import IOKit
import Security

// Bind a macOS persistent certificate reference to this installation's Mac
// and to the exact certificate, even if a key is reused on renewal.
struct LocalReference {
    let persistent: Data
    let fingerprint: Data

    static func machine() throws -> String {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
        guard service != 0 else { throw NativeFailure.unavailable }
        defer { IOObjectRelease(service) }
        guard let value = IORegistryEntryCreateCFProperty(service, kIOPlatformUUIDKey as CFString, nil, 0)?
                .takeRetainedValue() as? String, let uuid = UUID(uuidString: value)
        else { throw NativeFailure.unavailable }
        return uuid.uuidString
    }

    init(persistent: Data, certificate: SecCertificate) {
        self.persistent = persistent
        fingerprint = Self.digest(certificate)
    }

    static func digest(_ certificate: SecCertificate) -> Data {
        Data(SHA256.hash(data: SecCertificateCopyData(certificate) as Data))
    }

    func encode(machine: String) throws -> String {
        guard !persistent.isEmpty, persistent.count <= 6000, !machine.isEmpty else { throw NativeFailure.unavailable }
        let payload = fingerprint + persistent
        let binding = SHA256.hash(data: Data("Facturamas:Hacienda:v1:\(machine)".utf8) + payload)
        return (Data(binding) + payload).base64EncodedString()
    }

    init(_ text: String, machine: String) throws {
        guard text.utf8.count <= 8192, let raw = Data(base64Encoded: text),
              (65...6064).contains(raw.count) else { throw NativeFailure.notFound }
        fingerprint = raw.subdata(in: 32..<64)
        persistent = raw.subdata(in: 64..<raw.count)
        guard try encode(machine: machine) == text else { throw NativeFailure.notFound }
    }

    func verify(_ certificate: SecCertificate) throws {
        guard Self.digest(certificate) == fingerprint else { throw NativeFailure.notFound }
    }
}

enum Keychain {
    static func certificate(_ identity: SecIdentity) throws -> SecCertificate {
        var result: SecCertificate?
        try NativeFailure.check(SecIdentityCopyCertificate(identity, &result))
        guard let result else { throw NativeFailure.notFound }
        return result
    }

    private static func find(_ query: [CFString: Any]) throws -> CFTypeRef {
        var result: CFTypeRef?
        try NativeFailure.check(SecItemCopyMatching(query as CFDictionary, &result))
        guard let result else { throw NativeFailure.notFound }
        return result
    }

    static func choices() throws -> [SecCertificate] {
        let items = try find([kSecClass: kSecClassIdentity, kSecMatchLimit: kSecMatchLimitAll, kSecReturnRef: true])
        guard let identities = items as? [SecIdentity], !identities.isEmpty else { throw NativeFailure.notFound }
        let certificates = identities.compactMap { try? certificate($0) }
        guard !certificates.isEmpty else { throw NativeFailure.notFound }
        return certificates
    }

    static func reference(_ certificate: SecCertificate) throws -> LocalReference {
        let item = try find([kSecClass: kSecClassCertificate, kSecMatchItemList: [certificate],
                             kSecReturnPersistentRef: true])
        guard let persistent = item as? Data else { throw NativeFailure.unavailable }
        return LocalReference(persistent: persistent, certificate: certificate)
    }

    static func resolve(_ reference: LocalReference) throws -> (SecCertificate, SecIdentity) {
        let item = try find([kSecClass: kSecClassCertificate, kSecMatchItemList: [reference.persistent],
                             kSecReturnRef: true])
        guard CFGetTypeID(item) == SecCertificateGetTypeID() else { throw NativeFailure.notFound }
        let stored = item as! SecCertificate
        try reference.verify(stored)
        var identity: SecIdentity?
        let status = SecIdentityCreateWithCertificate(nil, stored, &identity)
        if status == errSecItemNotFound { throw NativeFailure.noPrivateKey }
        try NativeFailure.check(status)
        guard let identity else { throw NativeFailure.noPrivateKey }
        try reference.verify(certificate(identity))
        return (stored, identity)
    }

    static func evaluate(_ certificate: SecCertificate) -> String {
        // Evaluate as a TLS client. Never fetch intermediates, CRLs or OCSP.
        let flags = CFOptionFlags(kSecRevocationNetworkAccessDisabled | kSecRevocationUseAnyAvailableMethod)
        guard let offline = SecPolicyCreateRevocation(flags) else { return "unknown" }
        var evaluation: SecTrust?
        let policies = [SecPolicyCreateSSL(false, nil), offline] as CFArray
        guard SecTrustCreateWithCertificates(certificate, policies, &evaluation) == errSecSuccess,
              let evaluation, SecTrustSetNetworkFetchAllowed(evaluation, false) == errSecSuccess
        else { return "unknown" }
        return SecTrustEvaluateWithError(evaluation, nil) ? "trusted" : "untrusted"
    }

    static func proveAccess(_ identity: SecIdentity, _ certificate: SecCertificate) throws {
        var privateKey: SecKey?
        let status = SecIdentityCopyPrivateKey(identity, &privateKey)
        if status == errSecItemNotFound { throw NativeFailure.noPrivateKey }
        try NativeFailure.check(status)
        guard let privateKey, let publicKey = SecCertificateCopyKey(certificate) else { throw NativeFailure.noPrivateKey }
        // A key handle alone does not establish access under the key's ACL.
        // No callers can supply data to sign, or retrieve the challenge or signature.
        let algorithms: [SecKeyAlgorithm] = [.rsaSignatureMessagePKCS1v15SHA256, .ecdsaSignatureMessageX962SHA256]
        guard let algorithm = algorithms.first(where: { SecKeyIsAlgorithmSupported(privateKey, .sign, $0) })
        else { throw NativeFailure.unavailable }
        var nonce = [UInt8](repeating: 0, count: 32)
        try NativeFailure.check(SecRandomCopyBytes(kSecRandomDefault, nonce.count, &nonce))
        let challenge = (Data("Facturamas · Comprobación local de clave · ".utf8) + nonce) as CFData
        var error: Unmanaged<CFError>?
        guard let signature = SecKeyCreateSignature(privateKey, algorithm, challenge, &error) else {
            if let cause = error?.takeRetainedValue(), CFErrorGetCode(cause) == errSecUserCanceled {
                throw NativeFailure.cancelled
            }
            throw NativeFailure.denied
        }
        guard SecKeyVerifySignature(publicKey, algorithm, challenge, signature, nil) else { throw NativeFailure.denied }
    }
}
