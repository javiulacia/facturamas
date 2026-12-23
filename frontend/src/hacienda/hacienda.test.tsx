import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import { calendar } from './calendar'
import { indications, readYear, saveYear, storageKey } from './records'
import { IdentityPanel } from './IdentityPanel'
import type { Certificate, HaciendaBridge, IdentityView } from './identity'
import type { Profile } from '../types'
import type { Snapshot } from '../accounting/model'
import FiscalCalendarPage from '../pages/FiscalCalendarPage'
import TaxSettings from './TaxSettings'

const a = { id: 'a'.repeat(24), name: 'Ficticia', type: 'self_employed' } as Profile
const b = { id: 'b'.repeat(24), name: 'Sociedad ficticia', type: 'company' } as Profile
const answers = { territory: 'common', start: '2026-03-01', income: 'professional', retained: 'no',
  vat: 'general', vatPeriod: 'quarterly', sii: 'no', withholding: 'yes', withPeriod: 'quarterly', rent: 'yes' }
const original = apiClient.defaults.adapter
const desktop = window.invoicesDesktop
beforeEach(() => {
  apiClient.defaults.adapter = async config => {
    if (config.method !== 'get' || config.url !== '/accounting') throw Error('Lectura inesperada')
    return { data: { revision: 0 }, status: 200, statusText: 'OK', headers: {}, config }
  }
})
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = original
  window.invoicesDesktop = desktop
  localStorage.clear()
  vi.restoreAllMocks()
})

it('ordena por fecha, cubre el salto de año y separa alta fiscal, libros y vencimientos no publicados', () => {
  const rows = calendar(a, { ...answers, start: '2026-05-01' }, 2026)
  const sorted = rows.map(r => r.dates.to || '9999')
  expect(sorted).toEqual([...sorted].sort())
  expect(new Set(rows.map(r => r.key)).size).toBe(rows.length)
  expect(rows.find(r => r.key === '303-1T')?.status).toBe('No aplica')
  expect(rows.find(r => r.key === '303-2T')?.status).toBe('Aplica')
  expect(rows.find(r => r.key === '111-1T')?.status).toBe('Por confirmar')
  expect(rows.find(r => r.key === '115-2T')?.status).toBe('Aplica')
  expect(rows.find(r => r.key === '111-4T')?.dates.debit).toBe('2027-01-15')
  expect(rows.find(r => r.key === '130-4T')?.dates.to).toBe('2027-02-01')
  expect(calendar(a, { ...answers, start: '' }, 2026).find(r => r.key === '303-1T')?.missing).toBe('start')
  expect(calendar(a, answers, 2027).find(r => r.key === '303-4T')?.dates.to).toBeUndefined()
  expect(calendar(a, answers, 2025).every(r => !r.dates.to || r.dates.to.startsWith('2026'))).toBe(true)
})

it('aplica los límites de perfil y vigencia y evita sobreescritura entre pestañas y datos dañados', () => {
  const key = storageKey(a, 2026)
  saveYear(key, null, answers, {})
  const first = readYear(localStorage.getItem(key))
  expect(first?.answers.income).toBe('professional')
  saveYear(storageKey(b, 2026), null, { corporate: 'ordinary' }, {})
  saveYear(storageKey(a, 2027), null, { income: 'modules' }, {})
  expect(readYear(localStorage.getItem(key))).toEqual(first)
  expect(() => saveYear(key, null, {}, {})).toThrow(/pestaña/)
  localStorage.setItem(key, 'invalid')
  expect(() => saveYear(key, first, {}, {})).toThrow(/registro/)
  expect(localStorage.getItem(key)).toBe('invalid')
})

it('usa los libros solo como indicios, sin deducir bajas por falta de actividad', () => {
  const entries = [
    { date: '2026-05-01', kind: 'purchase', lines: [{ account: '621', debit: 5100 }], special: { mode: 'eu' }, taxes: [{ withholding: 50 }] },
    { date: '2026-01-10', kind: 'sale', taxes: [{ withholding: 200 }], lines: [] },
    { date: '2025-01-10', kind: 'sale', taxes: [{ vat: 30 }], lines: [] },
  ]
  const books = { entries, pending: [], items: [] } as unknown as Snapshot
  expect(Object.keys(indications(books, 2026)).sort()).toEqual(['eu','rent','retained','withholding'])
  const inactive = { entries: [], pending: [], items: [entries[1]], config: null } as unknown as Snapshot
  expect(indications(inactive, 2026).retained).toMatch(/ventas con retención/)
  expect(indications(undefined, 2026)).toEqual({})
  expect(calendar(a, answers, 2026).filter(r => r.model === '303').every(r => r.status === 'Aplica')).toBe(true)
})

