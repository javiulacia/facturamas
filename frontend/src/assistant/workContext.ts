import type { Reply, Work, TaskContext, Reference } from './domain/conversation'
import { draftQuestion } from './draftTurns'
import { singleCustomer } from './domain/sales'

export const taskNames: Record<Reference, string> = {
  finance: 'Análisis financiero', draft: 'Borrador', sales: 'Ventas', quarter: 'Trimestre', customers: 'Clientes',
  expense: 'Gastos sin contabilizar', bank: 'Banco sin conciliar', budgets: 'Presupuestos',
}

export function availableTasks(work: Work) {
  const tasks: Reference[] = []
  if (work.proposal) tasks.push('draft')
  if (work.report) tasks.push('sales')
  if (work.finance) tasks.push('finance')
  if (work.quarter) tasks.push('quarter')
  if (work.search) tasks.push('customers')
  return [...tasks, ...(work.lists ?? [])]
}

export function taskContext(work: Work): TaskContext | undefined {
  const { proposal, search } = work
  const tasks = availableTasks(work)
  if (!tasks.length && !work.pending) return
  const context: TaskContext = {}
  if (work.active === 'finance' && work.finance) context.finance = work.finance
  if (work.change) context.pending = 'customer'
  else if (work.pending) context.pending = work.pending
  if (tasks.length > 1 || (tasks.length === 1 && !proposal && !search)) {
    context.tasks = tasks
    if (work.active && tasks.includes(work.active)) context.active = work.active
  }
  if (search && (work.active === 'customers' || work.active === 'draft')) context.search = search.outcome
  if (proposal) {
    const { kind, draft } = proposal
    const lines = draft.lines ?? [draft]
    context.draft = kind
    context.customer = draft.sourceTaxId ? 'selected' : 'unverified'
    context.missing = []
    if (!draft.cliente) context.missing.push('cliente')
    if (lines.some(line => !line.concepto)) context.missing.push('concepto')
    if (lines.some(line => !line.precioFijo && line.horas == null) && draft.schedule?.servicePrice == null) context.missing.push('horas')
    if (lines.some(line => line.precioHora == null) && draft.schedule?.servicePrice == null) context.missing.push('precio')
  }
  return context
}

const documentNames = { invoices: 'la factura', budgets: 'el presupuesto', 'invoice-schedules': 'la programación' }

export function recap(thread: Work, text?: string): Reply {
  if (text) return { type: 'recap', text }
  const { proposal, search } = thread
  if (!proposal) return { type: 'message', text: search
    ? 'Estábamos buscando una ficha de cliente. Puedes precisar el nombre o el NIF.'
    : 'No hay un borrador activo en esta pestaña. ¿Qué quieres retomar?' }
  const customer = proposal.draft.cliente
  const pending = search?.assign && search.outcome === 'many' ? 'Hay varias fichas posibles. Falta elegir el cliente.'
    : search?.assign && search.outcome === 'none' ? 'La búsqueda no dio resultados. Puedes probar con otra parte del nombre o el NIF.'
    : draftQuestion(proposal)
  // Factual details are rendered only in the UI, never replayed to the model.
  return { type: 'recap', text: 'Seguimos con ' + documentNames[proposal.kind] +
    (customer ? ' para ' + customer : '') + '. ' + pending }
}

// Resuming a task only changes local focus. Display its filters, never
// replay a read or attach a customer to a different document automatically.
export function resume(work: Work, target?: Reference): Reply {
  const tasks = availableTasks(work)
  if (!target && tasks.length === 1) target = tasks[0]
  if (!target || !tasks.includes(target)) {
    return { type: 'resume', text: '¿Qué tarea quieres retomar?' }
  }
  const detail = target === 'sales' ? work.report?.filters
    : target === 'quarter' ? work.quarter?.period
    : target === 'customers' ? work.search?.term
    : target === 'draft' && work.proposal ? draftQuestion(work.proposal) : undefined
  return { type: 'resume', target, text: [taskNames[target], detail].filter(Boolean).join(' · ') }
}

