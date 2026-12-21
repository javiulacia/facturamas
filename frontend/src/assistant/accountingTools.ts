import { statements } from '../accounting/annual'
import { asSnapshot, eur, quarter, type Snapshot, type Source } from '../accounting/model'
import { inRange, manualVAT, quarterStatus, type Dates } from '../accounting/reportData'
import { apiClient } from '../services/api'
import { formatCurrency, formatDate } from '../utils'
import { accountingIntent, accountingPeriod, type Tool } from './accountingToolsQuery'

type Row = { label: string; value: string; to?: string; amount?: number }
type Answer = { title: string; detail: string; rows: Row[] }
const names = {
  vat: 'IVA trimestral', result: 'Resultado contable',
  expense: 'Gastos sin contabilizar', bank: 'Movimientos sin conciliar',
}

export function accountingTool(question: string): string | null {
  const tool = accountingIntent(question)
  return tool ? names[tool] : null
}

function dated(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= '9998-12-31'
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
}

function pendingRows(list: Source[], detail: string[]): Row[] {
  const rows: Row[] = [{ label: 'Pendientes', value: String(list.length), to: '/accounting' }]
  if (list.length > 8) detail.push('Se muestran 8 de ' + list.length + '. Abre Revisión contable para ver la lista completa.')
  for (const item of list.slice(0, 8)) {
    const day = dated(item.date) ? formatDate(item.date) : 'Sin fecha válida'
    const text = [item.number, item.party].filter(Boolean).join(' · ') || item.memo || 'Sin referencia'
    const valid = !item.issue && Number.isSafeInteger(item.total) && /^[A-Z]{3}$/.test(item.currency)
    rows.push({
      label: day + ' · ' + text.slice(0, 100),
      value: valid ? formatCurrency(item.total / 100, item.currency) : 'Revisar datos',
      to: /^[\w-]+$/.test(item.id) ? '/accounting/' + item.id : '/accounting',
    })
  }
  return rows
}

// Preserve integer cents for comparisons. Never parse formatted currency strings.
function bookAmount(label: string, amount: number, to?: string): Row {
  if (!Number.isSafeInteger(amount) || Math.abs(amount) >= 2 ** 52) throw Error('Importe contable fuera de rango.')
  return { label, amount, value: eur(amount), to }
}

export function ledgerRows(books: Snapshot, tool: Tool, dates: Dates, detail: string[]): Row[] {
  for (const entry of books.entries) {
    if (!dated(entry.date) || !entry.lines.length ||
        entry.lines.some(l => !books.accounts[l.account] || !Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit)) ||
        entry.taxes.some(t => !Number.isSafeInteger(t.vat) || !Number.isSafeInteger(t.deductible))) {
      throw Error('Hay datos del Diario que no puedo verificar. Revisa los asientos.')
    }
  }
  const period = quarter(dates.from)
  const target = tool === 'vat' ? '/quarters/' + period : '/journal'
  const undated = books.pending.filter(s => !dated(s.date)).length
  const pending = books.pending.filter(s => dated(s.date) && inRange(s.date, dates)).length
  if (pending) detail.push('Cifras provisionales. Queda pendiente la revisión de ' + pending + (pending === 1 ? ' operación.' : ' operaciones.'))
  if (undated) detail.push('Puede haber operaciones sin fecha válida que correspondan a este periodo.')
  const rows: Row[] = pending || undated
    ? [{ label: 'Pendientes del periodo y sin fecha válida', value: String(pending + undated), to: '/accounting' }] : []

  if (tool === 'result') {
    const { available, income, expense, result } = statements(books, dates)
    if (!available) detail.push('El Diario no tiene asientos de actividad en estas fechas.')
    else {
      detail.push('Ingresos del grupo 7 menos gastos del grupo 6, antes de los asientos de regularización y cierre.')
      rows.unshift(
        bookAmount('Ingresos', income, target),
        bookAmount('Gastos', expense, target),
        bookAmount('Resultado contable', result, target),
      )
    }
    rows.push({ label: 'Diario', value: 'Consultar', to: target })
    return rows
  }

  const { items, output, input, assessed, settled, differs, debit, credit } = quarterStatus(books, period)
  if (!items.length) detail.push('No hay asientos en estas fechas para calcular el IVA.')
  else {
    detail.push('El IVA devengado suma las cuotas de ventas y el IVA autorrepercutido. Al restar el deducible se obtiene la diferencia de cuotas. La cantidad a pagar puede variar por compensaciones y otros ajustes.')
    rows.unshift(
      bookAmount('IVA de ventas contabilizadas', output - assessed, '/registers'),
      bookAmount('IVA autorrepercutido', assessed, target),
      bookAmount('IVA devengado', output, target),
      bookAmount('IVA deducible', input, target),
    )
    if (manualVAT(books)) detail.push('Este perfil requiere revisión manual del IVA.')
    else if (differs) detail.push('Las cuotas difieren del Mayor. Revisa las cuentas 472 y 477.')
    else if (debit !== credit || !Number.isSafeInteger(debit)) detail.push('Revisa el debe y el haber del trimestre.')
    else rows.splice(4, 0, bookAmount('Diferencia de cuotas', output - input, target))
    if (settled) detail.push('La liquidación ya figura en el Diario.')
  }
  rows.push({ label: 'Cierre trimestral', value: books.closed.includes(period) ? 'Cerrado' : 'Abierto', to: target })
  return rows
}

