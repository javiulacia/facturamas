import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Invoice, Profile } from '../types'
import { newLine } from '../utils/billing'
import RepeatPlan from './RepeatPlan'

afterEach(cleanup)
const profile = { id: 'a'.repeat(24), type: 'company', defaultCurrency: 'EUR' } as Profile
const source = {
  id: 'b'.repeat(24), profileId: profile.id, issueDate: '2025-11-01', number: 'F-1', currency: 'EUR',
  client: { name: 'Taller Norte', taxId: 'DEMO' }, billingUnit: 'hours', grandTotal: 118.8,
  lines: [
    { ...newLine(profile), description: 'Descuento', quantity: -1, unitPrice: 20, vat: 10 },
    { ...newLine(profile), description: 'Soporte', quantity: 2, unitPrice: 64, vat: 10 },
  ],
} as Invoice

it('requires choosing a source, applies additional hours at a positive rate and keeps the original intact', () => {
  const review = vi.fn()
  const question = 'Repite la factura F-1'
  render(<RepeatPlan chat={{ profile, review }} reply={{ type: 'repeat', question, sources: [source] }} />)
  fireEvent.click(screen.getByText('Elegir F-1'))
  fireEvent.change(screen.getByLabelText(/Horas adicionales/), { target: { value: '-1' } })
  expect(screen.getByText('Revisar nueva factura')).toHaveProperty('disabled', true)
  expect(screen.getAllByRole('option')).toHaveLength(1)
  fireEvent.change(screen.getByLabelText(/Horas adicionales/), { target: { value: '1,5' } })
  expect(screen.getByText(/Total previsto/).textContent).toContain('224,40')
  expect(review).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Revisar nueva factura'))
  expect(review).toHaveBeenCalledWith('invoices', expect.objectContaining({
    sourceTaxId: source.client.taxId, prompt: question,
    repeat: expect.objectContaining({ lines: [expect.anything(), expect.anything(),
      expect.objectContaining({ quantity: 1.5, unitPrice: 64, lineTotal: 105.6 })] }),
  }))
  expect(source.lines).toHaveLength(2)
  fireEvent.click(screen.getByText('Volver al origen'))
  fireEvent.click(screen.getByText('Elegir F-1'))
  expect(screen.getByLabelText(/Horas adicionales/)).toHaveProperty('value', '')
})
