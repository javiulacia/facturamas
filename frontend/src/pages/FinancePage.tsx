import { dataChanged, useTabStatus } from '../workspace/refresh'
import { Link } from 'react-router-dom'
import { useEnabled } from '../assistant/model'
import BankReview from '../assistant/BankReview'
import { ExpenseScanner } from '../assistant/ExpenseScanner'
import { Paperclip } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react'
import { apiClient, apiError, resolveAssetUrl } from '../services/api'
import { useRead } from '../hooks/useRead'
import LoadError from '../components/LoadError'
import { formatCurrency as money } from '../utils'
import { expenseFileTypes, readExpenseAttachment, type ExpenseAttachment } from '../utils/expenseAttachment'
import { FILE_TIMEOUT } from '../constants'

type Row = {
  profileId?: string
  id?: string
  currency: string
  expenseDate?: string
  vendor?: string
  invoiceNumber?: string
  category?: string
  taxId?: string
  amount?: number
  baseAmount?: number
  vatAmount?: number
  sourceFilename?: string
  rawText?: string
  correctedText?: string
  manualFields?: string[]
  date?: string
  description?: string
  reference?: string
  account?: string
  type?: string
  state?: string
  totalCents?: number
  amountCents?: number
  feeCents?: number
  balanceCents?: number
  fields?: Record<string, string>
}

type FinanceList = {
  rows: Row[]
  attached?: string[]
  attachmentTypes?: Record<string, string>
  pendingCopies?: string[]
}

const input = 'rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800'
const primary = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50'
const madridDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' })

function day(row: Row) {
  if (!row.expenseDate) return row.date || ''
  const date = new Date(row.expenseDate)
  if (Number.isNaN(date.valueOf())) return row.expenseDate.slice(0, 10)
  return madridDay.format(date)
}

type FinanceProps = { kind: 'expenses' | 'bank-movements', profileId: string }

export default function FinancePage(props: FinanceProps) {
  return <FinancePanel key={props.profileId + props.kind} {...props} />
}

