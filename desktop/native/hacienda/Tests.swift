#if TESTING
import Foundation
import Security

@main
struct Tests {
    static func fails(_ failure: NativeFailure, _ run: () throws -> Void) {
        do {
            try run()
            fatalError("Expected \(failure)")
        } catch { precondition(error as? NativeFailure == failure, "Unexpected error, expected \(failure)") }
    }

    static func main() throws {
        for input in [
            #"{"operation":"check","taxId":""}"#,
            #"{"operation":"select","taxId":"","reference":"x"}"#,
            #"{"operation":"import","taxId":"","password":"forbidden"}"#,
            #"{"operation":"import","taxId":"","file":"ignored"}"#,
            #"{"operation":"sign","taxId":"","reference":"abc"}"#,
        ] {
            fails(.invalidRequest) { _ = try Request.parse(Data(input.utf8)) }
        }
        let check = try Request.parse(Data(#"{"operation":"check","taxId":"","reference":"abc"}"#.utf8))
        precondition(check.operation == .check)
        fails(.cancelled) { try NativeFailure.check(errSecUserCanceled) }
        fails(.denied) { try NativeFailure.check(errSecAuthFailed) }
        fails(.denied) { try NativeFailure.check(errSecInteractionNotAllowed) }
        fails(.notFound) { try NativeFailure.check(errSecItemNotFound) }
        fails(.ambiguous) { try NativeFailure.check(errSecMultiplePrivKeys) }

        let file = try IdentityImport.read(URL(fileURLWithPath: "prueba.pfx"))
        let password = "solo-prueba"
        fails(.wrongPassword) { _ = try IdentityImport.preview(file, password: "") }
        fails(.wrongPassword) { _ = try IdentityImport.preview(file, password: "incorrecta") }
        fails(.invalidFile) { _ = try IdentityImport.preview(Data("not a p12".utf8), password: password) }
        fails(.invalidFile) { _ = try IdentityImport.read(URL(fileURLWithPath: "other.der")) }
        let cert = try IdentityImport.preview(file, password: password)
        let otherData = try Data(contentsOf: URL(fileURLWithPath: "other.der"))
        guard let other = SecCertificateCreateWithData(nil, otherData as CFData) else { fatalError() }
        if #available(macOS 15, *) {
            let publicOnly = try IdentityImport.read(URL(fileURLWithPath: "sin-clave.p12"))
            fails(.noPrivateKey) { _ = try IdentityImport.preview(publicOnly, password: password) }
            let identity = try IdentityImport.inMemory(file, password: password)
            try Keychain.proveAccess(identity, cert)
            fails(.denied) { try Keychain.proveAccess(identity, other) }
        }

        let personalID = "00000000T"
        let companyID = "B00000000"
        let info = try CertificateInfo(cert, profile: "ES" + companyID)
        precondition(info.status == "valid" && info.match == "represented")
        precondition(info.taxId == "*****000T" && info.representedTaxId == "*****0000")
        precondition(info.holder == "Prueba Ficticia" && info.represented == "Estudio Ficticio SL")
        let holder = try CertificateInfo(cert, profile: personalID)
        let wrong = try CertificateInfo(cert, profile: "B00000001")
        let unknown = try CertificateInfo(cert, profile: "")
        precondition(holder.match == "holder" && wrong.match == "mismatch" && unknown.match == "unknown")
        let expired = try CertificateInfo(cert, profile: personalID, now: Date().addingTimeInterval(172_800))
        let future = try CertificateInfo(cert, profile: personalID, now: Date().addingTimeInterval(-172_800))
        precondition(expired.status == "expired" && future.status == "notYetValid")
        let json = String(decoding: try JSONEncoder().encode(info), as: UTF8.self)
        precondition(!json.contains(personalID) && !json.contains(companyID) && !json.contains(password))

        let reference = LocalReference(persistent: Data("fake-local-ref".utf8), certificate: cert)
        let encoded = try reference.encode(machine: "synthetic-1")
        let restored = try LocalReference(encoded, machine: "synthetic-1")
        try restored.verify(cert)
        fails(.notFound) { _ = try LocalReference(encoded, machine: "synthetic-2") }
        fails(.notFound) { _ = try LocalReference("!!!", machine: "synthetic-1") }
        fails(.notFound) { try restored.verify(other) }

        for operation in [Request.Operation.select, .importFile, .inspect] {
            let out = try Response.report(operation, certificate: info, reference: encoded,
                                          evaluate: { fatalError() }, prove: { fatalError() })
            precondition(out.ok && out.trust == nil && out.revocation == nil)
        }
        for item in [expired, future] {
            _ = try Response.report(.check, certificate: item, reference: encoded,
                                    evaluate: { "trusted" }, prove: { fatalError() })
        }
        let rejected = try Response.report(.check, certificate: info, reference: encoded,
                                           evaluate: { "untrusted" }, prove: { fatalError() })
        precondition(rejected.trust == "untrusted")
        fails(.denied) {
            _ = try Response.report(.check, certificate: info, reference: encoded,
                                    evaluate: { "trusted" }, prove: { throw NativeFailure.denied })
        }
        var proofs = 0
        let accepted = try Response.report(.check, certificate: info, reference: encoded,
                                           evaluate: { "trusted" }, prove: { proofs += 1 })
        precondition(proofs == 1 && accepted.trust == "trusted" && accepted.revocation == "unchecked")
        print("OK Hacienda · PKCS#12 sintético, clave en memoria, fechas, NIF, referencia local, permisos y comprobaciones")
    }
}
#endif
