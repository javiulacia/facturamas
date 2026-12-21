import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// JSON response shared by one-shot tasks and conversation turns.
typealias Reply = [String: Any]

// Keep the wire limits in sync with the Electron host. Prompt and answer
// lengths use JavaScript's UTF-16 units. Envelopes and binary data use bytes.
enum AssistantLimits {
    static let promptUTF16 = 4_000
    static let answerUTF16 = 1_600
    static let replyBytes = 32_768
    static let receiptBytes = 6 * 1024 * 1024
    static let receiptBase64Bytes = ((receiptBytes + 2) / 3) * 4
}

#if canImport(FoundationModels)
struct GeneratedText: Decodable { let text: String }

@available(macOS 26, *)
func unavailableReason(_ model: SystemLanguageModel) -> String? {
    switch model.availability {
    case .available:
        return model.supportsLocale(Locale(identifier: "es_ES"))
            ? nil : "El modelo de este Mac aún no admite español."
    case .unavailable(.appleIntelligenceNotEnabled):
        return "Activa Apple Intelligence en Ajustes del Sistema."
    case .unavailable(.deviceNotEligible):
        return "Este Mac no es compatible con Apple Intelligence."
    case .unavailable(.modelNotReady):
        return "El modelo local aún se está preparando. Vuelve a intentarlo más tarde."
    @unknown default:
        return "Apple Intelligence no está disponible en este Mac."
    }
}

@available(macOS 26, *)
func extract<T: Decodable>(
    _ prompt: String, model: SystemLanguageModel, instructions: String,
    schema: DynamicGenerationSchema, temperature: Double = 0
) async throws -> T {
    let session = LanguageModelSession(model: model, instructions: instructions)
    let result = try await session.respond(
        to: prompt, schema: GenerationSchema(root: schema, dependencies: []),
        options: GenerationOptions(temperature: temperature, maximumResponseTokens: 512)
    )
    return try JSONDecoder().decode(T.self, from: Data(result.content.jsonString.utf8))
}
#endif
