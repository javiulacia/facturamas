import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

struct Turn: Decodable {
    let id: String
    let prompt: String
    let focus: String?
    let history: [Exchange]?
    let context: Work?
}

// Only allow the UI's fixed categories. Never accept names, amounts, account
// identifiers or tool output as instructions.
struct Work: Decodable {
    enum Document: String, Decodable { case invoices, budgets, schedules = "invoice-schedules" }
    enum Field: String, Decodable { case cliente, concepto, horas, precio }
    enum Customer: String, Decodable { case unverified, selected }
    enum Search: String, Decodable { case none, one, many }
    enum Task: String, Decodable {
        case draft, sales, quarter, customers, bank, expense, budgets, finance

        var label: String {
            switch self {
            case .finance: return "análisis financiero"
            case .draft: return "borrador"
            case .sales: return "ventas"
            case .quarter: return "libros del trimestre"
            case .customers: return "búsqueda de cliente"
            case .bank: return "banco"
            case .expense: return "gastos"
            case .budgets: return "lista de presupuestos"
            }
        }
    }
    let draft: Document?
    let missing: [Field]?
    let customer: Customer?
    let search: Search?
    let tasks: [Task]?
    let active: Task?
    let finance: String?
    enum Pending: String, Decodable { case question, task, customer }
    let pending: Pending?

    var description: String {
        var items: [String] = []
        switch draft {
        case .budgets: items.append("Borrador de presupuesto.")
        case .invoices: items.append("Borrador de factura.")
        case .schedules: items.append("Borrador de programación.")
        case nil: break
        }
        if let missing, !missing.isEmpty {
            items.append("Pendiente: " + missing.prefix(4).map(\.rawValue).joined(separator: ", ") + ".")
        }
        if let customer {
            items.append(customer == .selected ? "Cliente seleccionado." : "Cliente sin verificar.")
        }
        if let search {
            switch search {
            case .none: items.append("Búsqueda anterior de cliente sin resultados.")
            case .one: items.append("Se ha encontrado un cliente.")
            case .many: items.append("Hay varios clientes coincidentes.")
            }
        }
        if let tasks, !tasks.isEmpty {
            items.append("Tareas disponibles: " + tasks.prefix(8).map(\.label).joined(separator: ", ") + ".")
            if let active, tasks.contains(active) { items.append("Tarea activa: " + active.label + ".") }
        }
        switch pending {
        case .task: items.append("El usuario debe elegir una de las tareas para retomarla.")
        case .question: items.append("Hay una pregunta pendiente de respuesta.")
        case .customer: items.append("El cambio de cliente requiere confirmación en pantalla.")
        case nil: break
        }
        return items.joined(separator: " ")
    }
}

struct Exchange: Decodable, Equatable {
    let user: String
    let assistant: String
}

private func emit(_ event: Reply) {
    guard var data = try? JSONSerialization.data(withJSONObject: event), data.count <= AssistantLimits.replyBytes else { return }
    data.append(10)
    FileHandle.standardOutput.write(data)
}

// One worker per open conversation. The parent closes stdin or terminates this
// process to revoke access. No files, local API credentials or network clients.
func runConversation() async {
    #if canImport(FoundationModels)
    if #available(macOS 26, *) {
        let model = SystemLanguageModel.default
        var dialogue: Dialogue?
        await readTurns { turn in
            if let reason = unavailableReason(model) {
                dialogue = nil
                return ["error": reason]
            }
            let active = dialogue ?? Dialogue(model: model, history: turn.history ?? [])
            dialogue = active
            return await active.reply(to: turn)
        }
        return
    }
    #endif
    await readTurns { _ in ["error": "Se necesita Apple Intelligence disponible en español en macOS 26 o posterior."] }
}

