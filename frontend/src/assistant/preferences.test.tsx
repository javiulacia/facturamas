import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Client, Profile } from '../types'
import { apiClient } from '../services/api'
import { clearMemory, fill, memory, owner, reminderClosing, storeMemory, type Rule } from './preferences'
import { MemorySettings } from './MemorySettings'
import { PreferenceSuggestion } from './PreferenceSuggestion'
import { findCustomers } from './profileTools'

const profile = 'a'.repeat(24)
const other = 'b'.repeat(24)
const client = { id: 'c'.repeat(24), profileId: profile, taxId: 'DEMO-131', name: 'Estudio Sur' } as Client
const item: Rule = { clientId: client.id!, taxId: client.taxId, confirmed: Date.now(), alias: 'Nácar',
  concept: 'Soporte', currency: 'EUR', price: 99, unit: 'service', days: 30 }
const draft = { cliente: client.name, sourceTaxId: client.taxId, concepto: '', precioHora: null, horas: null,
  vencimientoDias: null, prompt: 'Mensaje excluido' }
const save = () => storeMemory({ ...memory(profile), enabled: true, closing: 'formal', rules: [item] })
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearMemory() })

it('is opt-in, per profile, rejects duplicate aliases and purges selected records', () => {
  expect(memory(profile).enabled).toBe(false)
  save()
  expect(reminderClosing(profile)).toMatch(/cordial/)
  expect(reminderClosing(other)).toBe('Un saludo.')
  expect(memory(other).rules).toEqual([])
  expect(() => storeMemory({ ...memory(profile), rules: [item, { ...item, clientId: other, alias: 'nacar' }] })).toThrow(/alias/)
  storeMemory({ ...memory(other), enabled: true })
  clearMemory(profile)
  expect(memory(profile).enabled).toBe(false)
  expect(memory(other).enabled).toBe(true)
})

it('only suggests aliases for the verified ID and requires the user to select even one match', async () => {
  save()
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  const find = () => findCustomers(profile, 'nacar', new AbortController().signal)
  expect(await find()).toMatchObject({ rows: [{ customerTaxId: client.taxId }] })
  expect((await find()).customerTaxId).toBeUndefined()
  get.mockResolvedValue({ data: [{ ...client, taxId: 'DIFFERENT' }] })
  expect((await find()).rows).toEqual([])
  expect(owner([client, { ...client, taxId: 'DEMO131' }], profile, item)).toBeUndefined()
  expect(owner([{ ...client, id: other }], profile, item)).toBeUndefined()
})

it('preserves explicit prices, units, currency, concepts and quote validity', () => {
  expect(fill(draft, item, 'EUR', true)).toMatchObject({ concepto: 'Soporte', precioHora: 99, precioFijo: true, vencimientoDias: 30 })
  expect(fill({ ...draft, precioHora: 0 }, item, 'EUR', false)).toMatchObject({ precioHora: 0, vencimientoDias: null })
  expect(fill({ ...draft, horas: 2 }, item, 'EUR', true)?.precioHora).toBeNull()
  expect(fill(draft, item, 'USD', false)?.precioHora).toBeNull()
  expect(fill({ ...draft, concepto: 'Otro' }, item, 'EUR', false)).toBeUndefined()
  expect(fill({ ...draft, sourceTaxId: 'Otro' }, item, 'EUR', true)).toBeUndefined()
})

it('revalidates the preference before applying it and never records the conversation', async () => {
  save()
  const apply = vi.fn()
  const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: [client] })
  render(<PreferenceSuggestion profileId={profile} proposal={{ type: 'proposal', kind: 'invoices', draft }}
    currency="EUR" apply={apply} />)
  expect(get).not.toHaveBeenCalled()
  const button = screen.getByRole('button', { name: /Aplicar preferencia/ })
  fireEvent.click(button)
  await screen.findByText(/ha cambiado/)
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(button)
  await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1))
  expect(JSON.stringify(localStorage)).not.toContain(draft.prompt)
})

it('enables, edits, forgets and clears from settings without a write to the API', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  render(<MemorySettings profile={{ id: profile, name: 'Prueba' } as Profile} enabled />)
  fireEvent.click(screen.getByLabelText('Usar memoria en este perfil'))
  fireEvent.click(screen.getByText('Elegir cliente'))
  fireEvent.change(await screen.findByLabelText(/Ficha del perfil/), { target: { value: client.id } })
  fireEvent.change(screen.getByLabelText('Alias de búsqueda'), { target: { value: item.alias } })
  fireEvent.click(screen.getByText('Confirmar preferencia'))
  expect(memory(profile).rules[0].alias).toBe(item.alias)
  fireEvent.click(screen.getByText('Olvidar ' + client.taxId))
  expect(memory(profile).rules).toEqual([])
  fireEvent.click(screen.getByText('Borrar memoria del perfil'))
  fireEvent.click(screen.getByText(/Confirmar borrado/))
  expect(memory(profile).enabled).toBe(false)
})

it('records only the confirmed alias for a verified client from a chat proposal', async () => {
  const { RememberAlias } = await import('./PreferenceSuggestion')
  storeMemory({ ...memory(profile), enabled: true })
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [client] })
  render(<RememberAlias profileId={profile} currency="EUR" draft={{ ...draft, precioHora: 777 }} />)
  fireEvent.click(screen.getByText('Recordar alias'))
  fireEvent.change(screen.getByLabelText('Alias de ' + client.name), { target: { value: 'Delta' } })
  expect(memory(profile).rules).toEqual([])
  fireEvent.click(screen.getByText('Confirmar alias en este perfil'))
  await vi.waitFor(() => expect(memory(profile).rules).toMatchObject([{ alias: 'Delta', price: null, concept: '' }]))
  expect(JSON.stringify(localStorage)).not.toContain(draft.prompt)
})
