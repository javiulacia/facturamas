import { Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AssistantDraft, DraftLine } from '../assistant/model'
import { useCollection } from '../hooks/useCollection'
import { apiClient, clientsAPI } from '../services/api'
import type { Client, ClientData, Invoice, Profile } from '../types'
import { clientSnapshot, newLine } from '../utils/billing'

export interface DocumentAssistantProps {
  aiDraft?: AssistantDraft
  onAssistant?: () => void
}

export function initialLine(profile: Profile | null, draft?: DraftLine) {
  const line = newLine(profile)
  if (!draft) return line
  // Match react-hook-form's valueAsNumber for cleared inputs. A missing
  // price must require review instead of becoming a free line.
  return {
    ...line, description: draft.concepto,
    quantity: draft.horas ?? NaN, unitPrice: draft.precioHora ?? NaN,
  }
}

// Documents have one billing unit. The service form would silently replace
// every hourly quantity with 1 if incompatible lines reached its editor.
export function draftLineError(draft?: AssistantDraft) {
  if (!draft?.lines || draft.repeat) return
  if (!draft.lines.length) return 'Vuelve al chat y añade al menos una línea a la propuesta.'
  const fixed = !!draft.lines[0]?.precioFijo
  if (draft.lines.some(line => !!line.precioFijo !== fixed || (fixed && line.horas != null))) {
    return 'Vuelve al chat y elige una sola unidad para todas las líneas, horas o precio fijo por servicio.'
  }
}

export function initialBilling(profile: Profile | null, draft?: AssistantDraft): Pick<Invoice, 'billingUnit' | 'lines' | 'currency'> {
  if (draft?.repeat) {
    const { billingUnit, currency, lines } = draft.repeat
    return { billingUnit, currency, lines: lines.map(line => ({ ...line })) }
  }
  const items = draft?.lines ?? [draft]
  const service = items[0]?.precioFijo
  return {
    billingUnit: service ? 'service' : 'hours',
    lines: items.map(item => {
      const line = initialLine(profile, item)
      return service ? { ...line, quantity: 1 } : line
    }),
    currency: profile?.defaultCurrency || 'EUR',
  }
}

export function deadline(issueDate: string, days?: number | null) {
  if (!issueDate || !days) return issueDate
  const date = new Date(issueDate + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : ''
}

function normalize(value: string) {
  return value.trim().normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('es')
}

export function matchingDraftClients(clients: Client[], profileId: string, draft: Pick<AssistantDraft, 'cliente' | 'sourceTaxId'>) {
  const key = normalize(draft.sourceTaxId ?? draft.cliente)
  if (!profileId || !key) return []
  return clients.filter(client => client.profileId === profileId &&
    (normalize(client.taxId) === key || (draft.sourceTaxId === undefined && normalize(client.name) === key)))
}

export function useDocumentClients(
  enabled: boolean, profileId: string | undefined, draft: AssistantDraft | undefined,
  setValue: (key: 'client', value: ClientData) => void,
) {
  const draftProfile = draft && profileId
  const readClients = useCallback((signal: AbortSignal) => draftProfile
    ? apiClient.get<Client[]>('/clients', { signal, headers: { 'X-Profile-Id': draftProfile } })
    : clientsAPI.listClients(signal), [draftProfile])
  const { rows, loading, failed, reload } = useCollection(readClients, enabled && (!draft || !!profileId))
  const clients = useMemo(() => draft ? rows.filter(client => client.profileId === profileId) : rows,
    [draft, profileId, rows])
  const [clientSearch, setSearch] = useState(draft?.cliente ?? '')
  const pending = useRef(Boolean(draft?.cliente || draft?.sourceTaxId))
  const setClientSearch = useCallback((value: string) => {
    pending.current = false
    setSearch(value)
  }, [])

  useEffect(() => {
    if (!pending.current || !draft || !profileId || loading || failed) return
    // Resolve only the first successful read. Never replace a manual choice
    // when the tab refreshes or when a slow client list arrives after typing.
    pending.current = false
    const matches = matchingDraftClients(clients, profileId, draft)
    if (matches.length === 1 && matches[0].id) {
      setValue('client', clientSnapshot(matches[0]))
      setSearch(matches[0].name)
    }
  }, [draft, profileId, clients, loading, failed, setValue])

  return { clients, clientsLoading: loading, clientsFailed: failed, reloadClients: reload, clientSearch, setClientSearch }
}

export function DocumentAssistant({ aiDraft, onAssistant }: DocumentAssistantProps) {
  if (aiDraft) {
    const lines = aiDraft.lines ?? [aiDraft]
    const missing = [
      !aiDraft.cliente && !aiDraft.sourceTaxId && 'cliente',
      lines.some(line => !line.concepto.trim()) && 'concepto',
      lines.some(line => !line.precioFijo && line.horas == null) && 'horas',
      lines.some(line => line.precioHora == null) && 'precio',
    ].filter(Boolean)
    return (
      <div className="max-w-xl rounded-md bg-blue-50 px-3 py-2 text-sm">
        <p className="flex items-center gap-2 text-blue-600">
          <Sparkles size={16} aria-hidden="true" />
          Borrador con IA
        </p>
        {aiDraft.sourceTaxId && <p>Comprueba el cliente seleccionado y el NIF {aiDraft.sourceTaxId}.</p>}
        {aiDraft.repeat && <p>Basada en {aiDraft.repeat.number}. Revisa las líneas y sus impuestos. Se asignará un número nuevo al emitir.</p>}
        {!aiDraft.repeat && !aiDraft.schedule && aiDraft.precioFijo && <p>He interpretado el importe como precio fijo del servicio sin IVA.</p>}
        {!aiDraft.repeat && !aiDraft.schedule && !!missing.length && <p>Faltan datos en la propuesta de IA ({missing.join(', ')}).</p>}
        <p>Revisa el cliente, las fechas, los importes y los impuestos antes de guardar.</p>
        <details className="mt-1">
          <summary className="cursor-pointer text-blue-600">Ver petición original</summary>
          <p className="mt-1 whitespace-pre-wrap">{aiDraft.prompt}</p>
        </details>
      </div>
    )
  }
  if (!onAssistant) return null
  return (
    <button type="button" onClick={onAssistant}
      className="inline-flex items-center gap-2 rounded-md border border-blue-300 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-600 hover:bg-blue-100">
      <Sparkles size={16} aria-hidden="true" />
      Crear con IA
    </button>
  )
}