private func readTurns(_ reply: (Turn) async -> Reply) async {
    let maximumLineBytes = 65_536
    let stdin = FileHandle.standardInput
    var buffer = Data()
    while true {
        let chunk = stdin.availableData
        if chunk.isEmpty { return }
        buffer.append(chunk)
        while let end = buffer.firstIndex(of: 10) {
            guard buffer.distance(from: buffer.startIndex, to: end) <= maximumLineBytes,
                  let turn = try? JSONDecoder().decode(Turn.self, from: buffer[..<end]),
                  !turn.id.isEmpty, turn.id.utf8.count <= 128 else { return }
            buffer.removeSubrange(...end)
            let prompt = turn.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !prompt.isEmpty, turn.prompt.utf16.count <= AssistantLimits.promptUTF16 else {
                emit(["id": turn.id, "result": ["error": "Escribe entre 1 y 4000 caracteres."]])
                continue
            }
            let result = await reply(turn)
            emit(["id": turn.id, "result": result])
        }
        if buffer.count > maximumLineBytes { return }
    }
}

#if canImport(FoundationModels)
@available(macOS 26, *)
final class Dialogue {
    private static let instructions = """
    Eres el asistente de Facturamas para Mac. Responde en español natural de tú, en una a tres frases breves.
    Responde al último mensaje. Usa turnos previos solo para entender referencias. A un saludo responde brevemente.
    Si falta contexto, pregunta una sola cosa. Explica las dudas de uso basándote en la guía.
    En caso de duda pregunta por la tarea actual. Habla de cobros solo si lo pide el usuario.
    No ves el perfil ni documentos. Nunca inventes importes ni confirmes operaciones. No solicites credenciales.
    No hagas cálculos ni recomendaciones fiscales. Si no conoces una función de la app, pide aclaración.
    Guía de Facturamas:
    En Clientes, Nuevo cliente abre la ficha. En Nueva factura se elige el cliente, conceptos, cantidades y precios.
    Una factura documenta una operación realizada. Un presupuesto ofrece un trabajo al cliente.
    Para descargar las facturas de un cliente en ZIP, filtra Facturas por ese cliente y pulsa Descargar todas.
    En Resumen se ven ventas por trimestre y moneda. En Cobros y pagos se revisan pagos parciales.
    En Configuración → Copias de seguridad puedes descargar una copia del perfil o programar copias en iCloud Drive.
    ⌘T abre otra pestaña, ⌘B pliega la barra lateral y ⌘K busca una vista.
    Puedes proponer borradores de facturas, presupuestos y programaciones. El usuario revisa y guarda en el formulario.
    """
    let model: SystemLanguageModel
    private var session: LanguageModelSession?
    private var history: [Exchange]
    private var turns = 0
    private static let retainedExchanges = 4
    private static let transcriptUTF16 = 4_000
    private var transcriptLimit = Dialogue.transcriptUTF16
    private var sessionState = ""
    private static let refreshAfter = 6
    private(set) var lastMode: String?

    init(model: SystemLanguageModel, history: [Exchange]) {
        self.model = model
        self.history = Array(history.suffix(Self.retainedExchanges))
    }

    // Keep complete exchanges only. Rebuilding the transcript and pruning
    // the local history use the same bounds, including after a worker restart.
    func restored(instructions: String = Dialogue.instructions) -> LanguageModelSession {
        var entries: [Transcript.Entry] = []
        var remaining = transcriptLimit
        for pair in history.reversed() {
            remaining -= pair.user.utf16.count + pair.assistant.utf16.count
            if remaining < 0 { break }
            entries.insert(contentsOf: [
                .prompt(.init(segments: [.text(.init(content: pair.user))])),
                .response(.init(assetIDs: [], segments: [.text(.init(content: pair.assistant))])),
            ], at: 0)
        }
        entries.insert(.instructions(.init(segments: [.text(.init(content: instructions))], toolDefinitions: [])), at: 0)
        return LanguageModelSession(model: model, transcript: Transcript(entries: entries))
    }

    func recap(_ work: Work?) async -> Reply {
        var result: Reply = ["mode": "recap"]
        guard let work, !work.description.isEmpty, work.missing?.isEmpty != true else { return result }
        let summary = LanguageModelSession(model: model, instructions: """
            Retoma el hilo con el usuario de Facturamas. Resume en una sola frase en español lo que estábamos preparando juntos y los datos pendientes. No hagas preguntas.
            Usa solo el estado proporcionado, sin inventar detalles ni confirmar acciones. No menciones datos de clientes ni importes.
            """)
        let status = work.draft == nil ? work : Work(draft: work.draft, missing: work.missing, customer: nil, search: nil,
            tasks: nil, active: nil, finance: nil, pending: nil)
        if let message = try? await summary.respond(to: status.description, options: GenerationOptions(temperature: 0, maximumResponseTokens: 96)),
           Self.safe(message.content) {
            result["text"] = message.content
        }
        return result
    }

