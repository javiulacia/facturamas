import { FilePlus2, LoaderCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import RecordList, { type Column } from '../components/RecordList'
import { apiError, invoiceSchedulesAPI } from '../services/api'
import type { InvoiceSchedule, Profile } from '../types'
import { dateInput, formatCurrency, formatDate } from '../utils'
import { previewDocument } from '../utils/billing'

function frequency(schedule: InvoiceSchedule) {
  const monthly = schedule.frequency === 'monthly'
  if (schedule.interval === 1) return monthly ? 'Mensual' : 'Semanal'
  return `Cada ${schedule.interval} ${monthly ? 'meses' : 'semanas'}`
}

const status = (schedule: InvoiceSchedule) => schedule.active ? 'Activa' : 'En pausa'
const nextDate = (schedule: InvoiceSchedule) => dateInput(schedule.nextRunDate) || dateInput(schedule.startDate)
const units = { hours: 'Horas', days: 'Días', service: 'Servicio' }
const searchText = (schedule: InvoiceSchedule) =>
  [schedule.name, schedule.client.name, schedule.client.taxId, frequency(schedule), status(schedule)].join(' ')

function scheduleColumns(company: boolean): Column<InvoiceSchedule>[] {
  const total = (row: InvoiceSchedule) => previewDocument(row.lines, row.billingUnit === 'service', company).grandTotal
  return [
    { label: 'Cliente', value: row => row.client.name },
    { label: 'Frecuencia', value: frequency },
    { label: 'Próxima emisión', value: nextDate, render: row =>
      <span className="whitespace-nowrap">{formatDate(nextDate(row))}</span> },
    { label: 'Total estimado', value: total, render: row =>
      <span className="whitespace-nowrap font-medium text-gray-900">{formatCurrency(total(row), row.currency)}</span> },
    { label: 'Estado', value: status, render: row => (
      <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${row.active
        ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>
        {status(row)}
      </span>
    ) },
  ]
}

export default function InvoiceSchedulesPage({ activeProfile }: { activeProfile: Profile }) {
  const columns = useMemo(() => scheduleColumns(activeProfile.type === 'company'), [activeProfile.type])
  const [generatingId, setGeneratingId] = useState<string | null>(null)

  async function generateDue(id: string, reload: () => Promise<void>) {
    setGeneratingId(id)
    try {
      const response = await invoiceSchedulesAPI.generateDueInvoices(id)
      const count = Number(response.data?.generatedCount || 0)
      await reload()
      alert(!count ? 'No hay facturas pendientes para esta programación.'
        : count === 1 ? '1 factura creada correctamente.' : `${count} facturas creadas correctamente.`)
    } catch (error) {
      alert(apiError(error, 'Error al crear las facturas pendientes'))
    } finally {
      setGeneratingId(null)
    }
  }

  return (
    <RecordList profile={activeProfile} title="Programaciones" path="/invoice-schedules" createLabel="Nueva programación"
      objectLabel="la programación" placeholder="Programación o cliente"
      load={invoiceSchedulesAPI.listSchedules} remove={invoiceSchedulesAPI.deleteSchedule}
      columns={columns} searchText={searchText} busy={!!generatingId}
      subtitle={row => `${units[row.billingUnit]} · ${row.lines.length} ${row.lines.length === 1 ? 'línea' : 'líneas'}`}
      extraAction={(row, reload, disabled) => (
        <button type="button" title="Crear pendientes" aria-label="Crear pendientes"
          disabled={!row.active || disabled} onClick={() => row.id && generateDue(row.id, reload)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-emerald-600">
          {generatingId === row.id ? <LoaderCircle size={16} className="animate-spin" /> : <FilePlus2 size={16} />}
        </button>
      )} />
  )
}
