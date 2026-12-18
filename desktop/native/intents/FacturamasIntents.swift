import AppIntents
import AppKit
import ExtensionFoundation

@main
struct FacturamasIntents: AppIntentsExtension {}

// No user input crosses the URL boundary. Open only the app containing this extension.
private enum Destination: String {
    case assistant = "facturamas://assistant"
    case invoice = "facturamas://assistant/invoice"
    case budget = "facturamas://assistant/budget"
    case query = "facturamas://assistant/query"

    @MainActor
    func open() async throws {
        // Facturamas.app/Contents/Extensions/FacturamasIntents.appex
        let host = Bundle.main.bundleURL.deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        guard host.pathExtension == "app", Bundle(url: host)?.bundleIdentifier == "com.deepcom.facturamas",
              let link = URL(string: rawValue) else {
            throw CocoaError(.fileNoSuchFile)
        }
        _ = try await NSWorkspace.shared.open([link], withApplicationAt: host, configuration: .init())
    }
}

struct OpenAssistant: AppIntent {
    static var title: LocalizedStringResource { "Abrir asistente de facturación" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

    func perform() async throws -> some IntentResult {
        try await Destination.assistant.open()
        return .result()
    }
}

struct PrepareInvoice: AppIntent {
    static var title: LocalizedStringResource { "Abrir el asistente de facturas" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

    func perform() async throws -> some IntentResult {
        try await Destination.invoice.open()
        return .result()
    }
}

struct PrepareBudget: AppIntent {
    static var title: LocalizedStringResource { "Abrir el asistente de presupuestos" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

    func perform() async throws -> some IntentResult {
        try await Destination.budget.open()
        return .result()
    }
}

struct OpenQuery: AppIntent {
    static var title: LocalizedStringResource { "Abrir las consultas de facturación" }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

    func perform() async throws -> some IntentResult {
        try await Destination.query.open()
        return .result()
    }
}

struct FacturamasShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenAssistant(),
            phrases: ["Abre el asistente de \(.applicationName)"],
            shortTitle: "Abrir asistente",
            systemImageName: "sparkles"
        )
        AppShortcut(
            intent: PrepareInvoice(),
            phrases: ["Prepara una factura en \(.applicationName)"],
            shortTitle: "Preparar factura",
            systemImageName: "doc.text"
        )
        AppShortcut(
            intent: PrepareBudget(),
            phrases: ["Prepara un presupuesto en \(.applicationName)"],
            shortTitle: "Preparar presupuesto",
            systemImageName: "doc.badge.plus"
        )
        AppShortcut(
            intent: OpenQuery(),
            phrases: ["Abre las consultas de \(.applicationName)"],
            shortTitle: "Consultar facturas",
            systemImageName: "magnifyingglass"
        )
    }
}
