// @vitest-environment node
import { expect, test } from 'vitest'
import { newProfileSchema, suggestedSeries } from './newProfile'

const example = {
  type: 'company', name: '  Ejemplo SL  ', taxId: ' B12345678 ', country: 'España',
  postalCode: '01001', address: 'Calle del Río 5', city: 'Vitoria', email: 'correo@example.com', defaultSeries: 'A',
}

test('El alta limpia los datos fiscales y solo envía los campos del nuevo perfil', () => {
  const values = newProfileSchema.parse({ ...example, id: 'existing', isDefault: true, sequenceCounter: 10 })
  expect(values).toEqual({ ...example, name: 'Ejemplo SL', taxId: 'B12345678' })
  expect(newProfileSchema.parse({ ...example, type: 'self_employed' }).type).toBe('self_employed')
})

test('El alta necesita un tipo válido y datos de facturación completos', () => {
  for (const key of Object.keys(example)) {
    expect(newProfileSchema.safeParse({ ...example, [key]: '   ' }).success).toBe(false)
  }
  expect(newProfileSchema.safeParse({ ...example, type: 'other' }).success).toBe(false)
  expect(newProfileSchema.safeParse({ ...example, email: 'ninguno' }).success).toBe(false)
})

test('La serie sugerida sigue el tipo de perfil y el año local', () => {
  expect(suggestedSeries('company', new Date(2027, 0, 1))).toBe('SOC-2027')
  expect(suggestedSeries('self_employed', new Date(2028, 0, 1))).toBe('2028')
})
