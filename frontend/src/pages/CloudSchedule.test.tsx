import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CloudSchedule from './CloudSchedule'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const profileId = 'a'.repeat(24)
const config = { enabled: false, frequency: 'daily', time: '20:00', weekday: 1, day: 1, folder: 'Facturamas' }

function setup(store: boolean) {
  vi.stubEnv('VITE_MAC_APP_STORE', store ? '1' : '')
  const state = { ...config, nextRun: null, lastSuccess: null, lastFile: null, error: null, running: false }
  const backups = {
    status: vi.fn().mockResolvedValue({ state, available: false }),
    choose: vi.fn().mockResolvedValue({ folder: config.folder, selection: 'once' }),
    save: vi.fn().mockResolvedValue({ state: { ...state, enabled: true }, available: true }),
  }
  vi.stubGlobal('invoicesDesktop', { backups })
  render(<CloudSchedule profileId={profileId} visible onDirty={vi.fn()} />)
  return backups
}

test('MAS permite conceder acceso inicial aunque la carpeta se llame igual que la predeterminada', async () => {
  const user = userEvent.setup()
  const backups = setup(true)
  const choose = await screen.findByRole('button', { name: 'Elegir carpeta' })
  expect(screen.getByRole('switch').matches(':disabled')).toBe(true)
  await user.click(choose)
  await user.click(screen.getByRole('switch'))
  await user.click(screen.getByRole('button', { name: 'Guardar programación' }))
  await waitFor(() => expect(backups.save).toHaveBeenCalledWith(profileId, { ...config, enabled: true }, 'once'))
})

test('descartar una selección de MAS conserva la programación guardada', async () => {
  const user = userEvent.setup()
  const backups = setup(true)
  await user.click(await screen.findByRole('button', { name: 'Elegir carpeta' }))
  await user.click(screen.getByRole('button', { name: 'Descartar' }))
  expect(backups.save).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Hacer copia ahora' }).matches(':disabled')).toBe(true)
})

test('la edición directa mantiene la selección desactivada si iCloud no está disponible', async () => {
  setup(false)
  const choose = await screen.findByRole('button', { name: 'Elegir carpeta' })
  expect(choose.matches(':disabled')).toBe(true)
})
