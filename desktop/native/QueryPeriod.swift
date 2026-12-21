#if canImport(FoundationModels)
import Foundation

// Keep relative periods symbolic. The UI resolves them on the Mac at query time.
func applyPeriod(_ input: String, to result: inout [String: Any]) -> String? {
    let unclear = "Indica un solo periodo. Puedes indicar un trimestre, un mes o un intervalo como «de enero a marzo de 2026»."
    let specific = "Consulta por mes, trimestre o año. Las fechas concretas no están admitidas."
    let months = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
                  "septiembre", "octubre", "noviembre", "diciembre"]
    var text = input.replacing(#/\bsetiembre\b/#, with: "septiembre")
    if text.contains(#/\b\d{1,4}[\/.-]\d{1,2}(?:[\/.-]\d{1,4})?\b/#) ||
        text.contains(#/\b\d{1,2} (?:de )?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/#) {
        return specific
    }
    let quarter = #/\b(?:(primer(?:o)?|segundo|tercer(?:o)?|cuarto|[1-4](?:º|o|er)?) trimestre|([1-4])\s*t|[tq]\s*([1-4]))\b/#
    let quarters = text.matches(of: quarter)
    guard quarters.count <= 1 else { return unclear }
    if let match = quarters.first {
        let ordinal = String(match.0)
        if let n = ordinal.first(where: { $0.isNumber })?.wholeNumberValue {
            result["trimestre"] = n
        } else {
            guard let index = ["primer", "segundo", "tercer", "cuarto"].firstIndex(where: { ordinal.hasPrefix($0) })
            else { return unclear }
            result["trimestre"] = index + 1
        }
        text = text.replacing(quarter, with: " ")
    }
    if text.contains(#/\b(?:primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa])\b/#) { return unclear }
    let monthMatches = text.matches(of: #/\b[a-z]+\b/#).compactMap { m in
        months.firstIndex(of: String(m.output)).map { ($0 + 1, m.range) }
    }
    let month = monthMatches.first?.0
    guard monthMatches.count <= 2, month == nil || quarters.isEmpty else { return unclear }
    if monthMatches.count == 2 {
        let (start, a) = monthMatches[0]
        let (end, b) = monthMatches[1]
        let between = text[..<a.lowerBound].hasSuffix("entre ")
        let join = text[a.upperBound..<b.lowerBound].trimmingCharacters(in: .whitespaces)
        guard start < end, between ? join == "y" : ["a", "hasta", "–", "-"].contains(join) else { return unclear }
        result["hastaMes"] = end
    } else if text.contains(#/\b(?:entre|desde|hasta)\b/#) { return unclear }
    let years = text.matches(of: #/\b(?:19|20)[0-9]{2}\b/#).compactMap { Int($0.output) }
    guard years.count <= 1 else { return unclear }
    text = text.replacing(#/\b(?:19|20)[0-9]{2}\b/#, with: " ")
    // Reject leftover numerals, e.g. invoice references, day ranges or an
    // unsupported amount. Never silently broaden the report to an entire year.
    if text.contains(#/\d|[<>%]|\b(?:ayer|hoy|manana|dias?|semanas?|proxim\w*|semestre\w*|meses|trimestres|anos|quincena\w*|bimestre\w*)\b/#) {
        return specific
    }
    let hasPart = month != nil || !quarters.isEmpty
    if month != nil { text = text.replacing(#/\bmes de\b/#, with: " ") }
    let units = text.matches(of: #/\b(?:mes|trimestre|ano)\b/#)
    let previous = text.contains(#/\b(?:pasado|anterior|ultimo)\b/#)
    let current = text.contains(#/\b(?:este|actual|corriente|curso)\b/#)
    let elapsed = text.contains(#/\b(?:lo que (?:va|llevamos)|llev[oa](?:mos)? (?:facturado|vendido)|acumulado)\b/#)
    var period = "all"
    guard units.count <= 1 else { return unclear }
    if let unit = units.first?.output {
        if unit == "ano", !years.isEmpty {
            guard !previous else { return unclear }
        } else {
            guard years.isEmpty, !hasPart || unit == "ano", previous || current || elapsed else { return unclear }
            switch unit {
            case "mes": period = previous ? "lastMonth" : elapsed ? "monthToDate" : "month"
            case "trimestre": period = previous ? "lastQuarter" : elapsed ? "quarterToDate" : "quarter"
            default: period = previous ? "lastYear" : elapsed && !hasPart ? "yearToDate" : "year"
            }
        }
    }
    result["periodo"] = period
    result["mes"] = month as Any
    result["anio"] = years.first as Any
    return nil
}
#endif