// Keep user turns even when the answer was a card. Do not copy data from
// customer records, document text, numbers from reports or backend errors.
function summary(reply: Reply): string {
  switch (reply.type) {
    case 'message': return reply.text
    case 'proposal': return 'Propuesta en curso. ' + draftQuestion(reply)
    case 'client-change': return 'Pendiente de confirmar un cambio de cliente.'
    case 'lookup':
      if (reply.search) {
        if (reply.applied) return 'Ficha de cliente aplicada al borrador. ' + draftQuestion(reply.applied)
        return reply.search.outcome === 'many' ? 'Varios clientes. Falta elegir la ficha.'
          : reply.search.outcome === 'one' ? 'Se encontró una ficha de cliente.' : 'Búsqueda de cliente sin resultados.'
      }
      return reply.quarter ? 'Consulta del trimestre completada.' : 'Se consultaron datos del perfil.'
    case 'report': return 'Se consultaron las facturas de venta.'
    case 'repeat': return 'Falta elegir una factura original.'
    case 'calendar': return 'Se mostró una previsión de facturas recurrentes.'
    case 'resume': return reply.target ? 'Tarea retomada. ' + taskNames[reply.target] : 'Falta elegir una tarea.'
    case 'recap': return 'Recordatorio del trabajo en curso.'
    case 'undo': return 'Se restauró el borrador anterior.'
  }
}

export function remember(previous: Work, user: string, assistant: string) {
  return [...(previous.recent ?? []).slice(-3), { user, assistant }]
}

const maxChanges = 10

function focus(work: Work, active: Reference): Work {
  const list = active === 'budgets' || active === 'expense' || active === 'bank' ? active : undefined
  const target = active === 'draft' ? work.proposal?.kind : active === 'sales' ? 'query'
    : active === 'customers' || active === 'budgets' ? 'lookup' : 'accounting'
  const taxId = active === 'draft' ? work.proposal?.draft.sourceTaxId
    : active === 'sales' ? work.report?.taxId : active === 'customers' ? work.selection : undefined
  return { ...work, active, focus: target, pendingList: list, taxId }
}

function updateDraft(work: Work, proposal: Work['proposal'], undo = false): Work {
  const stack = [...(work.older ?? [])]
  let previous = work.undo
  if (undo) previous = stack.pop()
  else if (work.proposal && work.proposal !== proposal) {
    if (previous) stack.push(previous)
    previous = work.proposal
  }
  const sameCustomer = proposal?.draft.cliente === work.proposal?.draft.cliente &&
    proposal?.draft.sourceTaxId === work.proposal?.draft.sourceTaxId
  return focus({ ...work, proposal, change: undefined, undo: previous, older: stack.slice(1 - maxChanges),
    // A request to assign a customer belongs to the original draft only.
    search: sameCustomer && !undo ? work.search : work.search && { ...work.search, assign: false },
  }, 'draft')
}

export function nextContext(previous: Work, question: string, reply: Reply): Work {
  const recent = remember(previous, question, summary(reply))
  const work: Work = { ...previous, recent, pending: undefined }
  switch (reply.type) {
    case 'message': return reply.reset ? {} : { ...work, pending: reply.text.endsWith('?') ? 'question' : undefined }
    case 'resume': return reply.target && availableTasks(work).includes(reply.target)
      ? focus(work, reply.target) : { ...work, pending: 'task' }
    case 'recap': return work.proposal ? focus(work, 'draft') : work
    case 'report': {
      const { reference, metric, filters, data } = reply.report
      return focus({ ...work, report: { reference, metric, filters, taxId: singleCustomer(data.items)?.taxId } }, 'sales')
    }
    case 'lookup': {
      if (reply.retainReport) return focus(work, 'sales')
      if (reply.search) {
        const updated = reply.applied ? updateDraft(work, reply.applied) : work
        return focus({ ...updated, change: undefined, search: reply.search, selection: reply.result.customerTaxId },
          reply.applied ? 'draft' : 'customers')
      }
      if (reply.finance) return focus({ ...work, finance: reply.finance }, 'finance')
      if (reply.quarter) return focus({ ...work, quarter: reply.quarter }, 'quarter')
      if (reply.pendingList) {
        const lists = Array.from(new Set([...(work.lists ?? []), reply.pendingList]))
        return focus({ ...work, lists }, reply.pendingList)
      }
      return { ...work, active: undefined, focus: 'lookup', pendingList: undefined, taxId: reply.result.customerTaxId }
    }
    case 'client-change': return { ...work, pending: 'customer', change: reply }
    case 'proposal': return updateDraft(work, reply)
    case 'undo': return work.undo ? updateDraft(work, work.undo, true) : previous
    default: return { ...work, active: undefined, focus: undefined, pendingList: undefined, taxId: undefined }
  }
}
