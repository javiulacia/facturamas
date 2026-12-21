#if canImport(FoundationModels)
import Foundation
import FoundationModels
import NaturalLanguage

@available(macOS 26, *)
extension Dialogue {
    // A refinement may prepend a common noun to a company name. Keep a
    // contiguous nominal prefix in that case, never verbs or prepositions.
    private func expanded(_ range: Range<String.Index>, in prompt: String) -> String {
        let tagger = NLTagger(tagSchemes: [.lexicalClass])
        tagger.string = prompt
        let full = prompt.startIndex..<prompt.endIndex
        tagger.setLanguage(.spanish, range: full)
        var prefix: String.Index?
        var start = range.lowerBound
        tagger.enumerateTags(in: full, unit: .word, scheme: .lexicalClass, options: [.omitWhitespace]) { tag, word in
            guard word.lowerBound < range.upperBound else { return false }
            if word.upperBound <= range.lowerBound {
                if tag == .noun || tag == .adjective {
                    prefix = prefix ?? word.lowerBound
                } else {
                    prefix = nil
                }
                return true
            }
            // The model can also return the preposition introducing a filter.
            // Remove leading connectors only, preserving those inside names.
            if tag == .preposition || tag == .conjunction {
                prefix = nil
                start = word.upperBound
                return true
            }
            return false
        }
        return String(prompt[(prefix ?? start)..<range.upperBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func customerRequest(_ turn: Turn) async throws -> Reply? {
        let work = turn.context
        // Extract only from this message. A previous customer name could
        // otherwise be silently re-used in place of a more specific search.
        struct Client: Decodable { let term: String; let intent: String }
        let client: Client = try await extract(turn.prompt, model: model, instructions: """
            Analiza la solicitud recibida en el buscador de clientes. Si se solicita buscar y además poner o completar un nombre, el objetivo final es completar.
            Identifica el nombre de la empresa o persona, incluso cuando es una pregunta corta. Mantén todas las palabras iniciales que forman parte de la razón social como grupo, talleres o suministros aunque estén en minúsculas. Omite las preposiciones iniciales, instrucciones y signos de pregunta.
            Si se refiere a un destinatario anterior sin proponer otro texto de búsqueda, term es la cadena vacía.
            """, schema: .init(name: "Busqueda", properties: [
                .init(name: "intent", description: "completar cuando pide usar, poner un nombre o asignar, incluso si hay que buscar primero. consultar cuando solo se busca.", schema: .init(name: "Objetivo", anyOf: ["completar", "consultar"])),
                .init(name: "term", description: "Nombre literal completo de la empresa o persona, desde la primera palabra del nombre. Vacío si no aparece.", schema: .init(type: String.self)),
            ]))
        let followUp = work?.search != nil && (work?.active == nil || work?.active == .customers)
        let term: String
        if followUp, client.term.isEmpty, client.intent == "consultar" {
            struct Filter: Decodable { let action: String; let filter: String }
            let update: Filter = try await extract(turn.prompt, model: model, instructions: """
                Se estaba buscando una ficha. Analiza el último mensaje del usuario.
                recordar: pregunta por la conversación o la tarea pendiente.
                filtrar: propone probar otros términos de búsqueda.
                otro: no propone filtro ni pregunta por el contexto.
                En filtrar, copia el complemento nominal íntegro sin preposiciones ni verbos, sin resumir nada. Incluye todos los sustantivos y sus complementos. No elimines la primera palabra del grupo nominal.
                """, schema: .init(name: "Cambio", properties: [
                    .init(name: "action", schema: .init(name: "Accion", anyOf: ["recordar", "filtrar", "otro"])),
                    .init(name: "filter", description: "Todas las palabras del nuevo filtro, en orden y sin puntuación final", schema: .init(type: String.self)),
                ]))
            if update.action == "recordar" { return await recap(work) }
            term = (update.action == "filtrar" ? update.filter : client.term).trimmingCharacters(in: .whitespacesAndNewlines)
        } else {
            term = client.term.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let literal: String
        if term.isEmpty, client.intent == "completar", work?.search != nil || work?.customer != nil {
            literal = ""
        } else if term.count >= 2, term.utf16.count <= 250,
                  let range = turn.prompt.range(of: term, options: [.caseInsensitive, .diacriticInsensitive]),
                  turn.prompt[..<range.lowerBound].last?.isLetter != true,
                  turn.prompt[range.upperBound...].first?.isLetter != true {
            literal = followUp ? expanded(range, in: turn.prompt) : String(turn.prompt[range])
            guard literal.count >= 2, literal.utf16.count <= 250 else { return ["mode": "clarify"] }
        } else { return nil }
        var assign = false
        if client.intent == "completar", work?.draft != nil {
            // Search and assignment are different operations. Require a second
            // positive classification before asking the UI to bind an identity.
            struct Assignment: Decodable { let action: String }
            let edit: Assignment = try await extract(turn.prompt, model: model, instructions: """
                Distingue buscar una ficha de usarla en una propuesta.
                consultar: solo localizar, buscar, ver o cambiar el filtro de búsqueda de una empresa.
                aplicar: pide explícitamente poner el nombre correcto, completar la identidad o elegir como destinatario.
                Buscar no implica cambiar el destinatario. Si pide ambas acciones elige aplicar.
                """, schema: .init(name: "Asignar", properties: [
                    .init(name: "action", schema: .init(name: "Accion", anyOf: ["consultar", "aplicar"]))
                ]))
            assign = edit.action == "aplicar"
        }
        return ["mode": "customer", "term": literal, "assign": assign]
    }
}
#endif
