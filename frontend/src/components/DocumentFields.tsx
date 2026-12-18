import type { FieldErrors } from 'react-hook-form'
import type { Budget, Invoice, InvoiceSchedule } from '../types'

const rates = { IVA: [21, 10, 4, 0], IRPF: [15, 7, 0] }

export function TaxOptions({ tax, initial, label = false }: { tax: keyof typeof rates; initial: number; label?: boolean }) {
  const options = rates[tax]
  const custom = Number.isFinite(initial) && !options.includes(initial)
  return (custom ? [initial, ...options] : options).map(rate => (
    <option key={rate} value={rate}>{label && tax + ' '}{rate}%</option>
  ))
}

export function DocumentErrors({ errors }: { errors: FieldErrors<Invoice | Budget | InvoiceSchedule> }) {
  if (!Object.keys(errors).length) return null
  return <div role="alert" className="text-sm text-red-600">
    {errors.client && <p>Selecciona un cliente guardado con sus datos fiscales completos.</p>}
    {errors.lines && <p>Revisa las líneas. Indica una descripción, una cantidad distinta de cero y un precio igual o superior a cero.</p>}
    {Object.keys(errors).some(key => key !== 'client' && key !== 'lines') &&
      <p>Revisa los campos obligatorios y las fechas antes de guardar.</p>}
  </div>
}
