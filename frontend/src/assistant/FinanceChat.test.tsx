import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import type { Profile } from '../types'
import { apiClient } from '../services/api'
import Queries from './Queries'

const id = 'a'.repeat(24)
const profile = { id, name: 'Ficticio', defaultCurrency: 'EUR' } as Profile
afterEach(() => {
  cleanup()
  delete window.invoicesDesktop
  vi.restoreAllMocks()
})

function chat() {
  const assistantTurn = vi.fn(async (_id, _session, _key, _prompt, _history, _update, focus) =>
    _prompt === 'Busca al cliente Taller Norte' ? { mode: 'customer', term: 'Taller Norte', assign: false }
      : { mode: focus === 'lookup' ? 'repeat' : 'accounting' })
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistantTurn }
  render(<MemoryRouter><Queries profileId={id} chat={{ profile, review: vi.fn() }} /></MemoryRouter>)
  return assistantTurn
}

async function ask(question: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: question } })
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  await screen.findByRole('button', { name: 'Enviar' })
}

it('keeps the previous quarter across a VAT drill-down and comparison without exposing the books', async () => {
  const line = (account: string, debit: number, credit = 0) => ({ account, debit, credit })
  const books = {
    revision: 1, config: { regime: 'company', start: '2024-01-01' }, pending: [], accounts: { 430: 'Clientes', 477: 'IVA', 705: 'Ventas' },
    entries: ['2025-11-03', '2026-02-14'].map((date, index) => {
      const n = index + 1
      return { id: String(n), date, kind: 'sale', memo: 'Asiento reservado', taxes: [{ vat: 2100 * n, deductible: 0 }],
        lines: [line('430', 12100 * n), line('705', 0, 10000 * n), line('477', 0, 2100 * n)] }
    }),
  }
  const get = vi.spyOn(apiClient, 'get').mockImplementation(async path => ({ data: path === '/accounting' ? books : [] }))
  const post = vi.spyOn(apiClient, 'post').mockRejectedValue(Error('Unexpected write'))
  const turns = chat()
  await ask('¿Cómo vamos el primer trimestre de 2026?')
  await ask('¿Y el IVA?')
  await ask('Compáralo con el anterior')
  expect(screen.queryByRole('alert')).toBeNull()
  const response = document.querySelectorAll('.ai-answer')
  expect(response).toHaveLength(3)
  expect(response[1].textContent).toContain('42,00')
  expect(response[2].textContent).toContain('21,00')
  expect(response[2].textContent).toContain('42,00')
  expect(post).not.toHaveBeenCalled()
  expect(get.mock.calls.every(([, options]) => options?.headers?.['X-Profile-Id'] === id)).toBe(true)
  expect(JSON.stringify(turns.mock.calls)).not.toContain('Asiento reservado')
  expect(turns.mock.calls[2][6]).toBe('accounting')
})

it('requires selecting among customers with the same name and clears their selection', async () => {
  const turns = chat()
  const records = ['NIF-UNO', 'NIF-DOS'].map((taxId, i) => ({ id: String(i).repeat(24), profileId: id, name: 'Taller Norte', taxId }))
  const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: records })
  await ask('Busca al cliente Taller Norte')
  expect(screen.getAllByRole('button', { name: 'Elegir cliente' })).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('button', { name: 'Elegir cliente' })[1])
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Repite la factura de este cliente' } })
  expect(screen.getByText(/última consulta · NIF NIF-DOS/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar conversación' }))
  await ask('Hazle a este cliente la misma factura que el mes pasado')
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(get).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(turns.mock.calls)).not.toContain('NIF-')
})

it('asks which VAT is requested after a cleared conversation and never treats failed reads as zero', async () => {
  const get = vi.spyOn(apiClient, 'get').mockRejectedValue(Error('Sin conexión'))
  chat()
  await ask('¿Y el IVA?')
  expect(get).not.toHaveBeenCalled()
  expect(screen.getByText(/IVA de las ventas o/)).toBeTruthy()
  await ask('Resumen del trimestre')
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.queryByText(/0,00/)).toBeNull()
})
