import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// One-shot tasks stay independent of the conversation process.
private struct Request: Decodable {
    enum Task: String, Decodable { case status, route, chat, draft, amend, query, concepts, expense, rewrite, reminder }
    let task: Task
    let prompt: String?
}

private func unavailable(_ task: Request.Task, _ reason: String) -> Reply {
    task == .status ? ["available": false, "reason": reason] : ["error": reason]
}

@main
private struct Assistant {
    static func main() async {
        if CommandLine.arguments.dropFirst().first == "--session" {
            await runConversation()
            return
        }
        let reply = await process()
        if let data = try? JSONSerialization.data(withJSONObject: reply), data.count <= AssistantLimits.replyBytes {
            FileHandle.standardOutput.write(data)
        } else {
            print(#"{"error":"La respuesta del asistente no es válida."}"#)
        }
    }

    private static func process() async -> Reply {
        // Allow one 6 MiB receipt in base64 plus the JSON envelope.
        let limit = AssistantLimits.receiptBase64Bytes + 128
        var input = Data()
        while input.count <= limit {
            let chunk = FileHandle.standardInput.readData(ofLength: min(65_536, limit + 1 - input.count))
            if chunk.isEmpty { break }
            input.append(chunk)
        }
        guard input.count <= limit,
              let request = try? JSONDecoder().decode(Request.self, from: input)
        else { return ["error": "Petición del asistente no válida."] }
        let content = request.prompt ?? ""
        let prompt = request.task == .expense ? content : content.trimmingCharacters(in: .whitespacesAndNewlines)
        if request.task == .concepts && (prompt.isEmpty || content.utf16.count > 180) {
            return ["error": "Escribe un concepto de hasta 180 caracteres."]
        }
        if request.task != .status && request.task != .expense && (prompt.isEmpty || prompt.utf16.count > AssistantLimits.promptUTF16) {
            return ["error": "Escribe entre 1 y 4000 caracteres."]
        }

        #if canImport(FoundationModels)
        if #available(macOS 26, *) {
            let model = SystemLanguageModel.default
            if let reason = unavailableReason(model) { return unavailable(request.task, reason) }
            do {
                switch request.task {
                case .status: return ["available": true]
                case .route: return try await route(prompt, model: model)
                case .chat: return try await chat(prompt, model: model)
                case .draft: return try await draft(prompt, model: model)
                case .amend: return try await amend(prompt, model: model)
                case .query: return try await query(prompt, model: model)
                case .rewrite, .reminder: return try await writing(prompt, reminder: request.task == .reminder, model: model)
                case .concepts: return try await concepts(prompt, model: model)
                case .expense: return try await expense(prompt, model: model)
                }
            } catch {
                if request.task == .expense { return ["error": "No se pudo interpretar el justificante. Revisa la imagen o introduce el gasto manualmente."] }
                // System errors can carry the prompt. Never expose them in logs or JSON.
                return ["error": "No se pudo interpretar el texto. Prueba con una frase más breve."]
            }
        }
        return unavailable(request.task, "Se necesita macOS 26 o posterior para Apple Intelligence.")
        #else
        return unavailable(request.task, "Compila con el SDK de macOS 26 o posterior para usar Apple Intelligence.")
        #endif
    }
}
