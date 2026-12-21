import { Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AssistantDraft } from '../assistant/model'
import { useCollection } from '../hooks/useCollection'
import { clientsAPI } from '../services/api'
import type { ClientData, Profile } from '../types'
import { clientSnapshot, newLine } from '../utils/billing'

export interface DocumentAssistantProps {
  aiDraft?: AssistantDraft
  onAssistant?: () => void
}

export function initialLine(profile: Profile | null, draft?: AssistantDraft) {
  const line = newLine(profile)
  if (!draft) return line
  // Match react-hook-form's valueAsNumber for cleared inputs. A missing
  // price must require review instead of becoming a free line.
  return {
    ...line, description: draft.concepto,
    quantity: draft.horas ?? NaN, unitPrice: draft.precioHora ?? NaN,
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

export function useDocumentClients(
  enabled: boolean, profileId: string | undefined, draft: AssistantDraft | undefined,
  setValue: (key: 'client', value: ClientData) => void,
) {
  const { rows, loading, failed, reload } = useCollection(clientsAPI.listClients, enabled)
  const clients = useMemo(() => draft ? rows.filter(client => client.profileId === profileId) : rows,
    [draft, profileId, rows])
  const [clientSearch, setSearch] = useState(draft?.cliente ?? '')
  const pending = useRef(Boolean(draft?.cliente))
  const setClientSearch = useCallback((value: string) => {
    pending.current = false
    setSearch(value)
  }, [])

  useEffect(() => {
    if (!pending.current || !draft || !profileId || loading || failed) return
    // Resolve only the first successful read. Never replace a manual choice
    // when the tab refreshes or when a slow client list arrives after typing.
    pending.current = false
    const fromHistory = draft.sourceTaxId !== undefined
    const key = normalize(draft.sourceTaxId ?? draft.cliente)
    if (!key) return
    const matches = clients.filter(client => normalize(client.taxId) === key ||
      (!fromHistory && normalize(client.name) === key))
    if (matches.length === 1 && matches[0].id) {
      setValue('client', clientSnapshot(matches[0]))
      setSearch(matches[0].name)
    }
  }, [draft, profileId, clients, loading, failed, setValue])

  return { clients, clientsLoading: loading, clientsFailed: failed, reloadClients: reload, clientSearch, setClientSearch }
}

export function DocumentAssistant({ aiDraft, onAssistant }: DocumentAssistantProps) {
  if (aiDraft) {
    const missing = [
      !aiDraft.cliente && 'cliente', !aiDraft.concepto && 'concepto',
      !aiDraft.precioFijo && aiDraft.horas == null && 'horas',
      aiDraft.precioHora == null && 'precio',
    ].filter(Boolean)
    return (
      <div className="max-w-xl rounded-md bg-blue-50 px-3 py-2 text-sm">
        <p className="flex items-center gap-2 text-blue-600">
          <Sparkles size={16} aria-hidden="true" />
          Borrador con IA
        </p>
        {aiDraft.sourceTaxId !== undefined && <p>Datos del historial · Comprueba el cliente y el NIF {aiDraft.sourceTaxId}.</p>}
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
