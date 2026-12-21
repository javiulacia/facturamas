import { reminderClosing } from './preferences'
import { useLayoutEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { verifyWriting, writingSchema } from './domain/writing'
import type { Invoice } from '../types'
import { formatCurrency, formatDate } from '../utils'
import { request } from './native'
import { useEnabled } from './model'
import { readReceivables } from './receivables'

const action = 'inline-flex items-center gap-1 rounded-md py-1 text-sm font-medium text-blue-600 hover:text-blue-700'

interface LineProps {
  description: string
  apply: (text: string) => void
  disabled?: boolean
}

export function LineWriting({ profileId, ...line }: LineProps & { profileId?: string }) {
  const enabled = useEnabled(profileId ?? '')
  if (!enabled || !profileId || !line.description?.trim()) return null
  // Editing or removing this line invalidates even a suggestion already on screen.
  return <Writing key={profileId + line.description} profileId={profileId} line={line} />
}

export function PaymentReminder({ profileId, invoice }: { profileId?: string; invoice: Invoice }) {
  const enabled = useEnabled(profileId ?? '')
  if (!enabled || !profileId || !invoice.id || invoice.status !== 'issued' || !invoice.number || !invoice.client?.name ||
      !invoice.grandTotal || invoice.grandTotal < 0 || invoice.profileId !== profileId) return null

  // Only the courtesy sentence comes from the model. The invoice stays in this component.
  const identity = [profileId, invoice.id, invoice.number, invoice.client.name, invoice.client.taxId,
    invoice.grandTotal, invoice.currency, invoice.dueDate]
  return <Writing key={JSON.stringify(identity)} profileId={profileId} invoice={invoice} />
}

const checkBalance = 'No se pudo confirmar el saldo pendiente. Actualiza la factura y revisa los cobros.'

async function reminder(profileId: string, invoice: Invoice, signal: AbortSignal) {
  const balances = await readReceivables(profileId, signal).catch(() => { throw Error(checkBalance) })
  const item = balances.invoices.find(row => row.id === invoice.id)
  if (!item || item.number !== invoice.number || item.client.name !== invoice.client.name ||
      item.client.taxId !== invoice.client.taxId || item.grandTotal !== invoice.grandTotal ||
      item.currency !== invoice.currency?.trim().toUpperCase()) throw Error(checkBalance)
  const due = item.dueDate ? ' Su fecha de vencimiento es el ' + formatDate(item.dueDate) + '.' : ''
  const amount = formatCurrency(item.remainingCents / 100, item.currency)
  return 'Hola, ' + item.client.name + '\n\nLa factura ' + item.number + ' tiene un saldo pendiente de ' + amount + '.' + due
}

function Writing({ profileId, line, invoice }: { profileId: string; line?: LineProps; invoice?: Invoice }) {
  const job = useRef<AbortController>()
  const [busy, setBusy] = useState(false)
  const [suggestion, setSuggestion] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useLayoutEffect(() => () => job.current?.abort(), [])

  function discard() {
    job.current?.abort()
    job.current = undefined
    setBusy(false)
    setSuggestion('')
    setCopied(false)
    setError('')
  }

  async function generate() {
    if (job.current) return
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    setError('')
    try {
      const intro = invoice ? await reminder(profileId, invoice, controller.signal) : ''
      if (controller.signal.aborted) return
      const { text } = await request(profileId, line ? 'rewrite' : 'reminder',
        line ? line.description : 'Cortesía', writingSchema, controller.signal)
      if (controller.signal.aborted) return
      verifyWriting(text, line?.description)
      setSuggestion(line ? text : intro + '\n\n' + text + '\n\n' + reminderClosing(profileId))
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'No se pudo redactar el texto.')
    } finally {
      if (job.current === controller) {
        setBusy(false)
        job.current = undefined
      }
    }
  }

  async function copy() {
    if (!invoice || job.current) return
    const controller = new AbortController()
    job.current = controller
    try {
      const current = await reminder(profileId, invoice, controller.signal)
      if (controller.signal.aborted) return
      if (!suggestion.startsWith(current + '\n\n')) throw Error(checkBalance)
      try {
        await navigator.clipboard.writeText(suggestion)
        setCopied(true)
        setError('')
      } catch {
        setError('Selecciona el borrador y pulsa ⌘C para copiarlo.')
      }
    } catch {
      if (!controller.signal.aborted) {
        discard()
        setError(checkBalance)
      }
    } finally {
      if (job.current === controller) job.current = undefined
    }
  }

  return <div className="space-y-2 text-sm">
    {!suggestion && !busy && <button type="button" className={action} disabled={line?.disabled} onClick={generate}>
      <Sparkles size={14} aria-hidden />{line ? 'Mejorar descripción' : 'Redactar recordatorio de cobro'}
    </button>}
    {busy && <div role="status">Redactando… <button className={action} type="button" onClick={discard}>Cancelar</button></div>}
    {suggestion && <div className="space-y-2 rounded-md border border-gray-300 p-3">
      {line
        ? <p className="break-words" role="status">{suggestion}</p>
        : <>
          <p>Revisa el borrador antes de copiarlo. Facturamas no envía mensajes.</p>
          <textarea aria-label="Borrador del recordatorio" readOnly rows={8} value={suggestion} className="w-full" />
        </>}
      <div className="flex flex-wrap gap-3">
        {line
          ? <button className={action} type="button" disabled={line.disabled} onClick={() => { line.apply(suggestion); discard() }}>Aplicar cambio</button>
          : <button className={action} type="button" onClick={copy}>{copied ? 'Copiado' : 'Copiar borrador'}</button>}
        <button type="button" onClick={discard}>Descartar</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
  </div>
}
