import { LineWriting, PaymentReminder } from '../assistant/Writing'
import { useTabStatus } from '../workspace/refresh'
import type { AssistantDraft } from '../assistant/domain/documents'
import { deadline, DocumentAssistant, draftLineError, initialBilling, useDocumentClients, type DocumentAssistantProps } from '../components/DocumentAssistant'
import { useDocument } from '../hooks/useDocument'
import LoadError from '../components/LoadError'
import { DocumentErrors, TaxOptions } from '../components/DocumentFields'
import { clientSnapshot, matchClientId, newLine, previewDocument } from '../utils/billing'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useFieldArray, useForm } from 'react-hook-form'
import { formResolver } from '../utils/formResolver'
import { apiError, invoicesAPI } from '../services/api'
import { BillingUnit, Client, Invoice, Profile } from '../types'
import { InvoiceSchema } from '../utils/validation'
import { dateInput, formatCurrency, formatDate, getDefaultInvoiceDates } from '../utils'

interface InvoiceFormProps extends DocumentAssistantProps {
  activeProfile: Profile | null
  settings: Profile | null
  mode: 'create' | 'view' | 'edit'
}

function FieldValue({ label, value }: { label: string; value?: string }) {
  return (
    <div>
      <p className="text-sm font-medium text-gray-500">{label}</p>
      <p className="mt-1 text-base text-gray-900 whitespace-pre-wrap">{value || 'Sin datos'}</p>
    </div>
  )
}

function getDefaultInvoice(settings: Profile | null, draft?: AssistantDraft): Invoice {
  const { issueDate } = getDefaultInvoiceDates()
  return {
    issueDate,
    dueDate: deadline(issueDate, draft?.vencimientoDias),
    status: 'issued',
    ...initialBilling(settings, draft),
    client: clientSnapshot(),
    notes: '',
  }
}

function formatClientAddress(client?: Partial<Client>) {
  if (!client) return ''

  const location = [client.postalCode, client.city].filter(Boolean).join(' ')
  return [client.address, location, client.country].filter(Boolean).join(', ')
}

function getBillingUnitLabel(unit?: BillingUnit) {
  if (unit === 'service') return 'Servicio'
  return unit === 'days' ? 'Días' : 'Horas'
}

function getCurrencySuffix(currency?: string) {
  if (currency === 'EUR' || !currency) return '€'
  return currency
}

