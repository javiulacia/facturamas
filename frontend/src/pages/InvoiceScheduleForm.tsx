import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import { DocumentErrors, TaxOptions } from '../components/DocumentFields'
import LoadError from '../components/LoadError'
import RecordForm from '../components/RecordForm'
import type { AssistantDraft } from '../assistant/domain/documents'
import { DocumentAssistant, initialLine, useDocumentClients, type DocumentAssistantProps } from '../components/DocumentAssistant'
import { useDocument } from '../hooks/useDocument'
import { apiError, invoiceSchedulesAPI } from '../services/api'
import type { Client, InvoiceSchedule, Profile } from '../types'
import { dateInput, formatCurrency, getDefaultInvoiceDates } from '../utils'
import { clientSnapshot, newLine, previewDocument } from '../utils/billing'
import { formResolver } from '../utils/formResolver'
import { InvoiceScheduleSchema } from '../utils/validation'
import { useTabStatus } from '../workspace/refresh'

const label = 'block text-sm font-medium text-gray-700'
const field = 'mt-1 w-full rounded-md border border-gray-300 px-3 py-2'
const cell = 'w-full rounded border border-gray-300 px-2 py-1 text-sm'

function buildDefaultSchedule(profile: Profile, draft?: AssistantDraft): InvoiceSchedule {
  const rule = draft?.schedule
  const fixed = rule?.servicePrice
  const line = initialLine(profile, draft)
  return {
    name: draft?.concepto || '',
    client: clientSnapshot(),
    billingUnit: fixed == null ? 'hours' : 'service',
    lines: [fixed == null ? line : { ...line, quantity: 1, unitPrice: fixed }],
    notes: '',
    currency: profile.defaultCurrency || 'EUR',
    status: 'issued',
    frequency: rule?.frequency ?? 'monthly',
    interval: rule?.interval ?? 1,
    startDate: rule?.startDate ?? getDefaultInvoiceDates().issueDate,
    dueDays: draft ? draft.vencimientoDias ?? 0 : 30,
    active: !draft,
  }
}

type Props = DocumentAssistantProps & { activeProfile: Profile }