// A GET reads this profile without generating any scheduled invoices.
export async function readBooks(profileId: string, signal: AbortSignal) {
  const response = await apiClient.get<Snapshot>('/accounting', { signal, headers: { 'X-Profile-Id': profileId } })
  signal.throwIfAborted()
  const books = asSnapshot(response.data)
  if (response.data.pending === undefined || response.data.entries === undefined || !Array.isArray(books.pending)) {
    throw Error('La respuesta de Contabilidad está incompleta. Inténtalo de nuevo.')
  }
  if (books.config && !dated(books.config.start)) throw Error('Revisa la fecha de inicio de la contabilidad.')
  return books
}

export async function runAccountingTool(profileId: string, question: string, signal: AbortSignal): Promise<Answer> {
  signal.throwIfAborted()
  if (!/^[a-f0-9]{24}$/.test(profileId)) throw Error('Selecciona un perfil para consultar los libros.')
  const tool = accountingIntent(question)
  if (!tool) throw Error('Indica si quieres consultar IVA, resultado contable, gastos sin contabilizar o banco sin conciliar.')
  const title = names[tool]
  const dates = accountingPeriod(question, tool)
  if (dates === null) return {
    title, rows: [],
    detail: tool === 'vat'
      ? 'Puedo desglosar el IVA de un trimestre completo del perfil. Prueba «IVA del segundo trimestre de 2025».'
      : 'Puedo consultar el perfil completo por mes, trimestre o año natural. Indica un solo periodo sin filtros adicionales.',
  }

  const books = await readBooks(profileId, signal)
  if (!books.config) return {
    title, detail: 'Activa la contabilidad de este perfil para consultar los libros.',
    rows: [{ label: 'Configuración contable', value: 'Abrir', to: '/accounting-setup' }],
  }
  const { start } = books.config
  const detail = [dates ? formatDate(dates.from) + ' – ' + formatDate(dates.to) + '.' : 'Desde el inicio de los libros el ' + formatDate(start) + '.']
  if (dates && dates.to < start) return { title, rows: [], detail: detail[0] + ' Los libros empiezan el ' + formatDate(start) + '.' }
  if (dates && dates.from < start) detail.push('Periodo parcial. Los libros empiezan el ' + formatDate(start) + '.')

  let rows: Row[]
  if (tool === 'expense' || tool === 'bank') {
    const sources = books.pending.filter(item => item.kind === tool)
    const undated = sources.filter(item => !dated(item.date)).length
    if (dates && undated) detail.push('He excluido ' + undated + (undated === 1 ? ' registro' : ' registros') + ' sin fecha válida. Abre Revisión contable para comprobarlo.')
    rows = pendingRows(dates ? sources.filter(item => dated(item.date) && inRange(item.date, dates)) : sources, detail)
  } else {
    if (!dates) throw Error('Indica el periodo de los libros.')
    rows = ledgerRows(books, tool, dates, detail)
  }
  return { title, detail: detail.join(' '), rows }
}