export default function InvoiceForm({ activeProfile, settings, mode, aiDraft, onAssistant }: InvoiceFormProps) {
  const { id } = useParams()
  const navigate = useNavigate()
  const isReadOnly = mode === 'view'
  const isEditing = mode === 'edit'
  const draft = mode === 'create' ? aiDraft : undefined
  const draftError = draftLineError(draft)
  const autoDueDate = useRef(true)
  const issuanceKey = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [legacyDraft, setLegacyDraft] = useState(false)
  const [pdfUrl, setPdfUrl] = useState('')
  const [showClientResults, setShowClientResults] = useState(false)
  const [clientSelectionError, setClientSelectionError] = useState('')
  const isCompanyProfile = activeProfile?.type === 'company'

  const refreshPdf = useCallback(() => {
    if (!id) return
    const nextPdfUrl = invoicesAPI.getInvoicePdfUrl(id, activeProfile?.id)
    const separator = nextPdfUrl.includes('?') ? '&' : '?'
    setPdfUrl(`${nextPdfUrl}${separator}t=${Date.now()}`)
  }, [id, activeProfile?.id])

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { isDirty, errors },
  } = useForm<Invoice>({
    resolver: formResolver<Invoice>(InvoiceSchema),
    defaultValues: getDefaultInvoice(settings, draft),
  })

  const { clients, clientsFailed, reloadClients, clientSearch, setClientSearch } =
    useDocumentClients(!isReadOnly && !draftError, activeProfile?.id, draft, setValue)
  const { fields, append, remove } = useFieldArray({
    control,
    name: 'lines',
  })

  const values = watch()
  useTabStatus(!draftError && mode !== 'view' && (isDirty || !!draft), values.number)
  const isServiceBilling = values.billingUnit === 'service'
  const { lines, totals, grandTotal } = previewDocument(values.lines, isServiceBilling, isCompanyProfile, isReadOnly ? values : undefined)

  const filteredClients = useMemo(() => {
    const term = clientSearch.trim().toLowerCase()
    if (!term) return clients.slice(0, 8)

    return clients
      .filter((client) =>
        client.name.toLowerCase().includes(term) ||
        client.taxId.toLowerCase().includes(term) ||
        client.address.toLowerCase().includes(term)
      )
      .slice(0, 8)
  }, [clients, clientSearch])

  const applyDocument = useCallback((invoice: Invoice) => {
    // Historical records may be drafts even though new invoices can only
    // be issued or paid. Never turn a deep link into an implicit issuance.
    const unsupported = invoice.status !== 'issued' && invoice.status !== 'paid'
    setLegacyDraft(unsupported)
    if (unsupported) return
    reset({
      ...invoice,
      issueDate: dateInput(invoice.issueDate),
      dueDate: dateInput(invoice.dueDate),
      notes: invoice.notes || '',
    })
    setClientSearch(invoice.client?.name || '')
    setClientSelectionError('')
    refreshPdf()
  }, [reset, refreshPdf, setClientSearch])
  const { status, reload } = useDocument(id, invoicesAPI.getInvoice, applyDocument, isReadOnly)

  useEffect(() => {
    if (!isServiceBilling || isReadOnly) return
    fields.forEach((_, index) => setValue(`lines.${index}.quantity`, 1))
  }, [fields, isServiceBilling, isReadOnly, setValue])

  useEffect(() => {
    if (isReadOnly || values.client.id) return
    const id = matchClientId(clients, values.client.taxId)
    if (id) setValue('client.id', id)
  }, [clients, isReadOnly, values.client.id, values.client.taxId, setValue])

  const onSubmit = async (data: Invoice) => {
    try {
      setSaving(true)

      if (!data.client?.id) {
        setClientSelectionError('Debes seleccionar un cliente guardado antes de crear la factura.')
        setSaving(false)
        return
      }

      const invoiceData = {
        ...data,
        lines: data.lines.map((line) => ({
          ...line,
          quantity: data.billingUnit === 'service' ? 1 : line.quantity,
          vat: line.vat,
          withholding: isCompanyProfile ? 0 : line.withholding,
        })),
        issueDate: data.issueDate instanceof Date ? data.issueDate.toISOString() : new Date(data.issueDate).toISOString(),
        dueDate: data.dueDate ? (data.dueDate instanceof Date ? data.dueDate.toISOString() : new Date(data.dueDate).toISOString()) : undefined,
      }

      if (isEditing && id) {
        await invoicesAPI.updateInvoice(id, invoiceData)
        navigate(`/invoices/${id}`, { replace: true })
        return
      }

      // Reuse the key on double submit and after a lost response. A different
      // payload with the same key is rejected if the sale already exists.
      issuanceKey.current ??= crypto.randomUUID()
      const response = await invoicesAPI.createInvoice(invoiceData, issuanceKey.current)
      if (response.data?.id) {
        navigate(`/invoices/${response.data.id}`, { replace: true })
      } else {
        navigate('/invoices', { replace: true })
      }
    } catch (error) {
      alert(apiError(error, 'No se pudo guardar la factura.'))
    } finally {
      setSaving(false)
    }
  }

  const selectClient = (client: Client) => {
    setValue('client', clientSnapshot(client), { shouldDirty: true, shouldValidate: true })
    setClientSearch(client.name)
    setShowClientResults(false)
    setClientSelectionError('')
  }

  if (draftError) return <p role="alert">{draftError}</p>
  if (status === 'failed') return <LoadError name="la factura" retry={reload} />
  if (legacyDraft && id) return <p role="alert">Este documento no consta como emitido. Se conserva en los datos del perfil y no se puede editar como factura emitida.</p>
  if (status === 'loading') {
    return <div className="text-center text-gray-500">Cargando factura...</div>
  }

  if (isReadOnly) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 rounded-lg bg-white p-4 shadow sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-blue-600">Detalle de factura</p>
            <h1 className="mt-1 text-3xl font-bold text-gray-900">{values.number || 'Factura'}</h1>
            <p className="mt-2 text-sm text-gray-500">
              Emitida el {values.issueDate ? formatDate(values.issueDate) : '-'}
            </p>
            {activeProfile && <p className="mt-1 text-sm text-gray-500">Entidad emisora: {activeProfile.name}</p>}
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => navigate('/invoices')}
              className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Volver
            </button>
            <button
              type="button"
              onClick={() => navigate(`/invoices/${id}/edit`)}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              Editar
            </button>
          </div>
        </div>

        <PaymentReminder profileId={activeProfile?.id} invoice={values} />

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_520px]">
          <div className="space-y-6">
            <div className="rounded-lg bg-white p-4 shadow sm:p-6">
              <h2 className="mb-4 text-xl font-semibold text-gray-900">Cliente</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldValue label="Nombre" value={values.client?.name} />
                <FieldValue label="NIF/CIF" value={values.client?.taxId} />
                <FieldValue label="Dirección" value={values.client?.address} />
                <FieldValue label="Email" value={values.client?.email} />
              </div>
            </div>

            <div className="rounded-lg bg-white p-4 shadow sm:p-6">
              <h2 className="mb-4 text-xl font-semibold text-gray-900">Detalles de la factura</h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FieldValue label="Número" value={values.number} />
                <FieldValue label="Estado" value={values.status === 'paid' ? 'Pagada' : 'Emitida'} />
                <FieldValue label="Fecha de emisión" value={values.issueDate ? formatDate(values.issueDate) : ''} />
                <FieldValue label="Fecha de vencimiento" value={values.dueDate ? formatDate(values.dueDate) : 'Sin vencimiento'} />
                <FieldValue label="Moneda" value={values.currency} />
                <FieldValue label="Facturación por" value={getBillingUnitLabel(values.billingUnit)} />
                <FieldValue label="Notas" value={values.notes || 'Sin notas'} />
              </div>
            </div>

            <div className="rounded-lg bg-white p-4 shadow sm:p-6">
              <h2 className="mb-4 text-xl font-semibold text-gray-900">Líneas de factura</h2>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gray-100">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium text-gray-900">Descripción</th>
                      {values.billingUnit !== 'service' && <th className="px-4 py-2 text-right font-medium text-gray-900">{getBillingUnitLabel(values.billingUnit)}</th>}
                      <th className="px-4 py-2 text-right font-medium text-gray-900">Precio</th>
                      <th className="px-4 py-2 text-right font-medium text-gray-900">IVA</th>
                      {!isCompanyProfile && <th className="px-4 py-2 text-right font-medium text-gray-900">IRPF</th>}
                      <th className="px-4 py-2 text-right font-medium text-gray-900">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {lines.map((line, index) => (
                      <tr key={`${line.description}-${index}`}>
                        <td className="px-4 py-3 text-gray-900">{line.description}</td>
                        {values.billingUnit !== 'service' && <td className="px-4 py-3 text-right text-gray-700">{line.quantity}</td>}
                        <td className="px-4 py-3 text-right text-gray-700">{formatCurrency(line.unitPrice, values.currency)}</td>
                        <td className="px-4 py-3 text-right text-gray-700">{line.vat}%</td>
                        {!isCompanyProfile && <td className="px-4 py-3 text-right text-gray-700">{line.withholding}%</td>}
                        <td className="px-4 py-3 text-right font-medium text-gray-900">
                          {formatCurrency(line.lineTotal, values.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-lg bg-white p-4 shadow sm:p-6">
              <div className="ml-auto max-w-sm space-y-2 border-t pt-4">
                <div className="flex justify-between">
                  <span className="text-gray-600">Subtotal:</span>
                  <span className="font-medium">{formatCurrency(totals.subtotal, values.currency)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-600">IVA:</span>
                  <span className="font-medium">{formatCurrency(totals.vatAmount, values.currency)}</span>
                </div>
                {!isCompanyProfile && (
                  <div className="flex justify-between">
                    <span className="text-gray-600">IRPF:</span>
                    <span className="font-medium">{formatCurrency(-totals.withholdingAmount || 0, values.currency)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t pt-2 text-lg font-bold">
                  <span>Total:</span>
                  <span>{formatCurrency(grandTotal, values.currency)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg bg-white p-4 shadow">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xl font-semibold text-gray-900">Vista PDF</h2>
              {id && (
                <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={refreshPdf}
                    className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Regenerar PDF
                  </button>
                  <a
                    href={pdfUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-medium text-blue-600 hover:text-blue-700"
                  >
                    Abrir PDF
                  </a>
                </div>
              )}
            </div>
            {id ? (
              <iframe
                title={`PDF de ${values.number || 'factura'}`}
                src={pdfUrl}
                className="h-[70vh] min-h-[480px] w-full rounded-md border border-gray-200 sm:h-[900px]"
              />
            ) : (
              <div className="flex h-[900px] items-center justify-center rounded-md border border-dashed border-gray-300 text-sm text-gray-500">
                El PDF estará disponible cuando la factura exista.
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="w-full space-y-8">
      <div className="flex flex-col gap-4 rounded-lg bg-white p-4 shadow sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-blue-600">
            {isEditing ? 'Editar factura' : 'Nueva factura'}
          </p>
          <h1 className="mt-1 text-3xl font-bold text-gray-900">
            {isEditing ? values.number || 'Factura' : 'Crear factura'}
          </h1>
        </div>
        {mode === 'create' && <DocumentAssistant aiDraft={draft} onAssistant={onAssistant} />}
        {isEditing && id && (
          <button
            type="button"
            onClick={() => navigate(`/invoices/${id}`)}
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancelar
          </button>
        )}
      </div>

      <div className="rounded-lg bg-white p-4 shadow sm:p-6">
        <h2 className="text-xl font-semibold text-gray-900 mb-4">Cliente</h2>
        <input type="hidden" {...register('client.id')} />
        <input type="hidden" {...register('client.name')} />
        <input type="hidden" {...register('client.taxId')} />
        <input type="hidden" {...register('client.address')} />
        <input type="hidden" {...register('client.city')} />
        <input type="hidden" {...register('client.postalCode')} />
        <input type="hidden" {...register('client.country')} />
        <input type="hidden" {...register('client.email')} />

        {clientsFailed && <LoadError name="la lista de clientes" retry={reloadClients} />}
        <div className="mb-5">
          <label className="block text-sm font-medium text-gray-700">Buscar cliente guardado</label>
          <div className="relative mt-1">
            <input
              type="text"
              value={clientSearch}
              onChange={(e) => {
                setClientSearch(e.target.value)
                setShowClientResults(true)
                setClientSelectionError('')
                if (values.client.id || values.client.name) {
                  setValue('client', clientSnapshot(), { shouldDirty: true })
                }
              }}
              onFocus={() => setShowClientResults(true)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="Escribe nombre, NIF o dirección..."
            />
            {showClientResults && filteredClients.length > 0 && (
              <div className="absolute z-10 mt-2 max-h-64 w-full overflow-y-auto rounded-md border border-gray-200 bg-white shadow-lg">
                {filteredClients.map((client) => (
                  <button
                    key={client.id}
                    type="button"
                    onClick={() => selectClient(client)}
                    className="block w-full border-b border-gray-100 px-4 py-3 text-left last:border-b-0 hover:bg-gray-50"
                  >
                    <p className="text-sm font-medium text-gray-900">{client.name}</p>
                    <p className="text-xs text-gray-500">{client.taxId}</p>
                    <p className="text-xs text-gray-500">{formatClientAddress(client)}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
          {clientSelectionError && <p className="mt-2 text-sm text-red-500">{clientSelectionError}</p>}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <p className="text-sm font-medium text-gray-500">Nombre</p>
            <p className="mt-1 text-base text-gray-900">{values.client?.name || 'Selecciona un cliente guardado'}</p>
          </div>
          <div>
            <p className="text-sm font-medium text-gray-500">NIF/CIF</p>
            <p className="mt-1 text-base text-gray-900">{values.client?.taxId || '-'}</p>
          </div>
          <div>
            <p className="text-sm font-medium text-gray-500">Dirección</p>
            <p className="mt-1 whitespace-pre-wrap text-base text-gray-900">{formatClientAddress(values.client) || '-'}</p>
          </div>
          <div>
            <p className="text-sm font-medium text-gray-500">Email</p>
            <p className="mt-1 text-base text-gray-900">{values.client?.email || '-'}</p>
          </div>
        </div>
      </div>

      <div className="rounded-lg bg-white p-4 shadow sm:p-6">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">Detalles de la Factura</h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <label className="block text-sm font-medium text-gray-700">Fecha de Emisión *</label>
            <input
              type="date"
              {...register('issueDate', {
                onChange: (event) => {
                  if (mode === 'create' && autoDueDate.current) {
                    setValue('dueDate', deadline(event.target.value, draft?.vencimientoDias), { shouldDirty: true })
                  }
                },
              })}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Fecha de Vencimiento</label>
            <input
              type="date"
              {...register('dueDate', {
                onChange: () => { autoDueDate.current = false },
              })}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Estado</label>
            <select
              {...register('status')}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="issued">Emitida</option>
              <option value="paid">Pagada</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Facturar por</label>
            <select
              {...register('billingUnit')}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="hours">Horas</option>
              <option value="days">Días</option>
              <option value="service">Servicio</option>
            </select>
          </div>
        </div>
      </div>

      <div className="rounded-lg bg-white p-4 shadow sm:p-6">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">Líneas de Factura</h2>
        {!isServiceBilling && <p className="mb-3 text-sm text-gray-600">Para aplicar un descuento, añade una línea con cantidad −1 y el importe a descontar como precio positivo.</p>}
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-100">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-gray-900">Descripción</th>
                {!isServiceBilling && <th className="px-4 py-2 text-right font-medium text-gray-900 w-20">{getBillingUnitLabel(values.billingUnit)}</th>}
                <th className="px-4 py-2 text-right font-medium text-gray-900 w-40">Precio</th>
                <th className="px-4 py-2 text-right font-medium text-gray-900 w-28">IVA</th>
                {!isCompanyProfile && <th className="px-4 py-2 text-right font-medium text-gray-900 w-28">IRPF</th>}
                <th className="px-4 py-2 text-right font-medium text-gray-900 w-28">Total</th>
                <th className="px-4 py-2 text-center w-12">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {fields.map((field, index) => (
                <tr key={field.id}>
                  <td className="px-4 py-2">
                    <input
                      type="text"
                      {...register(`lines.${index}.description`)}
                      className="w-full px-2 py-1 border border-gray-300 rounded text-sm"
                      placeholder="Descripción"
                    />
                    <LineWriting profileId={activeProfile?.id} description={values.lines[index]?.description} disabled={saving}
                      apply={text => setValue(`lines.${index}.description`, text, { shouldDirty: true, shouldValidate: true })} />
                    {isCompanyProfile && (
                      <input type="hidden" {...register(`lines.${index}.withholding`, { valueAsNumber: true })} />
                    )}
                  </td>
                  {!isServiceBilling && (
                    <td className="px-4 py-2">
                      <input
                        type="number"
                        step="0.01"
                        {...register(`lines.${index}.quantity`, { valueAsNumber: true })}
                        className="no-spinner w-full px-2 py-1 border border-gray-300 rounded text-right text-sm"
                      />
                    </td>
                  )}
                  <td className="px-4 py-2">
                    <div className="relative">
                      <input
                        type="number"
                        step="0.01"
                        {...register(`lines.${index}.unitPrice`, { valueAsNumber: true })}
                        className="no-spinner w-full rounded border border-gray-300 py-1 pl-2 pr-10 text-right text-sm"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-gray-500">
                        {getCurrencySuffix(values.currency)}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    <select
                      {...register(`lines.${index}.vat`, { valueAsNumber: true })}
                      className="w-full rounded border border-gray-300 px-2 py-1 text-right text-sm"
                    >
                      <TaxOptions tax="IVA" initial={field.vat} />
                    </select>
                  </td>
                  {!isCompanyProfile && (
                    <td className="px-4 py-2">
                      <select
                        {...register(`lines.${index}.withholding`, { valueAsNumber: true })}
                        className="w-full rounded border border-gray-300 px-2 py-1 text-right text-sm"
                      >
                        <TaxOptions tax="IRPF" initial={field.withholding} />
                      </select>
                    </td>
                  )}
                  <td className="px-4 py-2 text-right text-sm font-medium text-gray-900">
                    {formatCurrency(lines[index]?.lineTotal ?? 0, values.currency)}
                  </td>
                  <td className="px-4 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => remove(index)}
                      className="text-red-600 hover:text-red-900 font-medium text-sm"
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          onClick={() => append(newLine(settings))}
          className="mt-4 px-4 py-2 text-sm font-medium text-blue-600 bg-blue-50 rounded-md hover:bg-blue-100"
        >
          + Añadir línea
        </button>
      </div>

      <div className="bg-white shadow rounded-lg p-6">
        <label className="block text-sm font-medium text-gray-700">Notas</label>
        <textarea
          {...register('notes')}
          rows={4}
          className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="Añade observaciones para la factura"
        />
      </div>

      <div className="bg-white shadow rounded-lg p-6">
        <div className="flex justify-end max-w-sm ml-auto">
          <div className="w-full space-y-2 border-t pt-4">
            <div className="flex justify-between">
              <span className="text-gray-600">Subtotal:</span>
              <span className="font-medium">{formatCurrency(totals.subtotal, values.currency)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">IVA:</span>
              <span className="font-medium">{formatCurrency(totals.vatAmount, values.currency)}</span>
            </div>
            {!isCompanyProfile && (
              <div className="flex justify-between">
                <span className="text-gray-600">IRPF:</span>
                <span className="font-medium">{formatCurrency(-totals.withholdingAmount || 0, values.currency)}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold border-t pt-2">
              <span>Total:</span>
              <span>{formatCurrency(grandTotal, values.currency)}</span>
            </div>
          </div>
        </div>
      </div>

      <DocumentErrors errors={errors} />
      <div className="flex justify-end gap-3 pb-8">
        <button
          type="button"
          onClick={() => navigate(isEditing && id ? `/invoices/${id}` : '/invoices')}
          className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
        >
          {saving ? 'Guardando...' : isEditing ? 'Guardar cambios' : 'Crear factura'}
        </button>
      </div>
    </form>
  )
}
