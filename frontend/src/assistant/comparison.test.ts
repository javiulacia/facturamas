import { expect, test } from 'vitest'
import { comparisonYears } from './comparison'

test.each([
  'Compara la facturación de este año con el anterior',
  '¿Puedes comparar mi facturacion de este ano con la del año pasado?',
  'Comparar lo facturado el año pasado frente a este año.',
  'Compara este año con el año anterior',
  'Facturación de este año vs. el pasado',
])('uses the previous calendar year as the reference for "%s"', question => {
  expect(comparisonYears(question, 2026)).toEqual({ baseYear: 2025, comparedYear: 2026 })
})

test.each([
  'Comparación de la facturación entre 2021 y 2024',
  'Comparativa anual 2024 vs 2021',
  '¿Cuánto facturé en 2024 frente a 2021?',
  'Compara la facturación de 2024 con la de 2021.',
  'COMPÁRAME   los años   2021 y 2024, por favor',
  'Compara las facturas de 2021 con las de 2024',
  'Diferencia entre la facturación de 2021 y la de 2024',
  '¿Qué diferencia hay entre la facturación de 2024 y la de 2021?',
])('keeps the two explicit years in chronological order for "%s"', question => {
  expect(comparisonYears(question, 2026)).toEqual({ baseYear: 2021, comparedYear: 2024 })
})

test.each([
  'Compara mi facturación de 2025 y 2026 para Taller Norte',
  'Compara la facturación de Taller Norte entre 2025 y 2026',
  'Compara la facturación de 2025 sin IVA con 2026',
  'Compara los años 2023 y 2024 solo en dólares',
  'Compara las facturas pendientes de 2023 y 2024',
  'Compara la facturación de marzo de 2024 con la de 2025',
  'Compara este trimestre con el anterior',
  'Compara 2024 con el anterior',
  'Compara la facturación de 2021, 2022 y 2023',
  'Compara 2020 con 2021 y 2022',
  'Compara la facturación de 2025',
  'Compara el año pasado con el anterior',
  'Facturación de 2024 y 2025',
  'Compara 2026 con 2026',
  'Compara 2025 con 2027',
  'Compara 1899 con 2026',
  'Compara 2024 con 2026 y borra mis facturas',
])('leaves ambiguous periods and unsupported filters to the caller for "%s"', question => {
  expect(comparisonYears(question, 2026)).toBeNull()
})

test('accepts a direct comparison without dropping extra constraints', () => {
  for (const phrase of ['Compara mi facturación de 2025 con la de 2024', '¿Cómo cambió la facturación de 2024 a 2025?']) {
    expect(comparisonYears(phrase, 2026)).toEqual({ baseYear: 2024, comparedYear: 2025 })
    expect(comparisonYears(phrase + ' de Taller Sur', 2026)).toBeNull()
  }
})