it('muestra la sugerencia y la anotación manual de forma independiente, con filtros, sin certificado', async () => {
  const key = storageKey(a, 2026)
  saveYear(key, null, answers, {})
  const { rerender } = render(<MemoryRouter><FiscalCalendarPage activeProfile={null} /></MemoryRouter>)
  expect(screen.getByText(/Selecciona un perfil/)).toBeTruthy()
  rerender(<MemoryRouter><FiscalCalendarPage activeProfile={a} calendarYear={2026} /></MemoryRouter>)
  await screen.findByText('Ficticia · Autónomo · Ejercicio 2026')
  const change = (label: RegExp, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } })
  change(/^Período$/, '4T')
  change(/^Modelo$/, '303')
  expect(screen.getByText(/01\/01\/2027 – 01\/02\/2027/)).toBeTruthy()
  fireEvent.click(screen.getByText(/Por qué/))
  change(/Comprobación manual 303/, 'No aplica')
  expect(screen.getByText('Manual · No aplica')).toBeTruthy()
  expect(screen.getByText('Sugerencia local · Aplica')).toBeTruthy()
  expect(readYear(localStorage.getItem(key))?.checked['303-4T']?.status).toBe('No aplica')
  change(/^Estado$/, 'manual')
  change(/^Ejercicio$/, '2027')
  expect(screen.queryByText('Manual · No aplica')).toBeNull()
  expect(screen.getAllByText('Pendiente de publicación').length).toBeGreaterThan(0)
  rerender(<MemoryRouter><FiscalCalendarPage activeProfile={b} calendarYear={2026} /></MemoryRouter>)
  expect(screen.queryByText('Manual · No aplica')).toBeNull()
  expect(screen.queryByText('Modelo 130')).toBeNull()
  expect(screen.getByText('Modelo 200')).toBeTruthy()
})

it('permite resolver una respuesta desconocida y volver a ella sin mezclar ejercicios', async () => {
  const onDirty = vi.fn()
  const { container } = render(<MemoryRouter><TaxSettings profile={a} target={{ path:'hacienda/2026/territory' }}
    visible onDirty={onDirty} /></MemoryRouter>)
  await waitFor(() => expect(container.querySelector('fieldset')?.disabled).toBe(false))
  const select = (id: string, value: string) => fireEvent.change(container.querySelector('[data-field="' + id + '"] select')!, { target: { value } })
  select('territory', 'common')
  select('income', 'professional')
  select('retained', 'unknown')
  fireEvent.click(screen.getByText('Guardar respuestas'))
  expect(readYear(localStorage.getItem(storageKey(a, 2026)))?.answers.retained).toEqual('unknown')
  select('retained', 'no')
  fireEvent.click(screen.getByText('Guardar respuestas'))
  expect(readYear(localStorage.getItem(storageKey(a, 2026)))?.answers.retained).toEqual('no')
  expect(localStorage.getItem(storageKey(a, 2027))).toBeNull()
  expect(onDirty).toHaveBeenLastCalledWith(false)
})

it('enfoca la pregunta pendiente al terminar la lectura y permite saltar al certificado', async () => {
  saveYear(storageKey(a, 2026), null, { ...answers, retained: 'unknown' }, {})
  const { container } = render(<MemoryRouter><TaxSettings profile={a} target={{ path:'hacienda/2026/retained' }}
    visible onDirty={vi.fn()} /></MemoryRouter>)
  await waitFor(() => expect(document.activeElement).toBe(container.querySelector('[data-field=retained] select')))
  fireEvent.click(screen.getByText('Ir al certificado y al acceso a la AEAT'))
  expect(document.activeElement).toBe(container.querySelector('.tax-identity'))
})

it('no revela en un nuevo perfil una prueba tardía, ni acredita autenticación por HTTPS', async () => {
  const certificate: Certificate = { holder: 'Titular A', issuer:'Emisor ficticio', expiresAt:'2029-01-01T00:00:00Z', status:'valid', match:'mismatch' }
  const at = '2026-12-01T00:00:00Z'
  const result: IdentityView = { certificate, linked:true, revision:'after',
    results: { local:{at,code:'trusted'},network:{at,code:'reachable'},identity:{at,code:'manual'} } }
  let finish: (r: IdentityView) => void = () => {}
  const later = new Promise<IdentityView>(ok => { finish = ok })
  const api: HaciendaBridge = {
    inspect: vi.fn(async id => ({ linked:id===a.id, revision:'first', certificate:id===a.id ? certificate : undefined })),
    check: vi.fn().mockResolvedValueOnce(result).mockReturnValue(later),
    select: vi.fn().mockResolvedValue({certificate:{ ...certificate,holder:'Otra identidad' },linked:true,revision:'change'}),
    import:vi.fn(),leave:vi.fn(),unlink:vi.fn(),
  }
  window.invoicesDesktop = { platform:'desktop',os:'darwin', nativeCommands:true, hacienda:api }
  const { rerender } = render(<IdentityPanel id={a.id!} />)
  await screen.findByText('Titular A', { selector:'dd' })
  expect(api.check).not.toHaveBeenCalled()
  const check = () => fireEvent.click(screen.getByText('Probar conexión con la AEAT'))
  check()
  await screen.findByText(/Autenticación pendiente de comprobación manual/)
  fireEvent.click(screen.getByText('Seleccionar del Llavero'))
  await screen.findByText('Otra identidad', { selector:'dd' })
  expect(screen.queryByText(/TLS válido/)).toBeNull()
  check()
  rerender(<IdentityPanel id={b.id!} />)
  await screen.findByText('Sin certificado vinculado.')
  await act(async () => { finish(result); await later })
  expect(screen.queryByText(/TLS válido/)).toBeNull()
  expect(screen.queryByText(/Titular A/)).toBeNull()
  expect(api.leave).toHaveBeenCalled()
})
