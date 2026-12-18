import { useEffect, useMemo, useState } from 'react'
import { APP_VERSION as CURRENT_VERSION } from '../constants'
import { readPreference, savePreference } from '../utils/preferences'

const VERSION_ENDPOINT =
  import.meta.env.VITE_VERSION_URL || 'https://facturamas.es/version.json'
const DISMISSED_VERSION_KEY = 'facturamas.dismissedVersion'

interface VersionInfo {
  latestVersion?: string
  releaseUrl?: string
  releaseNotes?: string
  downloads?: {
    windows?: string
    macos?: string
  }
}

interface GitHubRelease {
  tag_name?: string
  html_url?: string
  body?: string
}

function normalizeVersion(version?: string) {
  return typeof version === 'string' ? version.trim().replace(/^v/i, '') : ''
}

function compareVersions(left: string, right: string) {
  const leftParts = normalizeVersion(left).split('.').map((part) => Number.parseInt(part, 10) || 0)
  const rightParts = normalizeVersion(right).split('.').map((part) => Number.parseInt(part, 10) || 0)
  const length = Math.max(leftParts.length, rightParts.length)

  for (let index = 0; index < length; index += 1) {
    const leftPart = leftParts[index] || 0
    const rightPart = rightParts[index] || 0

    if (leftPart > rightPart) return 1
    if (leftPart < rightPart) return -1
  }

  return 0
}

function normalizeVersionInfo(data: VersionInfo | GitHubRelease): VersionInfo {
  if ('tag_name' in data || 'html_url' in data) {
    return {
      latestVersion: data.tag_name,
      releaseUrl: data.html_url,
      releaseNotes: data.body,
    }
  }

  return data as VersionInfo
}

export function downloadLink(value: unknown) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Ignore malformed remote metadata. */ }
}

function getPlatformDownloadUrl(versionInfo: VersionInfo) {
  const platform = window.navigator.platform.toLowerCase()
  const userAgent = window.navigator.userAgent.toLowerCase()

  if (platform.includes('win') || userAgent.includes('windows')) {
    return versionInfo.downloads?.windows
  }

  if (platform.includes('mac') || userAgent.includes('mac os')) {
    return versionInfo.downloads?.macos
  }

  return versionInfo.releaseUrl
}

export default function UpdateNotice() {
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null)
  const [dismissedVersion, setDismissedVersion] = useState(() => {
    return readPreference(DISMISSED_VERSION_KEY)
  })

  useEffect(() => {
    const controller = new AbortController()

    async function checkVersion() {
      try {
        const response = await fetch(`${VERSION_ENDPOINT}?t=${Date.now()}`, {
          cache: 'no-store',
          signal: controller.signal,
        })

        if (!response.ok) return

        const data = (await response.json()) as VersionInfo | GitHubRelease
        const info = normalizeVersionInfo(data)
        if (/^\d+\.\d+\.\d+$/.test(normalizeVersion(info.latestVersion))) setVersionInfo(info)
      } catch { /* A missing release feed must not block local work. */ }
    }

    checkVersion()

    return () => controller.abort()
  }, [])

  const hasUpdate = useMemo(() => {
    if (!versionInfo?.latestVersion) return false
    if (normalizeVersion(versionInfo.latestVersion) === normalizeVersion(dismissedVersion)) return false
    return compareVersions(versionInfo.latestVersion, CURRENT_VERSION) > 0
  }, [dismissedVersion, versionInfo?.latestVersion])

  if (!hasUpdate || !versionInfo?.latestVersion) return null

  const downloadUrl = downloadLink(getPlatformDownloadUrl(versionInfo)) ?? downloadLink(versionInfo.releaseUrl) ?? 'https://facturamas.es/#descargar'

  const dismiss = () => {
    const latestVersion = normalizeVersion(versionInfo.latestVersion)
    savePreference(DISMISSED_VERSION_KEY, latestVersion)
    setDismissedVersion(latestVersion)
  }

  return (
    <div className="border-b border-blue-100 bg-blue-50">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 text-sm text-blue-950 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <div>
          <p className="font-semibold">Nueva versión disponible · v{normalizeVersion(versionInfo.latestVersion)}</p>
          <p className="mt-1 text-blue-800">
            Tienes Facturamas v{CURRENT_VERSION}. Descarga la nueva versión para actualizar la aplicación.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={downloadUrl}
            target="_blank"
            rel="noreferrer"
            className="rounded-md bg-blue-700 px-3 py-2 font-medium text-white hover:bg-blue-800"
          >
            Descargar
          </a>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-md px-3 py-2 font-medium text-blue-800 hover:bg-blue-100"
          >
            Ocultar
          </button>
        </div>
      </div>
    </div>
  )
}
