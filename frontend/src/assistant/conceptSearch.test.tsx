import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../services/api'
import { rankHistory, searchConcepts } from './conceptSearch'
import ConceptFinder from './ConceptFinder'
import type { HistoryInvoice } from './historyReader'

const profile = 'a'.repeat(24)
const row: HistoryInvoice = {
  id: 'b'.repeat(24), profileId: profile, status: 'paid', number: 'PRUEBA-80', issueDate: '2025-08-01',
  currency: 'EUR', billingUnit: 'hours', client: { name: 'Cliente reservado', taxId: 'DEMO' },
  lines: [{ description: 'Clases de idiomas', unitPrice: 57, quantity: 3 }],
}
const query = { text: 'formación en idiomas', from: '2025-08-01', to: '', expand: true }
const { signal } = new AbortController()
afterEach(() => { cleanup(); delete window.invoicesDesktop; vi.restoreAllMocks() })

it('ranks direct hits above suggestions, checks inclusive dates and the selected issuer', () => {
  const direct = { ...row, lines: [{ ...row.lines[0], description: 'Formacion idiomas' }] }
  const terms = ['clases de idiomas']
  expect(rankHistory([row, direct], query, terms, profile).map(r => r.via)).toEqual([undefined, terms[0]])
  expect(rankHistory([row], { ...query, from: '2025-08-02' }, terms, profile)).toEqual([])
  expect(rankHistory([row], { ...query, taxId: 'OTHER' }, terms, profile)).toEqual([])
  expect(() => rankHistory([row], query, terms, 'c'.repeat(24))).toThrow(/perfil/)
})

it('sends only the user phrase to the model and keeps the selected line traceable', async () => {
  const choose = vi.fn()
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [row] })
  const assistant = vi.fn(async () => ({ terms: ['clases de idiomas'] }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  render(<MemoryRouter><ConceptFinder profileId={profile} taxId="DEMO" onChoose={choose} onClose={vi.fn()} /></MemoryRouter>)
  fireEvent.change(screen.getByLabelText('Concepto a buscar'), { target: { value: query.text } })
  fireEvent.click(screen.getByText('Buscar conceptos'))
  const link = await screen.findByRole('link')
  expect(link.getAttribute('href')).toBe('/invoices/' + row.id)
  expect(link.textContent).toContain(row.number)
  expect(assistant).toHaveBeenCalledExactlyOnceWith(profile, expect.any(String), 'concepts', query.text)
  expect(choose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Usar solo concepto'))
  expect(choose).toHaveBeenCalledExactlyOnceWith(row.lines[0].description)
})

it('preserves lexical search when disabled or when a generated term fails validation', async () => {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [row] })
  const assistant = vi.fn(async () => ({ terms: ['123 €'] }))
  window.invoicesDesktop = { platform: 'desktop', os: 'darwin', nativeCommands: true, assistant }
  const exact = { ...query, text: 'idiomas' }
  expect((await searchConcepts(profile, { ...exact, expand: false }, signal)).hits).toHaveLength(1)
  expect(assistant).not.toHaveBeenCalled()
  const result = await searchConcepts(profile, exact, signal)
  expect(result.unavailable).toBe(true)
  expect(result.hits).toHaveLength(1)
})
