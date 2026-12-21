import { afterEach, expect, it, vi } from 'vitest'
import type { Work, Reply } from './domain/conversation'
import type { Proposal } from './domain/documents'
import { availableTasks, nextContext, resume, taskContext } from './workContext'
import { converse } from './native'
import { metrics } from './domain/sales'

const proposal: Proposal = { type: 'proposal', kind: 'invoices', draft: {
  cliente: 'Reservado', concepto: 'Servicio privado', prompt: '', precioHora: 120, horas: 1, vencimientoDias: null,
} }
const sales: Reply = { type: 'report', report: {
  reference: { estado: 'paid', periodo: 'month', cliente: 'Nombre privado', mes: null, anio: null, minimo: null,
    accion: 'total', resolved: { profileId: 'private' } },
  query: { estado: 'paid', periodo: 'month', cliente: 'Nombre privado', mes: null, anio: null, minimo: null, accion: 'total' },
  filters: 'Cliente privado', metric: metrics.total, question: '', data: { items: [], totals: [], ranking: [] },
} }
const lookup = { type: 'lookup' as const, question: '', result: { title: '', rows: [], detail: 'Datos privados' } }

afterEach(() => { delete window.invoicesDesktop })

it('keeps local references separate through a clarification without leaking rows or identifiers', () => {
  let work = nextContext({ proposal }, 'Ventas', sales)
  work = nextContext(work, 'Trimestre', { ...lookup, quarter: { period: '2025-Q3', currency: 'EUR', metric: 'vat' } })
  work = nextContext(work, 'Buscar', { ...lookup, search: { term: 'Nombre privado', outcome: 'one', assign: false },
    result: { ...lookup.result, customerTaxId: 'private-id' } })
  for (const list of ['bank', 'expense', 'budgets'] as const) {
    work = nextContext(work, 'Lista', { ...lookup, pendingList: list })
  }
  expect(availableTasks(work)).toHaveLength(7)
  expect(work.report).not.toHaveProperty('data')
  work = nextContext(work, 'Volvamos', resume(work))
  expect(taskContext(work)?.pending).toBe('task')
  for (const target of ['customers', 'quarter', 'sales', 'draft'] as const) {
    work = nextContext(work, 'Retomar', resume(work, target))
    expect(work.active).toBe(target)
    expect(work.pendingList).toBeUndefined()
    expect(work.taxId).toBe(target === 'customers' ? 'private-id' : undefined)
  }
  expect(work.report?.reference.estado).toBe('paid')
  expect(work.quarter?.period).toBe('2025-Q3')
  expect(work.proposal).toBe(proposal)
  expect(JSON.stringify({ recent: work.recent, state: taskContext(work) })).not.toMatch(/privad|private|Reservado|2025|120/)
})

it('bounds edits independently of the visible turns and never resurrects discarded branches', () => {
  let work: Work = { proposal }
  const edit = (horas: number): Proposal => ({ ...proposal, draft: { ...proposal.draft, horas } })
  for (let n = 2; n <= 16; n++) work = nextContext(work, 'Cambio', edit(n))
  for (let n = 15; n >= 6; n--) {
    work = nextContext(work, 'Atrás', { type: 'undo' })
    expect(work.proposal?.draft.horas).toBe(n)
  }
  expect(work.undo).toBeUndefined()
  work = nextContext(work, 'Otra rama', edit(21))
  expect(work.undo?.draft.horas).toBe(6)
  expect(nextContext(work, 'Limpiar', { type: 'message', reset: true, text: '' })).toEqual({})
})

it('preserves the approved summary of a long turn on a replacement worker', async () => {
  const turn = vi.fn(async (..._args: unknown[]) => ({ mode: 'chat', text: 'Bien' }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant: vi.fn(), assistantTurn: turn }
  const recent = [{ user: 'Referencia', assistant: 'Contexto' },
    { user: 'A'.repeat(4000), assistant: 'Hay una propuesta en curso.' }]
  await converse('a'.repeat(24), 'Seguimos', new AbortController().signal, { recent })
  expect(turn.mock.calls[0][4]).toEqual([recent[0], { user: expect.any(String), assistant: recent[1].assistant }])
  expect(JSON.stringify(turn.mock.calls[0][4])).not.toContain('AAAA')
})
