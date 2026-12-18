import { createContext, useContext, useEffect, useRef } from 'react'

export const TabContext = createContext({
  active: true,
  report: (_dirty: boolean, _number?: string) => {},
})

export function useTabStatus(dirty: boolean, number?: string) {
  const { report } = useContext(TabContext)
  useEffect(() => { report(dirty, number) }, [report, dirty, number])
}

// A hidden list keeps its search and scroll state. Reload its data only if a
// successful write occurred since the last time the tab was shown.
let revision = 0
export function dataChanged() { revision++ }

export function useRefreshOnChange(reload: () => void) {
  const { active } = useContext(TabContext)
  const seen = useRef(revision)
  useEffect(() => {
    if (active && seen.current !== revision) {
      seen.current = revision
      reload()
    }
  }, [active])
}
