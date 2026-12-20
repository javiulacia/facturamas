import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { estimateModules, modulesCSV } from './moduleEstimate'
import { downloadFile } from '../utils/download'
import { Modules } from './Modules'

const books = vi.hoisted(() => ({ data: { config: { regime: 'objective', activity: 'Taller' } },
  profile: { name: 'Perfil de prueba', id: 'demo' }, submit: vi.fn() }))
vi.mock('./books', () => ({ useBooks: () => books }))
vi.mock('../utils/download', () => ({ downloadFile: vi.fn() }))

const input = { name: 'Superficie', units: '2,5', rate: '3,01' }

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  books.data.config.regime = 'objective'
})

test('calcula cada módulo al céntimo y aplica reducciones y ajustes con signo', () => {
  const result = estimateModules([input, { name: 'Equipos', units: '1.0001', rate: '50' }], '1,10', '-0,30')
  expect(result.valid).toBe(true)
  expect(result.lines.map(row => row.amount)).toEqual([753, 5001])
  expect(result.gross).toBe(5754)
  expect(result.result).toBe(5614)
  expect(estimateModules([input], '', '+2').result).toBe(953)
})

test('rechaza módulos incompletos, importes negativos, precisión excesiva y cantidades fuera de rango', () => {
  for (const patch of [{ name: ' ' }, { rate: '-1' }, { units: '-1' }, { units: '1e3' }, { units: '1,00001' },
    { rate: '1.001' }, { units: '99999999999999', rate: '999999999' }]) {
    expect(estimateModules([{ ...input, ...patch }], '', '').valid).toBe(false)
  }
  expect(estimateModules([], '', '').valid).toBe(false)
  expect(estimateModules([input], '-5', '').valid).toBe(false)
  expect(estimateModules([input], '', '1,001').valid).toBe(false)
})

test('el CSV protege el texto introducido, mantiene las unidades y detalla cada ajuste', () => {
  const result = estimateModules([{ ...input, name: '=2+2' }], '1', '0,5')
  const file = modulesCSV(result, '@demo', 'Taller', '2026')
  expect(file).toContain("'=2+2")
  expect(file).toContain("'@demo")
  expect(file).toContain('"2,5";3,01;7,53')
  expect(file).toContain('"Reducciones";"";"";-1,00')
  expect(file).toContain('"Rendimiento estimado";"";"";7,03')
})

test('limita la hoja a estimación objetiva', () => {
  books.data.config.regime = 'company'
  render(<MemoryRouter><Modules /></MemoryRouter>)
  expect(screen.getByText('Ver configuración contable').getAttribute('href')).toBe('/accounting-setup')
  expect(screen.queryByText('Añadir módulo')).toBeNull()
})

test('sólo descarga datos locales y permite añadir y quitar filas', () => {
  render(<MemoryRouter><Modules /></MemoryRouter>)
  const button = screen.getByRole('button', { name: 'Descargar hoja CSV' })
  expect(button.matches(':disabled')).toBe(true)
  for (const [label, value] of [['Ejercicio', '2026'], ['Módulo 1', input.name], ['Unidades', input.units], ['€/unidad', input.rate]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByText('Añadir módulo'))
  expect(button.matches(':disabled')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar módulo 2' }))
  fireEvent.click(button)
  expect(downloadFile).toHaveBeenCalledWith(expect.any(Blob), 'Simulacion-modulos-2026.csv')
  expect(books.submit).not.toHaveBeenCalled()
})
