import Foundation

// Amounts come from the user's words, never from a generated number. Prices,
// quantities and deadlines are independently anchored, in any order.
enum DraftAmounts {
    private static let smallNumbers: [String: Double] = [
        "media": 0.5, "un": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4,
        "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9, "diez": 10,
        "once": 11, "doce": 12,
    ]

    private static func money(_ token: Substring) -> Double? {
        // Spanish grouped amounts (1.250 or 1.250,50) and ungrouped decimals.
        guard token.wholeMatch(of: #/(?:[0-9]{1,3}(?:\.[0-9]{3})+(?:,[0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)/#) != nil
        else { return nil }
        let grouped = token.contains(#/\.[0-9]{3}/#)
        let raw = grouped ? token.replacingOccurrences(of: ".", with: "") : String(token)
        return Double(raw.replacingOccurrences(of: ",", with: "."))
    }

    static func parse(_ prompt: String) -> [String: Any] {
        let text = prompt.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es_ES"))
            .replacing(#/\s+/#, with: " ")
        let oneLine = ["error": "He encontrado varias cantidades o tarifas. Describe una línea y añade las demás en el formulario."]
        let rateHelp = ["error": "Indica el precio por hora si incluyes horas, o solo el importe del servicio si es un precio cerrado."]
        if text.contains(#/\b(?:iva|impuestos) incluidos?\b|\b(?:con|incluye|incluido el) (?:el )?iva\b/#) {
            return ["error": "Indica la base sin IVA. El formulario aplicará los impuestos del perfil y podrás revisarlos."]
        }
        let hours = text.matches(of: #/\b([0-9]+(?:[.,][0-9]+)?|[a-z]+) *(?:horas?|hrs?|h)\b(?: y (media|cuarto)\b)?/#)
            .compactMap { match -> Double? in
                let token = String(match.1)
                guard let value = smallNumbers[token] ?? Double(token.replacingOccurrences(of: ",", with: ".")) else { return nil }
                let fraction = match.2 == "media" ? 0.5 : match.2 == "cuarto" ? 0.25 : 0
                return value + fraction
            }
        guard hours.count <= 1 else { return oneLine }
        guard !text.contains(#/(?:[−-] *|[0-9]:)[0-9]+(?:[.,][0-9]+)? *(?:horas?|hrs?|h)\b|\b[0-9]+ *(?:minutos?|min)\b|[0-9] *h[0-9]/#),
              hours.allSatisfy({ $0 > 0 && $0 <= 1e6 })
        else { return ["error": "Indica las horas como cantidad positiva, por ejemplo «1,5 horas»."] }

        let terms = text.matches(of: #/\b(?:vencimiento|vence|venza|pago|pagar|cobro|plazo|validez|valid[ao]|a) *:? (?:(?:a|de|en|durante|dentro de) )?([0-9]+) dias?\b/#)
        let deadline = terms.first.flatMap { Int($0.1) }
        guard terms.isEmpty || (terms.count == 1 && (deadline ?? Int.max) <= 3650)
        else { return ["error": "Indica un único plazo de pago o validez de hasta 3650 días."] }

        var price: Double?
        var fixed = false
        for match in text.matches(of: #/[+−-]?[0-9]+(?:[.,][0-9]+)*/#) {
            let before = text[..<match.range.lowerBound].suffix(48)
            let after = text[match.range.upperBound...]
            let currency = after.prefixMatch(of: #/^ *(?:[€$£]|(?:euros?|eur|usd|gbp|dolares?|libras?|chf|jpy|cad|mxn|ars|cny|brl|aud|cop)\b)/#)
            let unit = after.dropFirst(currency?.output.count ?? 0)
            let hourly = unit.contains(#/^ *(?:\/ *|(?:por|la|cada|a la) )(?:h|horas?)\b/#) ||
                before.contains(#/\b(?:tarifa|precio|coste) por hora(?: de| es de)? *:? *$/#)
            let label = before.contains(#/\b(?:importe|precio(?: fijo)?|cuota|tarifa)(?: de| es de)? *:? *$/#)
            let at = before.contains(#/\ba *$/#)
            let bareRate = at && !hours.isEmpty && after.contains(#/^(?:$|[.,;!?]| (?:con|y|mas|sin|para)\b)/#)
            // Bare amounts are common in dictation. Only accept them with a
            // price cue, never a year, invoice reference, duration or percentage.
            let fee = hours.isEmpty && before.contains(#/\b(?:por|factura de|facturame|facturale|presupuesto de|cobrale) *$/#)
                && after.contains(#/^(?:$|[.,;!?](?:\s|$)| (?:a|por|para|con|y|mas|sin|en concepto de)\b)/#)
                && !match.output.contains(#/^(?:19|20)[0-9]{2}$/#)
            guard currency != nil || hourly || label || bareRate || fee else { continue }
            guard price == nil else { return oneLine }
            guard let value = money(match.output), value <= 1e9, !before.contains(#/[−-] *$|[0-9] $/#)
            else { return ["error": "Revisa el importe. Utiliza un precio positivo con hasta dos decimales."] }
            if !hourly {
                if unit.contains(#/^ *(?:\/ *|(?:por|al|el) )(?:dias?|jornadas?)\b/#) {
                    return ["error": "Para una tarifa diaria, selecciona Días en el formulario y añade el precio por día."]
                }
                if hours.isEmpty {
                    guard !text.contains(#/\b(?:horas?|hrs?)\b|[0-9] *h\b/#) else { return rateHelp }
                    fixed = true
                } else if !at {
                    return rateHelp
                }
            }
            price = value
        }
        return ["horas": hours.first as Any, "precioHora": price as Any, "precioFijo": fixed,
                "vencimientoDias": deadline as Any]
    }
}