    private func generate(_ turn: Turn) async throws -> Reply {
        if let pairs = turn.history, history != pairs {
            history = Array(pairs.suffix(Self.retainedExchanges))
            session = nil
        }
        let operation: String
        if let result = try await contextual(turn) {
            guard result["mode"] as? String == "chat" else { return result }
            operation = "chat"
        } else {
            operation = try await self.operation(turn)
        }
        if operation == "undo", let focus = turn.context?.draft?.rawValue ?? turn.focus ?? lastMode, ["invoices", "budgets"].contains(focus) {
            return ["mode": focus, "edit": "undo"]
        }
        let mode = operation
        guard Self.modes.contains(mode) else { return ["mode": "clarify"] }
        lastMode = mode
        if mode != "chat" && mode != "clarify" { return ["mode": mode] }
        let state = turn.context?.description ?? ""
        if session == nil || turns >= Self.refreshAfter || sessionState != state {
            sessionState = state
            session = restored(instructions: Self.instructions + (state.isEmpty ? "" : "\nEstado de trabajo: " + state))
            turns = 0
        }
        guard let session else { return ["mode": "clarify"] }
        let input = mode == "clarify"
            ? "Haz solo una pregunta breve para aclarar la intención. Si habla de cobrar un trabajo, pregunta si ya existe la factura o necesita hacer una. Mensaje del usuario: " + turn.prompt
            : turn.prompt
        let stream = session.streamResponse(to: input, options: GenerationOptions(temperature: 0, maximumResponseTokens: 192))
        var previous = ""
        var answer = ""
        for try await snapshot in stream {
            let text = snapshot.content
            answer = text
            guard let end = text.lastIndex(where: { ".!?".contains($0) }) else { continue }
            let complete = String(text[...end]).trimmingCharacters(in: .whitespacesAndNewlines)
            if complete != previous && (mode == "chat" || complete.hasSuffix("?")) && Self.safe(complete) {
                emit(["id": turn.id, "partial": complete])
                previous = complete
            }
        }
        turns += 1
        let text = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.safe(text), mode == "chat" || text.hasSuffix("?") else {
            self.session = nil
            return ["mode": "clarify"]
        }
        history = Array(history.suffix(Self.retainedExchanges - 1)) + [Exchange(user: turn.prompt, assistant: text)]
        return ["mode": mode, "text": text]
    }

    // Check whole sentences before publishing snapshots as well as the final text.
    private static func safe(_ text: String) -> Bool {
        guard !text.isEmpty, text.utf16.count <= AssistantLimits.answerUTF16 else { return false }
        let folded = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es_ES"))
        return !folded.contains(#/[\d€$£%]|\b(?:eur|euros?|dolares?|libras?|usd|centimos?)\b/#)
            && !folded.contains(#/\b(?:he|hemos|ha|han|ya|esta|estan|quedo|quedaron|fue|fueron)\s+(?:\w+\s+)?(?:cread|enviad|eliminad|guardad|modificad|anulad|borrad|pagad|cobrad|registrad|generad|emitid|actualizad)[oa]s?\b/#)
            && !folded.contains(#/\b(?:cree|envie|elimine|guarde|modifique|anule|borre|pague|cobre|registre|genere|emiti|actualice)\b/#)
    }

    func reply(to turn: Turn) async -> Reply {
        // A long prompt or a filled native session can exhaust the token
        // window. Retry with whole recent exchanges, then with task flags
        // alone. Do not clear the confirmed history for the next turn.
        defer { transcriptLimit = Self.transcriptUTF16 }
        for limit in [Self.transcriptUTF16, 1_000, 0] {
            transcriptLimit = limit
            do {
                return try await generate(turn)
            } catch LanguageModelSession.GenerationError.exceededContextWindowSize {
                session = nil
            } catch {
                break
            }
        }
        session = nil
        return ["error": "El modelo local no pudo completar la respuesta. Prueba con un mensaje más breve."]
    }
}
#endif
