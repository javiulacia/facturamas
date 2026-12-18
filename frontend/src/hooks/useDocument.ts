import { useCallback } from 'react'
import type { Budget, Invoice, InvoiceSchedule } from '../types'
import { useRead } from './useRead'

type FetchDocument<T> = (id: string, signal: AbortSignal) => Promise<{ data: T }>

// A failed edit request must not expose an empty, submittable document.
export function useDocument<T extends Invoice | Budget | InvoiceSchedule>(
  id: string | undefined, fetchDocument: FetchDocument<T>, apply: (data: T) => void, readOnly: boolean,
) {
  const query = useCallback(async (signal: AbortSignal) => {
    if (!id) throw Error('Falta el identificador del documento.')
    const { data } = await fetchDocument(id, signal)
    if (data?.id !== id || !Array.isArray(data.lines) || !data.client) throw Error('Documento no válido')
    return data
  }, [id, fetchDocument])
  return useRead(id ? query : null, apply, readOnly)
}
