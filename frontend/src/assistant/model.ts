import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { readPreference, savePreference } from '../utils/preferences'
import { request, statusSchema, type ModelStatus } from './native'

const subscribers = new Set<() => void>()
function subscribe(callback: () => void) {
  subscribers.add(callback)
  return () => { subscribers.delete(callback) }
}
const preference = (id: string) => 'fm.assistant.' + id
export function useEnabled(id: string) {
  const available = useContext(AvailabilityContext).status?.available
  const preferred = useSyncExternalStore(subscribe, () =>
    !!window.invoicesDesktop?.assistant && readPreference(preference(id)) === 'true')
  return !!available && preferred
}

export function setEnabled(id: string, enabled: boolean) {
  savePreference(preference(id), enabled ? 'true' : '')
  subscribers.forEach(update => update())
}

export function useModelStatus(id: string) {
  const check = !!window.invoicesDesktop?.assistant
  const [revision, retry] = useState(0)
  const [last, setLast] = useState<{ id: string; status: ModelStatus & { stale?: boolean } }>()
  const status = check && last?.id === id ? last.status : undefined
  useEffect(() => {
    const controller = new AbortController()
    if (check) void request(id, 'status', '', statusSchema, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setLast({ id, status: value })
      }).catch(() => {
        // A busy helper during a focus check must not unmount an active
        // conversation. Native code still checks availability on every turn.
        if (!controller.signal.aborted) setLast(previous => ({
          id, status: previous?.id === id && previous.status.available
            ? { available: true, stale: true }
            : { available: false, reason: 'No se pudo consultar Apple Intelligence.' },
        }))
      })
    return () => controller.abort()
  }, [id, check, revision])
  useEffect(() => {
    const recheck = () => retry(value => value + 1)
    window.addEventListener('facturamas:unlocked', recheck)
    window.addEventListener('focus', recheck)
    return () => {
      window.removeEventListener('facturamas:unlocked', recheck)
      window.removeEventListener('focus', recheck)
    }
  }, [])
  return { status, refresh: () => retry(value => value + 1) }
}

export const AvailabilityContext = createContext<ReturnType<typeof useModelStatus>>({
  status: undefined, refresh: () => {},
})
export const useAvailability = () => useContext(AvailabilityContext)
