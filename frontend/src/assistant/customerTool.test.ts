import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { customerTool, selectCustomer } from './customerTool'
import type { Proposal } from './domain/documents'
import { nextContext, taskContext } from './workContext'

const id = 'a'.repeat(24)
const signal = new AbortController().signal
const proposal: Proposal = { type: 'proposal', kind: 'budgets', draft: {
  cliente: 'Faro', concepto: 'Proyecto', precioHora: 550, precioFijo: true, horas: null, vencimientoDias: 10, prompt: 'Solicitud',
} }
const client = { profileId: id, name: 'Faro de Levante', taxId: 'DEMO-UNO', id: '1'.repeat(24) }
afterEach(() => vi.restoreAllMocks())

it('does not trust an invented customer or a substring of a different company', async () => {
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue(Error('Unexpected read'))
  for (const term of ['Sur', 'Far']) {
    const reply = await customerTool(id, 'Busca Faro', { term, assign: true }, { proposal }, signal)
    expect(reply.type).toBe('message')
  }
  expect(get).not.toHaveBeenCalled()
})

it('only expands a unique name when the user requested assignment', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  const info = await customerTool(id, 'Localiza Faro', { term: 'Faro', assign: false }, { proposal }, signal)
  const context = nextContext({ proposal }, 'Localiza Faro', info)
  expect(context.proposal).toBe(proposal)
  const change = await customerTool(id, 'Utiliza su razón social', { term: '', assign: true }, context, signal)
  const updated = nextContext(context, 'Utiliza su razón social', change)
  expect(updated.proposal?.draft).toEqual({ ...proposal.draft, cliente: client.name, sourceTaxId: client.taxId })
  expect(updated.undo).toBe(proposal)
  expect(updated.recent).toHaveLength(2)
  expect(JSON.stringify(updated.recent)).not.toContain(client.name)
  const undo = nextContext(updated, 'Deshazlo', { type: 'undo' })
  expect(undo.proposal).toBe(proposal)
})

it('keeps prices with the original client until a change of identity is confirmed', () => {
  const locked = { ...proposal, draft: { ...proposal.draft, sourceTaxId: 'OTHER' } }
  expect(selectCustomer(locked, client.name, client.taxId)).toEqual({
    type: 'client-change', cliente: client.name, sourceTaxId: client.taxId,
  })
  expect(selectCustomer(proposal, 'Faroeste', client.taxId).type).toBe('client-change')
})

it('keeps the active proposal across unrelated reads and bounds the history independently', () => {
  const reply = { type: 'lookup' as const, question: 'Banco', result: { title: 'Banco', rows: [], detail: 'Privado' } }
  let thread = nextContext({ proposal }, reply.question, reply)
  for (let i = 0; i < 10; i++) thread = nextContext(thread, String(i), { type: 'message', text: 'Una respuesta' })
  expect(thread.recent?.map(turn => turn.user)).toEqual(['6', '7', '8', '9'])
  expect(taskContext(thread)).toEqual({ draft: 'budgets', missing: [], customer: 'unverified' })
  expect(thread.proposal).toBe(proposal)
  expect(nextContext(thread, 'Limpiar', { type: 'message', reset: true, text: '' })).toEqual({})
})
