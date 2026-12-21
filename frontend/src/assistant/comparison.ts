export type ComparisonYears = { baseYear: number; comparedYear: number }

const request = /^(?:(?:puedes|podrias|quiero) )?compara(?:r|me)? /
const comparison = /^(?:que diferencia hay|(?:(?:dame|hazme|muestrame) )?(?:(?:una|la) )?(?:comparativa|comparacion|diferencia)(?: anual)?(?: de)?) /
const subject = /^(?:(?:(?:la|mi|nuestra) )?facturacion(?: anual)?|lo facturado|cuanto (?:he facturado|facture)|(?:(?:mis|las) )?facturas (?:de|en)) /
const separator = / (frente a|respecto a|respecto al|en comparacion con|contra|versus|vs\.?|con|y) /

function year(phrase: string, current: number) {
  const text = phrase.replace(/^(?:de|del|en) /, '')
  if (/^(?:este ano|(?:el )?ano (?:actual|en curso))$/.test(text)) return current
  if (/^(?:el )?(?:ano )?(?:anterior|pasado)$/.test(text)) return current - 1
  const literal = text.match(/^(?:(?:el )?ano |(?:los )?anos )?(\d{4})$/)
  return literal ? Number(literal[1]) : null
}

// Match the entire question. The annual view covers all clients, statuses and
// currencies, so extra words such as a customer name or "sin IVA" must not vanish.
export function comparisonYears(question: string, current = new Date().getFullYear()): ComparisonYears | null {
  const text = question.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .trim().replace(/^[¿¡]|[.?!]+$/g, '').replace(/\s+/g, ' ').trim()
    .replace(/^por favor,? |,? por favor$/g, '')
  const pair = text.match(/^como cambio (?:la |mi )?facturacion de (\d{4}) a (\d{4})$/)
  if (pair) return comparisonYears('compara ' + pair[1] + ' y ' + pair[2], current)
  const command = text.match(request) ?? text.match(comparison)
  const body = text.slice(command?.[0].length ?? 0).replace(/^entre /, '')
  const [left, link, right, extra] = body.replace(subject, '').replace(/^entre /, '')
    .replace(/ (con|y|vs) la de (?=\d{4}$)/, ' $1 ').split(separator)
  if (!right || extra) return null
  if (!command && (!subject.test(body) || link === 'y' || link === 'con')) return null

  const a = year(left, current)
  const b = year(right.replace(subject, '').replace(/^las? /, ''), current)
  if (a === null || b === null || a === b || Math.min(a, b) < 1900 || Math.max(a, b) > current) return null
  // "2022 con el anterior" has no unambiguous reference for "anterior".
  if (/\d/.test(left) && /\b(?:anterior|pasado)\b/.test(right)) return null
  return { baseYear: Math.min(a, b), comparedYear: Math.max(a, b) }
}
