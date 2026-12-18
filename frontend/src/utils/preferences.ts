// Preferences may be unavailable in private browsers or when storage is full.
// The active workspace must remain usable independently of this cache.
export function readPreference(key: string) {
  try { return window.localStorage.getItem(key) ?? '' }
  catch { return '' }
}

export function savePreference(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value)
    else window.localStorage.removeItem(key)
  } catch { /* The preference still applies in this window. */ }
}
