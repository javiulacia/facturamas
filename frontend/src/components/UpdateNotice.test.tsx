import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import UpdateNotice from './UpdateNotice'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const releaseUrl = 'https://example.org/releases/latest'
const macos = 'https://example.org/Facturamas-macOS-arm64.zip'

test.each([
  [{ latestVersion: '999.0.0', downloads: { macos }, releaseUrl }, macos],
  [{ latestVersion: '999.0.0', downloads: { macos: 'file:///tmp/test' }, releaseUrl }, releaseUrl],
  [{ tag_name: 'v999.0.0', html_url: releaseUrl }, releaseUrl],
  [{ latestVersion: '999.0.0', releaseUrl: 'http://example.org' }, 'https://facturamas.es/#descargar'],
])('ofrece la descarga de macOS o una página HTTPS de respaldo para %j', async (feed, expected) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => feed }))
  render(<UpdateNotice />)
  const link = await screen.findByRole('link', { name: 'Descargar para macOS' })
  expect(link.getAttribute('href')).toBe(expected)
})
