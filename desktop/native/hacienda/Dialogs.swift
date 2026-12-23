import AppKit
import UniformTypeIdentifiers
import Security

@MainActor
enum Dialogs {
    static func activate() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.finishLaunching()
        app.activate()
    }

    static func choose(profile: String) throws -> SecCertificate {
        let choices = try Keychain.choices().compactMap { certificate -> (SecCertificate, String)? in
            guard let info = try? CertificateInfo(certificate, profile: profile) else { return nil }
            let name = String(info.holder.prefix(32))
            let company = info.represented.map { " · " + $0.prefix(25) } ?? ""
            let id = shortDigest(certificate)
            return (certificate, "\(name)\(company) · \(info.expiresAt.prefix(10)) · \(id)")
        }
        guard !choices.isEmpty else { throw NativeFailure.notFound }

        let alert = NSAlert()
        alert.messageText = "Facturamas · Selecciona una identidad del Llavero"
        alert.informativeText = "Comprueba el titular, la caducidad y los primeros dígitos de la huella SHA-256. Podrás revisar la selección antes de vincularla."
        let popup = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 530, height: 28), pullsDown: false)
        popup.addItem(withTitle: "Elige un certificado con clave privada")
        for (index, choice) in choices.enumerated() {
            popup.addItem(withTitle: "\(index + 1). \(choice.1)")
        }
        popup.selectItem(at: 0)
        alert.accessoryView = popup
        alert.addButton(withTitle: "Continuar")
        alert.addButton(withTitle: "Cancelar")
        guard alert.runModal() == .alertFirstButtonReturn, choices.indices.contains(popup.indexOfSelectedItem - 1)
        else { throw NativeFailure.cancelled }
        return choices[popup.indexOfSelectedItem - 1].0
    }

    static func chooseFile() throws -> URL {
        let panel = NSOpenPanel()
        panel.title = "Facturamas · Importar un certificado"
        panel.message = "Selecciona un archivo .p12 o .pfx protegido por contraseña. Se abrirá en este Mac y se pedirá permiso antes de importarlo al Llavero."
        panel.prompt = "Abrir"
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowedContentTypes = ["p12", "pfx"].compactMap { UTType(filenameExtension: $0) }
        guard panel.runModal() == .OK, let url = panel.url else { throw NativeFailure.cancelled }
        return url
    }

    static func password() throws -> String {
        let alert = NSAlert()
        alert.messageText = "Facturamas · Contraseña del certificado"
        alert.informativeText = "Introduce la contraseña de exportación del archivo para ver la identidad. Facturamas no guardará la contraseña."
        let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 310, height: 26))
        field.placeholderString = "Contraseña del archivo .p12 o .pfx"
        field.setAccessibilityLabel("Contraseña del certificado")
        alert.accessoryView = field
        alert.addButton(withTitle: "Comprobar archivo")
        alert.addButton(withTitle: "Cancelar")
        alert.window.initialFirstResponder = field
        defer { field.stringValue = "" }
        guard alert.runModal() == .alertFirstButtonReturn else { throw NativeFailure.cancelled }
        return field.stringValue
    }

    private static func shortDigest(_ certificate: SecCertificate) -> String {
        LocalReference.digest(certificate).prefix(6).map { String(format: "%02X", $0) }.joined()
    }

    static func confirm(_ certificate: SecCertificate, profile: String, importing: Bool) throws {
        let info = try CertificateInfo(certificate, profile: profile)
        let alert = NSAlert()
        alert.messageText = importing ? "¿Importar esta identidad al Llavero y vincularla?" : "¿Vincular esta identidad a Facturamas?"
        var details = [
            "Perfil · \(CertificateInfo.nif(profile).map(CertificateInfo.mask) ?? "NIF sin identificar")",
            "Titular · \(info.holder) \(info.taxId ?? "")",
        ]
        if let entity = info.represented {
            details.append("Entidad · \(entity) \(info.representedTaxId ?? "")")
        }
        details.append("Emisor · \(info.issuer)")
        details.append("Caducidad · \(info.expiresAt.prefix(10)) UTC")
        details.append("Inicio de la huella SHA-256 · \(shortDigest(certificate))")
        if info.status == "expired" { details.append("El certificado está caducado.") }
        if info.status == "notYetValid" { details.append("El certificado aún no es válido.") }
        if info.match == "mismatch" { details.append("El NIF del perfil no coincide.") }
        if info.match == "unknown" { details.append("No se pudo contrastar el NIF del perfil.") }
        details.append("\nLa representación ante Hacienda debe comprobarse por separado.")
        if importing {
            details.append("macOS añadirá la identidad con su clave privada y los certificados de la cadena al Llavero local. Permanecerán allí si desvinculas el perfil.")
            if #unavailable(macOS 15) {
                details.append("En macOS 14 solo se puede confirmar la presencia de la clave al importar. Si falta, puede quedar el certificado público en el Llavero sin vincular.")
            }
        }
        alert.informativeText = details.joined(separator: "\n")
        // Require an explicit action, even if Return was held on the previous dialog.
        alert.addButton(withTitle: "Cancelar")
        alert.addButton(withTitle: importing ? "Importar y vincular" : "Vincular")
        guard alert.runModal() == .alertSecondButtonReturn else { throw NativeFailure.cancelled }
    }
}
