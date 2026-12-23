import Foundation
import Security

struct Request: Decodable {
    enum Operation: String, Decodable { case select, importFile = "import", inspect, check }
    let operation: Operation
    let taxId: String
    let reference: String?

    static func parse(_ data: Data) throws -> Request {
        guard data.count <= 10_240,
              let request = try? JSONDecoder().decode(Self.self, from: data),
              let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              request.taxId.utf16.count <= 100 else { throw NativeFailure.invalidRequest }
        let linked = request.operation == .inspect || request.operation == .check
        guard Set(fields.keys) == (linked ? ["operation", "taxId", "reference"] : ["operation", "taxId"]),
              linked == (request.reference != nil) else { throw NativeFailure.invalidRequest }
        return request
    }
}

struct Response: Encodable {
    let ok: Bool
    var error: String?
    var reference: String?
    var certificate: CertificateInfo?
    var trust: String?
    var revocation: String?

    static func report(_ operation: Request.Operation, certificate: CertificateInfo, reference: String,
                       evaluate: () -> String, prove: () throws -> Void) throws -> Response {
        var result = Response(ok: true, reference: reference, certificate: certificate)
        if operation == .check {
            let trust = evaluate()
            if certificate.status == "valid", trust == "trusted" { try prove() }
            result.trust = trust
            result.revocation = "unchecked"
        }
        return result
    }
}

@MainActor
enum Hacienda {
    static func run(_ request: Request) throws -> Response {
        let machine = try LocalReference.machine()
        let reference: LocalReference
        if let text = request.reference {
            reference = try LocalReference(text, machine: machine)
        } else {
            Dialogs.activate()
            let chosen: SecCertificate
            if request.operation == .importFile {
                var file = try IdentityImport.read(Dialogs.chooseFile())
                defer { file.resetBytes(in: 0..<file.count) }
                let password = try Dialogs.password()
                let preview = try IdentityImport.preview(file, password: password)
                try Dialogs.confirm(preview, profile: request.taxId, importing: true)
                chosen = try IdentityImport.install(file, password: password, previewed: preview)
            } else {
                chosen = try Dialogs.choose(profile: request.taxId)
                try Dialogs.confirm(chosen, profile: request.taxId, importing: false)
            }
            reference = try Keychain.reference(chosen)
        }
        let (certificate, identity) = try Keychain.resolve(reference)
        let info = try CertificateInfo(certificate, profile: request.taxId)
        return try Response.report(request.operation, certificate: info, reference: reference.encode(machine: machine),
                                   evaluate: { Keychain.evaluate(certificate) },
                                   prove: { try Keychain.proveAccess(identity, certificate) })
    }
}

#if !TESTING
@main
struct Program {
    @MainActor static func main() {
        let result: Response
        do {
            guard CommandLine.arguments.count == 1 else { throw NativeFailure.invalidRequest }
            var input = Data()
            while input.count <= 10_240 {
                let piece = FileHandle.standardInput.readData(ofLength: 10_241 - input.count)
                if piece.isEmpty { break }
                input.append(piece)
            }
            result = try Hacienda.run(Request.parse(input))
        } catch {
            // Neither OSStatus descriptions, errors, URLs nor passwords are IPC payloads.
            result = Response(ok: false, error: ((error as? NativeFailure) ?? .unavailable).rawValue)
        }
        if let data = try? JSONEncoder().encode(result), data.count <= 24_576 {
            FileHandle.standardOutput.write(data)
        } else {
            print(#"{"ok":false,"error":"unavailable"}"#)
        }
    }
}
#endif
