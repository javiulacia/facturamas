import Foundation
import Security

enum NativeFailure: String, Error {
    case invalidRequest, cancelled, denied, notFound, noPrivateKey, wrongPassword, invalidFile, ambiguous, duplicate, unavailable

    static func check(_ code: OSStatus, readingFile: Bool = false) throws {
        switch code {
        case errSecSuccess: return
        case errSecUserCanceled: throw cancelled
        case errSecAuthFailed: throw readingFile ? wrongPassword : denied
        case errSecPkcs12VerifyFailure, errSecPassphraseRequired: throw wrongPassword
        case errSecInteractionNotAllowed, errSecInteractionRequired, errSecNoAccessForItem: throw denied
        case errSecItemNotFound, errSecNoSuchKeychain, errSecInvalidItemRef: throw notFound
        case errSecMultiplePrivKeys: throw ambiguous
        default: throw readingFile ? invalidFile : unavailable
        }
    }
}

// Read only fields with known OIDs, never a string rendering of the entire DN.
struct CertificateInfo: Encodable {
    let holder: String
    let issuer: String
    let taxId: String?
    let represented: String?
    let representedTaxId: String?
    let expiresAt: String
    let status: String
    let match: String

    static func nif(_ text: String?) -> String? {
        guard var value = text?.uppercased() else { return nil }
        value = value.replacingOccurrences(of: #"[\s.\-]"#, with: "", options: .regularExpression)
        for prefix in ["VATES", "IDCES", "NIF", "ES"] where value.hasPrefix(prefix) {
            value.removeFirst(prefix.count)
            break
        }
        let pattern = #"^(?:[0-9]{8}[A-Z]|[A-Z][0-9]{7}[0-9A-Z])$"#
        return value.range(of: pattern, options: .regularExpression) == nil ? nil : value
    }

    static func mask(_ value: String) -> String { "*****" + value.suffix(4) }

    private static func label(_ value: String?, fallback: String) -> String {
        guard let value else { return fallback }
        // Some CAs put *both* NIFs in the common name. Also discard control,
        // bidi and formatting characters before removing potential identifiers.
        let cleaned = value.precomposedStringWithCompatibilityMapping
            .components(separatedBy: .controlCharacters).joined()
            .replacingOccurrences(of: #"\S+@\S+"#, with: "…", options: .regularExpression)
            .replacingOccurrences(of: #"(?i)[a-z]?(?:[.\s-]*[0-9]){7,}[.\s-]*[0-9a-z]?"#, with: " ••• ", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return cleaned.isEmpty ? fallback : String(cleaned.prefix(100))
    }

    init(subject: [String: String], authority: [String: String], start: Date, end: Date, profile: String, now: Date) {
        let common = subject["2.5.4.3"]
        let personal = [subject["2.5.4.42"], subject["2.5.4.4"]].compactMap { $0 }.joined(separator: " ")
        let personID = Self.nif(subject["2.5.4.5"])
        let orgID = Self.nif(subject["2.5.4.97"])
        let entity = orgID != nil && orgID != personID && (personID != nil || !personal.isEmpty)
        let holderID = personID ?? (entity ? nil : orgID)
        holder = Self.label(personal.isEmpty ? common : personal, fallback: "Titular sin identificar")
        issuer = Self.label(authority["2.5.4.3"] ?? authority["2.5.4.10"], fallback: "Emisor sin identificar")
        represented = entity ? Self.label(subject["2.5.4.10"], fallback: "Entidad sin nombre") : nil
        taxId = holderID.map(Self.mask)
        representedTaxId = entity ? orgID.map(Self.mask) : nil
        expiresAt = ISO8601DateFormatter().string(from: end)
        status = now < start ? "notYetValid" : now > end ? "expired" : "valid"
        if let comparison = Self.nif(profile), holderID != nil || orgID != nil {
            if comparison == holderID { match = "holder" }
            else if entity && comparison == orgID { match = "represented" }
            else { match = "mismatch" }
        } else {
            match = "unknown"
        }
    }

    init(_ certificate: SecCertificate, profile: String, now: Date = Date()) throws {
        let fields = [kSecOIDX509V1SubjectName, kSecOIDX509V1IssuerName,
                      kSecOIDX509V1ValidityNotBefore, kSecOIDX509V1ValidityNotAfter]
        guard let values = SecCertificateCopyValues(certificate, fields as CFArray, nil) as? [String: [String: Any]]
        else { throw NativeFailure.invalidFile }
        func value(_ oid: CFString) -> Any? { values[oid as String]?[kSecPropertyKeyValue as String] }
        func name(_ oid: CFString) -> [String: String] {
            var attributes: [String: String] = [:]
            for item in value(oid) as? [[String: Any]] ?? [] {
                guard let key = item[kSecPropertyKeyLabel as String] as? String,
                      let component = item[kSecPropertyKeyValue as String] as? String else { continue }
                // Do not infer identity from ambiguous repeated attributes.
                attributes[key] = attributes[key] == nil ? component : ""
            }
            return attributes
        }
        guard let before = value(kSecOIDX509V1ValidityNotBefore) as? NSNumber,
              let after = value(kSecOIDX509V1ValidityNotAfter) as? NSNumber,
              before.doubleValue <= after.doubleValue else { throw NativeFailure.invalidFile }
        self.init(subject: name(kSecOIDX509V1SubjectName), authority: name(kSecOIDX509V1IssuerName),
                  start: Date(timeIntervalSinceReferenceDate: before.doubleValue),
                  end: Date(timeIntervalSinceReferenceDate: after.doubleValue), profile: profile, now: now)
    }
}
