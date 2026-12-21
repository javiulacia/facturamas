import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { customerTool } from './customerTool'
import { indexEntity, rankEntities, searchTerm } from './domain/entitySearch'
import { findCustomers } from './profileTools'
import type { Proposal } from './domain/documents'

const profileId = 'a'.repeat(24)
const { signal } = new AbortController()
const client = { profileId, name: 'Fábrica Toledo, S.L.U.', taxId: 'DEMO-307' }
const proposal: Proposal = { type: 'proposal', kind: 'invoices', draft: {
  cliente: 'Toledo', concepto: 'Mantenimiento', precioFijo: true, precioHora: 100,
  horas: null, vencimientoDias: null, prompt: 'Prueba',
} }
afterEach(() => vi.restoreAllMocks())

it('ranks an exact name before different legal forms, fragments and typos without guessing an identity', async () => {
  const names = ['Toleod', 'Toledos', 'Taller Toledo', 'Toledo, S.L.', 'Toledo']
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: names.map((name, i) => ({ profileId, name, taxId: 'T' + i })) })
  const result = await findCustomers(profileId, 'TOLEDO', signal)
  expect(result.rows.map(row => row.label)).toEqual([...names].reverse())
  expect(result.customerTaxId).toBeUndefined()
  expect(result.rows.every(row => row.customerTaxId)).toBe(true)
  expect(result.detail).toContain('aproximadas')
})

it('preserves legal form, normalized abbreviations and registered accents', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    { ...client, name: 'Fábrica Toledo Sociedad Anónima', taxId: 'DEMO-302' }, client,
  ] })
  for (const term of ['FABRICA TOLEDO SLU', 'Toledo Fábrica sociedad limitada unipersonal', 'Toledo S. L. U.']) {
    const result = await findCustomers(profileId, term, signal)
    expect(result.customerTaxId).toBe(client.taxId)
    expect(result.rows.map(row => row.label)).toEqual([client.name])
  }
  expect((await findCustomers(profileId, 'Toledo SA', signal)).customerTaxId).toBe('DEMO-302')
  expect((await findCustomers(profileId, 'Toledo', signal)).customerTaxId).toBeUndefined()
  const short = await findCustomers(profileId, 'Toledo SL', signal)
  expect(short.customerTaxId).toBeUndefined()
  expect(short.rows).toMatchObject([{ customerTaxId: client.taxId }])
})

it.each(['Toleod', 'Toldo', 'Toleddo', 'Toledo Fábrico'])('requires an explicit choice even for a single typo match (%s)', async term => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  const result = await customerTool(profileId, 'Busca ' + term, { term, assign: true }, { proposal }, signal)
  expect(result).toMatchObject({
    type: 'lookup', search: { outcome: 'one', assign: false },
    result: { rows: [{ label: client.name, customerTaxId: client.taxId }] },
  })
  expect(result).not.toHaveProperty('applied')
  expect(result).not.toHaveProperty('result.customerTaxId')
})

it('never changes literal guards on model terms and does not autocorrect identifiers', async () => {
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [
    { ...client, email: 'fabrica@example.test' },
    { ...client, name: 'Planta 147', taxId: 'DEMO-205' },
  ] })
  const answer = await customerTool(profileId, 'Busca Toleod', { term: 'Toledo', assign: true }, { proposal }, signal)
  expect(answer.type).toBe('message')
  expect(get).not.toHaveBeenCalled()
  for (const term of ['DEMO-308', 'fabrica@example.tset', 'Planta 148', 'Planta 14', 'fábrico toleod']) {
    expect((await findCustomers(profileId, term, signal)).rows, term).toEqual([])
  }
})

it('can rank a local alias without treating it as proof of identity', () => {
  const item = indexEntity({ kind: 'suppliers', name: 'Fábrica Toledo', detail: '' }, { aliases: ['Los Artesanos'] })
  expect(rankEntities([item], searchTerm('los artesanos')!)).toMatchObject([{ approximate: true }])
})

it('rejects duplicate identities in the editor even when the other name did not match', async () => {
  const { matchingDraftClients } = await import('./domain/customers')
  const rows = [client, { ...client, name: 'Otro taller', taxId: 'DEMO 307' }] as import('../types').Client[]
  expect(matchingDraftClients(rows, profileId, { cliente: client.name })).toEqual([])
  expect(matchingDraftClients(rows, profileId, { cliente: client.name, sourceTaxId: client.taxId })).toEqual([])
})

it('only carries an assignment across an unambiguous refinement of the same words', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client, { ...client, taxId: 'DEMO-111', name: 'Otro taller' }] })
  const work = { active: 'customers' as const, proposal: { ...proposal, draft: { ...proposal.draft, cliente: 'Toledo' } },
    search: { term: 'Toledo', outcome: 'many' as const, assign: true } }
  const refine = (term: string) => customerTool(profileId, '¿Y por ' + term + '?', { term, assign: false }, work, signal)
  expect(await refine('Fábrica Toledo')).toHaveProperty('applied.draft.sourceTaxId', client.taxId)
  expect(await refine('Otro taller')).not.toHaveProperty('applied')
  expect(await refine('Fábrica Toleod')).not.toHaveProperty('applied')
})