export default function InvoiceScheduleForm({ activeProfile, aiDraft, onAssistant }: Props) {
  const { id } = useParams()
  const navigate = useNavigate()
  const draft = !id && aiDraft?.schedule ? aiDraft : undefined
  const clientInput = useRef<HTMLInputElement>(null)
  const [showClients, setShowClients] = useState(false)
  const {
    control, register, handleSubmit, reset, setValue, setError, watch,
    formState: { errors, isDirty, dirtyFields, isSubmitting, defaultValues },
  } = useForm<InvoiceSchedule>({
    resolver: formResolver<InvoiceSchedule>(InvoiceScheduleSchema),
    defaultValues: buildDefaultSchedule(activeProfile, draft),
    shouldFocusError: false,
  })
  const { clients, clientsLoading, clientsFailed, reloadClients, clientSearch, setClientSearch } =
    useDocumentClients(true, activeProfile.id, draft, setValue)
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' })
  const values = watch()
  useTabStatus(isDirty || !!draft, id ? defaultValues?.name : undefined)

  const applyDocument = useCallback((schedule: InvoiceSchedule) => {
    reset({
      ...schedule,
      startDate: dateInput(schedule.startDate),
      nextRunDate: dateInput(schedule.nextRunDate),
      endDate: dateInput(schedule.endDate),
      notes: schedule.notes || '',
    })
    setClientSearch(schedule.client.name)
  }, [reset, setClientSearch])
  const { status, reload } = useDocument(id, invoiceSchedulesAPI.getSchedule, applyDocument, false)

  const company = activeProfile.type === 'company'
  const service = values.billingUnit === 'service'
  const unit = values.billingUnit === 'days' ? 'Días' : 'Horas'
  const { lines, totals, grandTotal } = previewDocument(values.lines, service, company)
  // A partially typed currency code cannot be passed to Intl.NumberFormat.
  const amount = (value: number) => /^[a-z]{3}$/i.test(values.currency)
    ? formatCurrency(value, values.currency)
    : value.toLocaleString('es-ES', { minimumFractionDigits: 2 })

  useEffect(() => {
    fields.forEach((_, index) => {
      if (company) setValue(`lines.${index}.withholding`, 0)
      if (service) setValue(`lines.${index}.quantity`, 1)
    })
  }, [fields, company, service, setValue])

  const matches = useMemo(() => {
    const term = clientSearch.trim().toLowerCase()
    if (!term) return clients.slice(0, 8)
    return clients.filter(client =>
      [client.name, client.taxId, client.address].some(value => value.toLowerCase().includes(term))
    ).slice(0, 8)
  }, [clientSearch, clients])

  function selectClient(client: Client) {
    setValue('client', clientSnapshot(client), { shouldDirty: true, shouldValidate: true })
    setClientSearch(client.name)
    setShowClients(false)
  }

  async function onSubmit({ nextRunDate, ...data }: InvoiceSchedule) {
    if (draft) {
      if (!data.client.id || !clients.some(client => client.id === data.client.id)) {
        setError('client', { type: 'validate' })
        clientInput.current?.focus()
        return
      }
      if (dateInput(data.startDate) < getDefaultInvoiceDates().issueDate) {
        setError('startDate', { type: 'validate', message: 'Elige hoy o una fecha posterior para evitar emisiones retroactivas.' })
        return
      }
      if (data.endDate && dateInput(data.endDate) < dateInput(data.startDate)) {
        setError('endDate', { message: 'La fecha de fin debe ser igual o posterior a la primera emisión.' })
        return
      }
    }
    try {
      const payload = {
        ...data,
        currency: data.currency || activeProfile.defaultCurrency || 'EUR',
        lines: data.lines.map(line => ({
          ...line,
          quantity: service ? 1 : line.quantity,
          withholding: company ? 0 : line.withholding,
        })),
        startDate: new Date(data.startDate).toISOString(),
        endDate: data.endDate ? new Date(data.endDate).toISOString() : undefined,
        // The schedule may have advanced while this tab was open. Leave the
        // server's next date intact unless the user explicitly changed it.
        ...(dirtyFields.nextRunDate && nextRunDate ? { nextRunDate: new Date(nextRunDate).toISOString() } : {}),
      }
      if (id) await invoiceSchedulesAPI.updateSchedule(id, payload)
      else await invoiceSchedulesAPI.createSchedule(payload)
      navigate('/invoice-schedules', { replace: true })
    } catch (error) {
      alert(apiError(error, 'Error al guardar la programación'))
    }
  }

  if (status === 'failed') return <LoadError name="la programación" retry={reload} />
  if (status === 'loading') return <p role="status" className="text-center text-gray-500">Cargando programación…</p>

  return (
    <RecordForm
      title={id ? 'Editar programación' : 'Nueva programación'}
      profile={activeProfile}
      onSubmit={handleSubmit(onSubmit, invalid => {
        // Focus once, including the client picker which isn't a registered text field.
        const line = Array.isArray(invalid.lines) ? invalid.lines.find(Boolean) : undefined
        const target = invalid.name?.ref ?? (invalid.client && clientInput.current) ??
          invalid.interval?.ref ?? invalid.startDate?.ref ?? invalid.dueDays?.ref ??
          line?.description?.ref ?? line?.quantity?.ref ?? line?.unitPrice?.ref
        if (target instanceof HTMLElement) target.focus()
      })}
      saving={isSubmitting}
      submitLabel={id ? 'Guardar cambios' : 'Crear programación'}
      backTo="/invoice-schedules"
    >
      {!id && <DocumentAssistant aiDraft={draft} onAssistant={onAssistant} />}
      <section className="space-y-4 rounded-lg bg-white p-4 shadow sm:p-6">
        <h2 className="text-xl font-semibold text-gray-900">Calendario de emisión</h2>
        {draft && <p className="text-sm text-amber-700" role="status">
          {values.active ? 'Al guardar se activará la emisión automática.' : 'La programación se guardará en pausa.'}
          {' '}Comprueba la fecha de la primera emisión y la frecuencia.
        </p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={label}>
            Nombre de la programación *
            <input {...register('name')} className={field} aria-required aria-invalid={!!errors.name} />
            {errors.name && <span className="mt-1 block text-sm text-red-500">{errors.name.message}</span>}
          </label>
          <div className="relative"
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShowClients(false) }}
            onKeyDown={event => { if (event.key === 'Escape') setShowClients(false) }}>
            <label className={label}>
              Cliente *
              <input ref={clientInput} value={clientSearch} className={field} placeholder="Busca un cliente guardado"
                autoComplete="off" aria-required aria-invalid={!!errors.client}
                onFocus={() => setShowClients(true)}
                onChange={event => {
                  setClientSearch(event.target.value)
                  setShowClients(true)
                  if (values.client.id || values.client.name) setValue('client', clientSnapshot(), { shouldDirty: true })
                }} />
            </label>
            {clientsFailed && <LoadError name="la lista de clientes" retry={reloadClients} />}
            {errors.client && <p className="mt-1 text-sm text-red-500">Selecciona un cliente de la lista.</p>}
            {showClients && !clientsFailed && (
              <div className="absolute z-10 mt-2 max-h-64 w-full overflow-y-auto rounded-md border border-gray-200 bg-white shadow-lg">
                {clientsLoading ? <p className="p-3 text-sm text-gray-500">Cargando clientes…</p>
                  : matches.length ? matches.map(client => (
                    <button key={client.id} type="button" onClick={() => selectClient(client)}
                      className="block w-full border-b px-4 py-2 text-left last:border-b-0 hover:bg-gray-50">
                      <p className="text-sm font-medium text-gray-900">{client.name}</p>
                      <p className="text-xs text-gray-500">{client.taxId} · {client.address}</p>
                    </button>
                  )) : (
                    <p className="p-3 text-sm text-gray-500">
                      No se encontraron clientes. <Link className="text-blue-600" to="/clients/new">Nuevo cliente</Link>
                    </p>
                  )}
              </div>
            )}
            {values.client.taxId && <p className="mt-1 text-xs text-gray-500">{values.client.taxId} · {values.client.address}</p>}
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-4">
          <label className={label}>
            Frecuencia *
            <select {...register('frequency')} aria-required className={field}>
              <option value="monthly">Mensual</option>
              <option value="weekly">Semanal</option>
            </select>
          </label>
          <label className={label}>
            Intervalo ({values.frequency === 'weekly' ? 'semanas' : 'meses'}) *
            <input type="number" min="1" aria-required aria-invalid={!!errors.interval}
              {...register('interval', { valueAsNumber: true })} className={field} />
          </label>
          <label className={label}>
            Primera emisión *
            <input type="date" aria-required aria-invalid={!!errors.startDate} {...register('startDate')} className={field} />
            {draft && errors.startDate && <span className="text-red-500">{errors.startDate.type === 'validate' ? errors.startDate.message : 'Indica la primera fecha de emisión.'}</span>}
          </label>
          {id && <label className={label}>
            Próxima emisión
            <input type="date" {...register('nextRunDate')} className={field} />
          </label>}
          <label className={label}>
            Fin de la programación
            <input type="date" {...register('endDate')} className={field} />
            {draft && errors.endDate && <span className="text-red-500">{errors.endDate.message}</span>}
          </label>
        </div>
        <label className="block text-sm text-gray-700">
          <input type="checkbox" {...register('active')} /> Activar emisión automática, incluidas las fechas pendientes
        </label>
      </section>

      <section className="space-y-4 rounded-lg bg-white p-4 shadow sm:p-6">
        <h2 className="text-xl font-semibold text-gray-900">Factura recurrente</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <label className={label}>
            Estado inicial
            <select {...register('status')} className={field}>
              <option value="issued">Emitida</option>
              <option value="paid">Pagada</option>
            </select>
          </label>
          <label className={label}>
            Vencimiento en días
            <input type="number" min="0" {...register('dueDays', { valueAsNumber: true })} className={field} />
          </label>
          <label className={label}>
            Facturar por
            <select {...register('billingUnit')} className={field}>
              <option value="hours">Horas</option>
              <option value="days">Días</option>
              <option value="service">Servicio</option>
            </select>
          </label>
          <label className={label}>
            Moneda
            <input {...register('currency')} pattern="[A-Za-z]{3}" placeholder={activeProfile.defaultCurrency || 'EUR'}
              title="Código de tres letras, como EUR" className={field} />
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm" aria-label="Líneas de factura">
            <thead className="bg-gray-100">
              <tr>
                <th className="text-left">Descripción</th>
                {!service && <th className="w-24 text-right">{unit}</th>}
                <th className="w-32 text-right">Precio</th>
                <th className="w-24 text-right">IVA</th>
                {!company && <th className="w-24 text-right">IRPF</th>}
                <th className="w-28 text-right">Total</th>
                <th className="w-12 text-center">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {fields.map((line, index) => (
                <tr key={line.id}>
                  <td>
                    <input {...register(`lines.${index}.description`)} aria-label="Descripción" placeholder="Descripción" className={cell} />
                  </td>
                  {!service && <td>
                    <input type="number" step="0.01" aria-label={unit} {...register(`lines.${index}.quantity`, { valueAsNumber: true })}
                      className={`${cell} no-spinner text-right`} />
                  </td>}
                  <td>
                    <input type="number" step="0.01" min="0" aria-label="Precio" {...register(`lines.${index}.unitPrice`, { valueAsNumber: true })}
                      className={`${cell} no-spinner text-right`} />
                  </td>
                  <td>
                    <select aria-label="IVA" {...register(`lines.${index}.vat`, { valueAsNumber: true })} className={`${cell} text-right`}>
                      <TaxOptions tax="IVA" initial={line.vat} />
                    </select>
                  </td>
                  {!company && <td>
                    <select aria-label="IRPF" {...register(`lines.${index}.withholding`, { valueAsNumber: true })} className={`${cell} text-right`}>
                      <TaxOptions tax="IRPF" initial={line.withholding} />
                    </select>
                  </td>}
                  <td className="text-right font-medium text-gray-900">{amount(lines[index]?.lineTotal ?? 0)}</td>
                  <td className="text-center">
                    <button type="button" onClick={() => remove(index)} aria-label="Eliminar línea" title="Eliminar línea"
                      className="inline-flex items-center rounded-md p-1 text-red-600 hover:text-red-900">
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button type="button" onClick={() => append(newLine(activeProfile))}
          className="rounded-md bg-blue-50 px-4 py-2 text-sm font-medium text-blue-600 hover:bg-blue-100">
          + Añadir línea
        </button>
        <div className="grid gap-6 border-t pt-4 sm:grid-cols-2">
          <label className={label}>
            Notas
            <textarea {...register('notes')} rows={3} className={field} />
          </label>
          <div className="ml-auto w-full max-w-sm space-y-2 text-sm tabular-nums">
            <div className="flex justify-between"><span className="text-gray-600">Subtotal</span>{amount(totals.subtotal)}</div>
            <div className="flex justify-between"><span className="text-gray-600">IVA</span>{amount(totals.vatAmount)}</div>
            {!company && <div className="flex justify-between"><span className="text-gray-600">IRPF</span>{amount(-totals.withholdingAmount || 0)}</div>}
            <div className="flex flex-wrap justify-between border-t pt-2 text-base font-bold"><span>Total estimado</span>{amount(grandTotal)}</div>
          </div>
        </div>
      </section>
      <DocumentErrors errors={errors} />
    </RecordForm>
  )
}
