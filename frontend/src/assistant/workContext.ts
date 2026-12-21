import type { Reply, Thread, ReportAnswer } from './conversation'
import type { TaskContext } from './dialogue'
import { draftQuestion, type Proposal } from './draftTurns'
import { singleCustomer } from './reports'

export type Work = Thread & { undo?: Proposal; report?: ReportAnswer; taxId?: string }
export type Search = { term: string; outcome: NonNullable<TaskContext['search']>; assign: boolean }

export function taskContext({ proposal, search }: Thread): TaskContext | undefined {
  if (!proposal && !search) return
  const context: TaskContext = {}
  if (search) context.search = search.outcome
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

export function recap(thread: Thread, text?: string): Reply {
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
    case 'recap': return 'Recordatorio del trabajo en curso.'
    case 'undo': return 'Se restauró el borrador anterior.'
  }
}

export function remember(previous: Work, user: string, assistant: string) {
  return [...(previous.recent ?? []).slice(-3), { user, assistant }]
}

export function nextContext(previous: Work, question: string, reply: Reply): Work {
  const recent = remember(previous, question, summary(reply))
  // Document work and the most recent read have separate lifetimes.
  const work = { proposal: previous.proposal, undo: previous.undo, recent }
  switch (reply.type) {
    case 'message': return reply.reset ? {} : { ...previous, recent }
    case 'recap': return { ...previous, recent, focus: previous.proposal?.kind ?? previous.focus }
    case 'report': return { ...work, focus: 'query', report: reply.report, taxId: singleCustomer(reply.report.data.items)?.taxId }
    case 'lookup':
      if (reply.retainReport) return { ...previous, recent }
      if (reply.search) return {
        ...work, focus: previous.proposal?.kind ?? 'lookup', search: reply.search, taxId: reply.result.customerTaxId,
        ...(reply.applied ? { proposal: reply.applied, undo: previous.proposal } : {}),
      }
      return { ...work, focus: reply.quarter || reply.pendingList === 'expense' || reply.pendingList === 'bank' ? 'accounting' : 'lookup',
        quarter: reply.quarter, pendingList: reply.pendingList, taxId: reply.result.customerTaxId }
    case 'client-change': return { ...previous, recent }
    case 'proposal': return { recent, focus: reply.kind, proposal: reply, undo: previous.proposal }
    case 'undo': return { recent, focus: previous.undo?.kind, proposal: previous.undo }
    default: return work
  }
}
