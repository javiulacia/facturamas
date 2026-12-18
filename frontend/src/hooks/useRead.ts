import { useCallback, useEffect, useRef, useState } from 'react'
import { useRefreshOnChange } from '../workspace/refresh'

type FetchData<T> = (signal: AbortSignal) => Promise<T>

// Only the newest read in a mounted tab may update it. In particular, when a
// profile changes, no late response should reset or populate the new form.
export function useRead<T>(fetchData: FetchData<T> | null, apply: (data: T) => void, refresh = true) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(fetchData ? 'loading' : 'ready')
  const current = useRef<AbortController>()
  const mounted = useRef(false)

  const reload = useCallback(async () => {
    if (!mounted.current || !fetchData) return
    current.current?.abort()
    const request = new AbortController()
    current.current = request
    setStatus('loading')
    try {
      const data = await fetchData(request.signal)
      if (request.signal.aborted) return
      apply(data)
      setStatus('ready')
    } catch {
      if (!request.signal.aborted) setStatus('failed')
    }
  }, [fetchData, apply])

  useEffect(() => {
    mounted.current = true
    void reload()
    return () => {
      mounted.current = false
      current.current?.abort()
    }
  }, [reload])
  useRefreshOnChange(() => { if (refresh) void reload() })
  return { status, reload }
}
