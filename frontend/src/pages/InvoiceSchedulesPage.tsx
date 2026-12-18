import { useTabStatus } from '../workspace/refresh'
import { useCollection } from '../hooks/useCollection'
import LoadError from '../components/LoadError'
import { DocumentErrors, TaxOptions } from '../components/DocumentFields'
import { clientSnapshot, newLine, previewDocument } from '../utils/billing'
import { useEffect, useMemo, useState } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { formResolver } from '../utils/formResolver'
import { apiError, clientsAPI, invoiceSchedulesAPI } from '../services/api'
import { Client, InvoiceSchedule, Profile } from '../types'
import { InvoiceScheduleSchema } from '../utils/validation'
import { dateInput, formatCurrency, formatDate, getDefaultInvoiceDates } from '../utils'

interface InvoiceSchedulesPageProps {
  activeProfile: Profile | null
}

function getBillingUnitLabel(unit?: InvoiceSchedule['billingUnit']) {
  if (unit === 'service') return 'Servicio'
  return unit === 'days' ? 'Días' : 'Horas'
}

function buildDefaultSchedule(profile: Profile | null): InvoiceSchedule {
  return {
    name: '',
    client: clientSnapshot(),
    billingUnit: 'hours',
    lines: [newLine(profile)],
    notes: '',
    currency: profile?.defaultCurrency || 'EUR',
    status: 'issued',
    frequency: 'monthly',
    interval: 1,
    startDate: getDefaultInvoiceDates().issueDate,
    dueDays: 30,
    active: true,
  }
}