function FinancePanel({ kind, profileId }: FinanceProps) {
  const assistant = useEnabled(profileId)
  const [scanning, setScanning] = useState(false)
  const [proposal, setProposal] = useState(false)
  const [attachment, setAttachment] = useState<ExpenseAttachment>()
  const picker = useRef<HTMLInputElement>(null)
  const [copyError, setCopyError] = useState<{ id: string, message: string }>()
  const expenses = kind === 'expenses'
  const path = '/' + kind
  const [rows, setRows] = useState<Row[]>([])
  const [attached, setAttached] = useState<string[]>([])
  const [types, setTypes] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<string[]>([])
  const documents = expenses ? window.invoicesDesktop?.documents : undefined
  const [changed, setChanged] = useState(false)
  const [draft, setDraft] = useState<Row | null>(null)
  const [search, setSearch] = useState('')
  const [month, setMonth] = useState('')
  const [page, setPage] = useState(0)
  const [saving, setSaving] = useState<'record' | 'copy'>()
  const [error, setError] = useState('')
  const amount = (r: Row) => expenses ? r.amount ?? 0 : (r.totalCents ?? 0) / 100
  const label = (r: Row) => expenses ? r.vendor || r.sourceFilename : r.description || r.reference || r.type
  function download(row: Row) {
    if (!row.id || !attached.includes(row.id)) return null
    const type = types[row.id]
    const format = type === 'image/png' ? 'PNG' : type === 'image/jpeg' ? 'JPEG' : 'PDF'
    const href = resolveAssetUrl('/api/expenses/' + row.id + '/pdf?profileId=' + encodeURIComponent(profileId))
    return <a className="font-medium text-blue-700 underline" title={row.sourceFilename} download href={href}>{format}</a>
  }

  const query = useCallback(async (signal: AbortSignal) => {
    const { data } = await apiClient.get<FinanceList>(path, { signal, headers: { 'X-Profile-Id': profileId } })
    const ordered = data.rows.map(row => ({ row, date: day(row) })).sort((a, b) => b.date.localeCompare(a.date))
    return { ...data, rows: ordered.map(item => item.row) }
  }, [path, profileId])
  const apply = useCallback((data: FinanceList) => {
    setRows(data.rows)
    setAttached(data.attached ?? [])
    setTypes(data.attachmentTypes ?? {})
    setPending(data.pendingCopies ?? [])
    setCopyError(previous => previous && data.pendingCopies && !data.pendingCopies.includes(previous.id) ? undefined : previous)
    setPage(0)
    setError('')
  }, [])
  const { status, reload } = useRead(query, apply)
  const busy = scanning || !!saving || status !== 'ready'

  const { filtered, totals } = useMemo(() => {
    const term = search.trim().toLowerCase()
    const filtered = rows.filter(r => (!month || day(r).startsWith(month)) &&
      (!term || [label(r), r.taxId, r.invoiceNumber, r.category, r.account, r.type, r.reference, r.sourceFilename, amount(r)].join(' ').toLowerCase().includes(term)))
    const totals = new Map<string, number>()
    filtered.forEach(r => totals.set(r.currency, (totals.get(r.currency) ?? 0) + Math.round(amount(r) * 100)))
    return { filtered, totals }
  }, [rows, month, search, expenses])

  useTabStatus(!!draft && changed)

  function openDraft(row: Row | null, scanned?: ExpenseAttachment) {
    setError('')
    setDraft(row)
    setAttachment(scanned)
    setChanged(!!scanned)
    setProposal(!!scanned)
  }

  async function attach(files: FileList | null) {
    if (!files?.length || busy) return
    setScanning(true)
    setError('')
    try {
      const file = await readExpenseAttachment(files)
      setAttachment(file)
      setChanged(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo leer el justificante.')
    } finally { setScanning(false) }
  }

  // The expense and its original have already been saved. A failed Finder
  // copy must never offer to submit the same expense a second time.
  async function copyReceipt(id: string) {
    if (!documents) return
    setSaving('copy')
    try {
      await documents.copy(profileId, id)
      dataChanged()
      setCopyError(undefined)
    } catch (reason) {
      setCopyError({ id, message: reason instanceof Error ? reason.message : '' })
    }
  }

  async function retry(id: string) {
    if (busy) return
    try {
      await copyReceipt(id)
      await reload()
    } finally { setSaving(undefined) }
  }

  function retryButton(id: string) {
    return <button type="button" className="text-sm font-medium text-blue-700 underline"
      disabled={busy || !!draft} onClick={() => retry(id)}>Reintentar copia</button>
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    const date = value('date')
    const row = { ...draft, currency: value('currency').toUpperCase(), attachment: expenses ? attachment : undefined }
    if (expenses) {
      row.vendor = value('name')
      row.taxId = value('taxId')
      row.invoiceNumber = value('invoiceNumber') || undefined
      row.category = value('category') || undefined
      row.expenseDate = draft.id && day(draft) === date ? draft.expenseDate : date + 'T00:00:00Z'
      row.amount = Number(value('amount'))
      row.baseAmount = value('base') ? Number(value('base')) : undefined
      row.vatAmount = value('vat') ? Number(value('vat')) : undefined
      if (!row.vendor || !date || !value('amount') || !/^[A-Z]{3}$/.test(row.currency) ||
          [row.amount, row.baseAmount, row.vatAmount].some(n => n !== undefined && (!Number.isFinite(n) || Math.abs(n) > 1e11))) {
        setError('Revisa el proveedor, la fecha, la moneda y los importes del gasto.')
        return
      }
      row.manualFields = Array.from(new Set([...(draft.manualFields || []), 'vendor', 'taxId', 'invoiceNumber',
        'category', 'expenseDate', 'currency', 'amount', 'baseAmount', 'vatAmount']))
    } else {
      row.description = value('name')
      row.date = date
      row.account = value('account')
      row.reference = value('reference')
      row.totalCents = Math.round(Number(value('amount')) * 100)
      row.amountCents = row.totalCents + ((draft.amountCents ?? 0) - (draft.totalCents ?? 0))
    }
    setSaving('record')
    try {
      const config = { headers: { 'X-Profile-Id': profileId }, ...(row.attachment && { timeout: FILE_TIMEOUT }) }
      const result = row.id ? await apiClient.put<{ id: string }>(path + '/' + row.id, row, config)
        : await apiClient.post<{ id: string }>(path, row, config)
      openDraft(null)
      if (row.attachment) await copyReceipt(result.data.id)
      await reload()
    } catch (reason) { setError(apiError(reason, 'No se pudo guardar. Revisa la fecha y el importe.')) }
    finally { setSaving(undefined) }
  }

  async function remove() {
    if (!draft?.id) return
    const warning = expenses && attached.includes(draft.id)
      ? '¿Eliminar el gasto y su justificante de Facturamas? Se conservarán las copias guardadas en otras carpetas.'
      : '¿Eliminar este registro?'
    if (!window.confirm(warning)) return
    setSaving('record')
    try {
      await apiClient.delete(path + '/' + draft.id, { headers: { 'X-Profile-Id': profileId } })
      openDraft(null)
      await reload()
    } catch (reason) { setError(apiError(reason, 'No se pudo eliminar el registro.')) }
    finally { setSaving(undefined) }
  }

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-gray-900">{expenses ? 'Gastos' : 'Movimientos bancarios'}</h1>
      <Link to="/accounting" className="ml-auto text-sm text-blue-700 hover:underline">
        {expenses ? 'Revisar gastos pendientes' : 'Conciliar movimientos pendientes'}
      </Link>
      <button className={primary} disabled={busy || !!draft} onClick={() => openDraft({ currency: 'EUR' })}>{expenses ? 'Nuevo gasto' : 'Nuevo movimiento'}</button>
    </div>
    {status === 'failed' && <LoadError name="la lista de registros" retry={reload} />}
    {!expenses && !draft && status === 'ready' && <BankReview profileId={profileId} rows={rows} />}
    {expenses && assistant && !draft && <ExpenseScanner profileId={profileId} disabled={busy}
      scanning={scanning} setScanning={setScanning} review={openDraft} />}
    {saving === 'copy' && <p role="status" className="text-sm text-gray-600">Copiando el justificante en la carpeta del perfil…</p>}
    {copyError && !draft && saving !== 'copy' && <div role="alert" className="space-y-1 rounded bg-amber-50 p-3 text-sm text-amber-900">
      <p>El gasto y su justificante están guardados en Facturamas. Queda pendiente la copia en la carpeta elegida. {copyError.message}</p>
      <p>Revisa Configuración → Gestión de datos o vuelve a intentarlo. {retryButton(copyError.id)}</p>
    </div>}
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {draft && <form onChange={() => setChanged(true)} onSubmit={save} className="space-y-4 rounded-lg bg-white p-5 shadow">
      {proposal && <p role="status" className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-600">
        Borrador con IA. Compara los campos con el justificante y completa los que falten antes de guardar.
      </p>}
      <div className="grid gap-3 text-sm text-gray-700 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid gap-1">{expenses ? 'Proveedor' : 'Concepto'}<input className={input} name="name" required defaultValue={label(draft)} /></label>
        <label className="grid gap-1">Fecha<input className={input} name="date" type="date" required defaultValue={day(draft)} /></label>
        <label className="grid gap-1">Total<input className={input} name="amount" type="number" step="0.01" required defaultValue={expenses ? draft.amount : amount(draft)} /></label>
        <label className="grid gap-1">Moneda<input className={input} name="currency" required pattern="[a-zA-Z]{3}" defaultValue={draft.currency} /></label>
        {expenses ? <>
          <label className="grid gap-1">NIF<input className={input} name="taxId" defaultValue={draft.taxId} /></label>
          <label className="grid gap-1">Número de factura<input className={input} name="invoiceNumber" maxLength={120} defaultValue={draft.invoiceNumber} /></label>
          <label className="grid gap-1">Categoría<input className={input} name="category" maxLength={120} defaultValue={draft.category} /></label>
          <label className="grid gap-1">Base imponible<input className={input} type="number" step="0.01" name="base" defaultValue={draft.baseAmount} /></label>
          <label className="grid gap-1">IVA<input className={input} type="number" step="0.01" name="vat" defaultValue={draft.vatAmount} /></label>
        </> : <>
          <label className="grid gap-1">Cuenta<input className={input} name="account" defaultValue={draft.account} /></label>
          <label className="grid gap-1">Referencia<input className={input} name="reference" defaultValue={draft.reference} /></label>
        </>}
      </div>
      {expenses && <div className="space-y-2 rounded-lg border border-dashed p-4 text-sm text-gray-700"
        onDragOver={event => event.preventDefault()} onDrop={event => {
          event.preventDefault()
          void attach(event.dataTransfer.files)
        }}>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={picker} type="file" hidden disabled={busy} aria-label="Justificante del gasto" accept={expenseFileTypes}
            onChange={event => { void attach(event.currentTarget.files); event.currentTarget.value = '' }} />
          <button type="button" className="inline-flex items-center gap-2 font-medium text-blue-700"
            disabled={busy} onClick={() => picker.current?.click()}>
            <Paperclip size={16} aria-hidden="true" />
            {attachment ? 'Cambiar archivo' : draft.id && attached.includes(draft.id) ? 'Sustituir justificante' : 'Adjuntar justificante'}
          </button>
          {scanning ? <span role="status">Leyendo el archivo…</span> : attachment ? <>
            <span className="break-all">{attachment.filename}</span>
            <button type="button" disabled={busy} className="text-blue-700"
              onClick={() => { setAttachment(undefined); setError('') }}>Quitar selección</button>
          </> : <span>Selecciona o arrastra un PDF, PNG o JPEG de hasta 6 MiB.</span>}
        </div>
        {draft.id && attached.includes(draft.id) && <p className="break-all">
          Justificante actual · {download(draft)} {draft.sourceFilename}
          {attachment && ' · Al guardar se sustituirá en Facturamas. Las copias anteriores se conservarán en su carpeta.'}
        </p>}
        {documents && <p className="text-xs text-gray-500">Al guardar un justificante, también se copiará en la carpeta de este perfil. Puedes cambiarla en Configuración → Gestión de datos.</p>}
      </div>}
      {(draft.rawText || draft.fields) && <details className="text-sm"><summary className="cursor-pointer text-blue-700">{expenses ? 'Texto del justificante' : 'Datos originales del banco'}</summary>
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-3">{draft.correctedText || draft.rawText || Object.entries(draft.fields || {}).map(([k,v]) => k + ' · ' + v).join('\n')}</pre>
      </details>}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <button className={primary} disabled={busy}>Guardar</button>
        <button type="button" disabled={busy} onClick={() => openDraft(null)}>Cancelar</button>
        {draft.id && <button className="ml-auto text-red-700" disabled={busy} type="button" onClick={remove}>Eliminar</button>}
      </div>
    </form>}
    <div hidden={status === 'failed'} className="overflow-hidden rounded-lg bg-white shadow">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <input aria-label="Buscar" type="search" className={input} placeholder={expenses ? 'Proveedor, NIF, factura, categoría o importe' : 'Concepto, cuenta o importe'} value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} />
        <input aria-label="Mes" type="month" className={input} value={month} onChange={e => { setMonth(e.target.value); setPage(0) }} />
        <span className="ml-auto text-sm text-gray-600">{filtered.length} registros · {expenses ? 'Total' : 'Neto'} <strong>{Array.from(totals, ([currency, cents]) => money(cents / 100, currency)).join(' · ') || '—'}</strong></span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-gray-700">
          <thead className="bg-gray-50 text-gray-600"><tr>{['Fecha', expenses ? 'Proveedor' : 'Concepto', expenses ? 'IVA' : 'Cuenta', 'Total', expenses ? 'Justificante' : 'Saldo', ''].map(h => <th className="whitespace-nowrap px-4 py-3" key={h}>{h}</th>)}</tr></thead>
          <tbody>{filtered.slice(page * 25, page * 25 + 25).map(r => <tr key={r.id} className="border-t hover:bg-gray-50">
            <td className="whitespace-nowrap px-4 py-3">{day(r).split('-').reverse().join('/')}</td>
            <td className="px-4 py-3 font-medium">{label(r)}<div className="text-xs font-normal text-gray-500">{expenses ? [r.taxId, r.invoiceNumber, r.category].filter(Boolean).join(' · ') : r.type}</div></td>
            <td className="px-4 py-3">{expenses ? r.vatAmount == null ? '—' : money(r.vatAmount, r.currency) : r.account}</td>
            <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums">{money(amount(r), r.currency)}</td>
            <td className="whitespace-nowrap px-4 py-3">{expenses ? download(r) || '—' : r.balanceCents == null ? '—' : money(r.balanceCents / 100, r.currency)}
              {documents && r.id && pending.includes(r.id) && <div className="text-xs text-gray-600">
                Copia pendiente {copyError?.id !== r.id && retryButton(r.id)}
              </div>}
            </td>
            <td className="px-4 py-3"><button className="text-blue-700" disabled={!!draft || busy} onClick={() => {openDraft(r); document.querySelector('.fm-scroll:not([hidden])')?.scrollTo(0, 0)}}>Detalle</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!filtered.length && <p className="p-8 text-center text-sm text-gray-500">{busy ? 'Cargando…' : 'Sin registros para esta selección.'}</p>}
      {filtered.length > 25 && <footer className="flex items-center justify-end gap-4 border-t p-4 text-sm">
        <button className="disabled:opacity-40" disabled={!page} onClick={() => setPage(page-1)}>Anterior</button>
        {page+1} / {Math.ceil(filtered.length/25)}
        <button className="disabled:opacity-40" disabled={(page+1)*25 >= filtered.length} onClick={() => setPage(page+1)}>Siguiente</button>
      </footer>}
    </div>
  </section>
}
