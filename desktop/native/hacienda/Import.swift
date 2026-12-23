import Foundation
import Security

enum IdentityImport {
    // Read the user's choice once. The bytes confirmed are the bytes imported.
    static func read(_ url: URL) throws -> Data {
        guard url.isFileURL, ["p12", "pfx"].contains(url.pathExtension.lowercased()) else {
            throw NativeFailure.invalidFile
        }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let fd = url.withUnsafeFileSystemRepresentation { name in
            name.map { open($0, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK) } ?? -1
        }
        guard fd >= 0 else { throw NativeFailure.denied }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var attributes = stat()
        let maxBytes = 8 * 1024 * 1024
        guard fstat(fd, &attributes) == 0, attributes.st_mode & S_IFMT == S_IFREG,
              attributes.st_size > 0, attributes.st_size <= maxBytes,
              let file = try? handle.read(upToCount: maxBytes + 1), file.count == attributes.st_size
        else { throw NativeFailure.invalidFile }
        return file
    }

    @available(macOS 15, *)
    static func inMemory(_ file: Data, password: String) throws -> SecIdentity {
        // Without kSecImportToMemoryOnly this API writes immediately on macOS.
        let options: [CFString: Any] = [kSecImportExportPassphrase: password, kSecImportToMemoryOnly: true]
        var items: CFArray?
        try NativeFailure.check(SecPKCS12Import(file as CFData, options as CFDictionary, &items), readingFile: true)
        guard let entries = items as? [[String: AnyObject]] else { throw NativeFailure.invalidFile }
        let identities = entries.compactMap { $0[kSecImportItemIdentity as String] }
        guard let identity = identities.first, CFGetTypeID(identity) == SecIdentityGetTypeID() else {
            throw NativeFailure.noPrivateKey
        }
        guard identities.count == 1 else { throw NativeFailure.ambiguous }
        return identity as! SecIdentity
    }

    static func preview(_ file: Data, password: String) throws -> SecCertificate {
        guard !password.isEmpty else { throw NativeFailure.wrongPassword }
        if #available(macOS 15, *) {
            return try Keychain.certificate(inMemory(file, password: password))
        }

        // Sonoma lacks kSecImportToMemoryOnly. With no destination keychain,
        // SecItemImport can return only the certificates, even for an identity.
        var items: CFArray?
        var params = SecItemImportExportKeyParameters()
        params.version = UInt32(SEC_KEY_IMPORT_EXPORT_PARAMS_VERSION)
        let secret = password as CFString
        params.passphrase = Unmanaged.passUnretained(secret)
        var format = SecExternalFormat.formatPKCS12
        let code = withExtendedLifetime(secret) {
            SecItemImport(file as CFData, nil, &format, nil, [], &params, nil, &items)
        }
        try NativeFailure.check(code, readingFile: true)
        guard format == .formatPKCS12, let entries = items as? [AnyObject] else { throw NativeFailure.invalidFile }
        var certificates: [SecCertificate] = []
        for entry in entries {
            if CFGetTypeID(entry) == SecIdentityGetTypeID() {
                certificates.append(try Keychain.certificate(entry as! SecIdentity))
            } else if CFGetTypeID(entry) == SecCertificateGetTypeID() {
                certificates.append(entry as! SecCertificate)
            } else { throw NativeFailure.ambiguous }
        }
        guard !certificates.isEmpty else { throw NativeFailure.invalidFile }
        let leaves = certificates.filter { candidate in
            guard let name = SecCertificateCopyNormalizedSubjectSequence(candidate) else { return false }
            return !certificates.contains {
                $0 !== candidate && SecCertificateCopyNormalizedIssuerSequence($0) == name
            }
        }
        guard leaves.count == 1 else { throw NativeFailure.ambiguous }
        return leaves[0]
    }

    static func install(_ file: Data, password: String, previewed: SecCertificate) throws -> SecCertificate {
        var items: CFArray?
        let options: [CFString: Any] = [kSecImportExportPassphrase: password]
        let code = SecPKCS12Import(file as CFData, options as CFDictionary, &items)
        if code == errSecDuplicateItem {
            // Sonoma can preview only a certificate. An existing item does
            // not prove that the selected file also contained its key.
            if #unavailable(macOS 15) { throw NativeFailure.duplicate }
        } else {
            try NativeFailure.check(code)
            guard let entries = items as? [[String: AnyObject]],
                  entries.contains(where: { $0[kSecImportItemIdentity as String] != nil })
            else { throw NativeFailure.noPrivateKey }
        }
        // Never pick the first identity or replace a key. Resolve exactly the
        // certificate shown, including when it was already in the keychain.
        let expected = LocalReference.digest(previewed)
        let matching = try Keychain.choices().filter { LocalReference.digest($0) == expected }
        guard let stored = matching.first else { throw NativeFailure.notFound }
        guard matching.count == 1 else { throw NativeFailure.ambiguous }
        return stored
    }
}