export default function InvoiceSchedulesPage({ activeProfile }: InvoiceSchedulesPageProps) {
  const { rows: schedules, loading, failed, reload } = useCollection(invoiceSchedulesAPI.listSchedules)
  const { rows: clients, failed: clientsFailed, reload: reloadClients } = useCollection(clientsAPI.listClients)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [generatingId, setGeneratingId] = useState<string | null>(null)
  const [clientSearch, setClientSearch] = useState('')

  const isCompanyProfile = activeProfile?.type === 'company'

  const { control, register, handleSubmit, reset, setValue, watch, formState: { errors, isDirty } } = useForm<InvoiceSchedule>({
    resolver: formResolver<InvoiceSchedule>(InvoiceScheduleSchema),
    defaultValues: buildDefaultSchedule(activeProfile),
  })

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'lines',
  })

  const values = watch()
  const isServiceBilling = values.billingUnit === 'service'

  const { lines } = previewDocument(values.lines, isServiceBilling, isCompanyProfile)
  useTabStatus(isDirty)

  useEffect(() => {
    if (!isCompanyProfile) return
    fields.forEach((_, index) => {
      setValue(`lines.${index}.withholding`, 0)
    })
  }, [fields, isCompanyProfile, setValue])

  useEffect(() => {
    if (!isServiceBilling) return
    fields.forEach((_, index) => {
      setValue(`lines.${index}.quantity`, 1)
    })
  }, [fields, isServiceBilling, setValue])

  const filteredClients = useMemo(() => {
    const term = clientSearch.trim().toLowerCase()
    if (!term) return clients.slice(0, 8)
    return clients.filter((client) =>
      client.name.toLowerCase().includes(term) ||
      client.taxId.toLowerCase().includes(term) ||
      client.address.toLowerCase().includes(term)
    ).slice(0, 8)
  }, [clientSearch, clients])

  const onSubmit = async (data: InvoiceSchedule) => {
    try {
      setSaving(true)
      const payload = {
        ...data,
        lines: data.lines.map((line) => ({
          ...line,
          quantity: data.billingUnit === 'service' ? 1 : line.quantity,
          withholding: isCompanyProfile ? 0 : line.withholding,
        })),
        startDate: data.startDate instanceof Date ? data.startDate.toISOString() : new Date(data.startDate).toISOString(),
        nextRunDate: data.nextRunDate ? (data.nextRunDate instanceof Date ? data.nextRunDate.toISOString() : new Date(data.nextRunDate).toISOString()) : undefined,
        endDate: data.endDate ? (data.endDate instanceof Date ? data.endDate.toISOString() : new Date(data.endDate).toISOString()) : undefined,
      }

      if (editingId) {
        await invoiceSchedulesAPI.updateSchedule(editingId, payload)
      } else {
        await invoiceSchedulesAPI.createSchedule(payload)
      }

      reset(buildDefaultSchedule(activeProfile))
      setEditingId(null)
      setClientSearch('')
      await reload()
    } catch (error) {
      alert(apiError(error, 'Error al guardar la programación'))
    } finally {
      setSaving(false)
    }
  }

  const handleEdit = (schedule: InvoiceSchedule) => {
    if (saving || (isDirty && !window.confirm('¿Descartar los cambios sin guardar?'))) return
    setEditingId(schedule.id || null)
    setClientSearch(schedule.client.name)
    reset({
      ...schedule,
      startDate: dateInput(schedule.startDate),
      nextRunDate: dateInput(schedule.nextRunDate),
      endDate: dateInput(schedule.endDate),
    })
  }

  const handleDelete = async (schedule: InvoiceSchedule) => {
    if (!schedule.id) return
    if (!window.confirm(`¿Eliminar la programación ${schedule.name}?`)) return
    try {
      await invoiceSchedulesAPI.deleteSchedule(schedule.id)
      await reload()
      if (editingId === schedule.id) {
        reset(buildDefaultSchedule(activeProfile))
        setEditingId(null)
        setClientSearch('')
      }
    } catch (error) {
      alert(apiError(error, 'Error al eliminar la programación'))
    }
  }

  const handleGenerateDue = async (schedule: InvoiceSchedule) => {
    if (!schedule.id) return

    try {
      setGeneratingId(schedule.id)
      const response = await invoiceSchedulesAPI.generateDueInvoices(schedule.id)
      const generatedCount = Number(response.data?.generatedCount || 0)
      await reload()

      if (generatedCount === 0) {
        alert('No hay facturas pendientes para esta programación.')
        return
      }

      alert(`${generatedCount} factura${generatedCount === 1 ? '' : 's'} creada${generatedCount === 1 ? '' : 's'} correctamente.`)
    } catch (error) {
      alert(apiError(error, 'Error al crear las facturas pendientes'))
    } finally {
      setGeneratingId(null)
    }
  }

  const selectClient = (client: Client) => {
    setValue('client', clientSnapshot(client), { shouldDirty: true, shouldValidate: true })
    setClientSearch(client.name)
  }

  return (
    <div className="grid gap-6 xl:grid-cols-[460px_minmax(0,1fr)]">
      <form onSubmit={handleSubmit(onSubmit)} className="rounded-lg bg-white p-4 shadow sm:p-6">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900">{editingId ? 'Editar programación' : 'Programar facturas'}</h1>
          <p className="mt-2 text-sm text-gray-500">Crea facturas recurrentes semanales o mensuales para el perfil activo.</p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700">Nombre de la programación *</label>
            <input {...register('name')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            {errors.name?.message && <p className="mt-1 text-sm text-red-500">{errors.name.message}</p>}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700">Cliente *</label>
            {clientsFailed && <LoadError name="la lista de clientes" retry={reloadClients} />}
            <input type="hidden" {...register('client.id')} />
            <input type="hidden" {...register('client.name')} />
            <input type="hidden" {...register('client.taxId')} />
            <input type="hidden" {...register('client.address')} />
            <input type="hidden" {...register('client.city')} />
            <input type="hidden" {...register('client.postalCode')} />
            <input type="hidden" {...register('client.country')} />
            <input type="hidden" {...register('client.email')} />
            <input
              value={clientSearch}
              onChange={(event) => {
                setClientSearch(event.target.value)
                if (values.client.id || values.client.name) {
                  setValue('client', clientSnapshot(), { shouldDirty: true })
                }
              }}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2"
              placeholder="Busca un cliente guardado"
            />
            {filteredClients.length > 0 && (
              <div className="mt-2 max-h-48 overflow-y-auto rounded-md border border-gray-200">
                {filteredClients.map((client) => (
                  <button
                    key={client.id}
                    type="button"
                    onClick={() => selectClient(client)}
                    className="block w-full border-b border-gray-100 px-3 py-3 text-left last:border-b-0 hover:bg-gray-50"
                  >
                    <p className="text-sm font-medium text-gray-900">{client.name}</p>
                    <p className="text-xs text-gray-500">{client.taxId}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700">Frecuencia *</label>
              <select {...register('frequency')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2">
                <option value="monthly">Mensual</option>
                <option value="weekly">Semanal</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700">Cada cuánto *</label>
              <input type="number" {...register('interval', { valueAsNumber: true })} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700">Primera emisión *</label>
              <input type="date" {...register('startDate')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            </div>
            {editingId && (
              <div>
                <label className="block text-sm font-medium text-gray-700">Próxima emisión *</label>
                <input type="date" {...register('nextRunDate')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-gray-700">Vencimiento en días</label>
              <input type="number" {...register('dueDays', { valueAsNumber: true })} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700">Fin de la programación</label>
              <input type="date" {...register('endDate')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700">Estado inicial</label>
              <select {...register('status')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2">
                <option value="issued">Emitida</option>
                <option value="paid">Pagada</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700">Facturar por</label>
              <select {...register('billingUnit')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2">
                <option value="hours">Horas</option>
                <option value="days">Días</option>
                <option value="service">Servicio</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700">Moneda</label>
              <input {...register('currency')} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
            </div>
          </div>

          <div className="space-y-3">
            <p className="text-sm font-medium text-gray-700">Líneas</p>
            {fields.map((field, index) => (
              <div key={field.id} className="grid grid-cols-1 gap-3 rounded-md border border-gray-200 p-3">
                <input {...register(`lines.${index}.description`)} placeholder="Descripción" className="rounded-md border border-gray-300 px-3 py-2" />
                <div className={`grid gap-3 ${isCompanyProfile ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-4'}`}>
                  {!isServiceBilling && (
                    <input
                      type="number"
                      step="0.01"
                      {...register(`lines.${index}.quantity`, { valueAsNumber: true })}
                      placeholder={getBillingUnitLabel(values.billingUnit)}
                      className="rounded-md border border-gray-300 px-3 py-2"
                    />
                  )}
                  {isServiceBilling && (
                    <input type="hidden" {...register(`lines.${index}.quantity`, { valueAsNumber: true })} />
                  )}
                  <input type="number" step="0.01" {...register(`lines.${index}.unitPrice`, { valueAsNumber: true })} placeholder="Precio" className="rounded-md border border-gray-300 px-3 py-2" />
                  <select {...register(`lines.${index}.vat`, { valueAsNumber: true })} className="rounded-md border border-gray-300 px-3 py-2">
                    <TaxOptions tax="IVA" initial={field.vat} label />
                  </select>
                  {!isCompanyProfile ? (
                    <select {...register(`lines.${index}.withholding`, { valueAsNumber: true })} className="rounded-md border border-gray-300 px-3 py-2">
                      <TaxOptions tax="IRPF" initial={field.withholding} label />
                    </select>
                  ) : (
                    <input type="hidden" {...register(`lines.${index}.withholding`, { valueAsNumber: true })} />
                  )}
                </div>
                <p className="text-sm text-gray-500">
                  Total estimado: {formatCurrency(lines[index]?.lineTotal ?? 0, values.currency)}
                </p>
                <button type="button" onClick={() => remove(index)} className="text-left text-sm font-medium text-red-600 hover:text-red-700">Eliminar línea</button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => append(newLine(activeProfile))}
              className="rounded-md bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
            >
              + Añadir línea
            </button>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700">Notas</label>
            <textarea {...register('notes')} rows={3} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
          </div>
        </div>

        <label className="mt-5 block text-sm text-gray-700">
          <input type="checkbox" {...register('active')} /> Activar emisión automática, incluidas las fechas pendientes
        </label>
        <DocumentErrors errors={errors} />
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button type="submit" disabled={saving} className="flex-1 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-blue-300">
            {saving ? 'Guardando...' : editingId ? 'Guardar cambios' : 'Crear programación'}
          </button>
          <button
            type="button"
            onClick={() => {
              reset(buildDefaultSchedule(activeProfile))
              setEditingId(null)
              setClientSearch('')
            }}
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Limpiar
          </button>
        </div>
      </form>

      <div className="rounded-lg bg-white p-4 shadow sm:p-6">
        <div className="mb-6">
          <h2 className="text-2xl font-bold text-gray-900">Programaciones</h2>
          <p className="mt-2 text-sm text-gray-500">{schedules.length} programaciones en este perfil</p>
        </div>

        {loading ? (
          <div className="text-center text-gray-500">Cargando programaciones...</div>
        ) : failed ? (
          <LoadError name="la lista de programaciones" retry={reload} />
        ) : schedules.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center text-gray-500">
            Todavía no hay programaciones automáticas.
          </div>
        ) : (
          <div className="space-y-4">
            {schedules.map((schedule) => (
              <div key={schedule.id} className="rounded-lg border border-gray-200 p-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-2">
                    <h3 className="text-lg font-semibold text-gray-900">{schedule.name} · {schedule.active ? 'Activa' : 'En pausa'}</h3>
                    <p className="text-sm text-gray-600">{schedule.client.name}</p>
                    <p className="text-sm text-gray-500">
                      {schedule.frequency === 'monthly' ? 'Mensual' : 'Semanal'} cada {schedule.interval} · próxima emisión {schedule.nextRunDate ? formatDate(schedule.nextRunDate) : formatDate(schedule.startDate)}
                    </p>
                    <p className="text-sm text-gray-500">Facturar por {getBillingUnitLabel(schedule.billingUnit)}</p>
                    <p className="text-sm text-gray-500">
                      {schedule.lines.length} líneas · total estimado {formatCurrency(previewDocument(schedule.lines, schedule.billingUnit === 'service', isCompanyProfile).grandTotal, schedule.currency)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleGenerateDue(schedule)}
                      disabled={!schedule.active || !!generatingId || saving}
                      className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:bg-emerald-300"
                    >
                      {generatingId === schedule.id ? 'Creando...' : 'Crear pendientes'}
                    </button>
                    <button type="button" onClick={() => handleEdit(schedule)} className="rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">Editar</button>
                    <button type="button" onClick={() => handleDelete(schedule)} className="rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700">Eliminar</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
