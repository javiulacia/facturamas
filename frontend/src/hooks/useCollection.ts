import { useCallback, useState } from 'react'
import { useRead } from './useRead'

export function useCollection<T>(fetchRows: (signal: AbortSignal) => Promise<{ data: T[] | null }>, enabled = true) {
  const [rows, setRows] = useState<T[]>([])
  const query = useCallback(async (signal: AbortSignal) => {
    const { data } = await fetchRows(signal)
    // Go's empty slices may be serialized as null.
    if (data !== null && !Array.isArray(data)) throw Error('Respuesta inválida')
    return data ?? []
  }, [fetchRows])
  const { status, reload } = useRead(enabled ? query : null, setRows)
  return { rows, setRows, loading: status === 'loading', failed: status === 'failed', reload }
}
