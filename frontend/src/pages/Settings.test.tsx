import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { apiClient } from '../services/api'
import { TabContext } from '../workspace/refresh'
import type { Profile } from '../types'
import Settings, { type SettingsSection } from './Settings'

const profile = { id: 'a'.repeat(24), name: 'Empresa de prueba', type: 'company', taxId: 'DEMO' } as Profile
const adapter = apiClient.defaults.adapter
afterEach(() => {
  cleanup()
  apiClient.defaults.adapter = adapter
})

function mount(section?: SettingsSection) {
  const report = vi.fn()
  const read = vi.fn()
  const write = vi.fn()
  apiClient.defaults.adapter = async config => {
    if (config.method === 'post') write(JSON.parse(config.data), config.headers.get('X-Profile-Id'))
    else read(config.url)
    const data = config.url === '/settings' ? profile : { revision: 0 }
    return { data, status: 200, statusText: 'OK', headers: {}, config }
  }
  const view = (settingsSection?: SettingsSection) =>
    <TabContext.Provider value={{ active: true, report }}>
      <MemoryRouter><Settings activeProfile={profile} onProfileUpdated={vi.fn()} settingsSection={settingsSection} /></MemoryRouter>
    </TabContext.Provider>
  const { rerender } = render(view(section))
  return { read, write, report, open: (key: SettingsSection) => rerender(view(key)) }
}

const section = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Secciones de configuración' }))
  .getByRole('button', { name })

it('integra la contabilidad en Configuración y conserva los dos borradores al cambiar de sección', async () => {
  const { read, write, report } = mount()
  const company = await screen.findByDisplayValue(profile.name)
  expect(read).not.toHaveBeenCalledWith('/accounting')
  expect(screen.queryByRole('link', { name: 'Configuración contable' })).toBeNull()
  fireEvent.change(company, { target: { value: 'Borrador fiscal' } })
  fireEvent.click(section(/Configuración contable/))
  const activity = await screen.findByLabelText('Actividad principal')
  expect(section(/Configuración contable/).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  fireEvent.change(activity, { target: { value: 'Consultoría' } })
  fireEvent.change(screen.getByLabelText('Plan contable'), { target: { value: 'pymes' } })
  fireEvent.click(section(/Perfil y facturación/))
  expect(screen.getByDisplayValue('Borrador fiscal')).toBe(company)
  expect(screen.getAllByLabelText('Cambios sin guardar')).toHaveLength(2)
  fireEvent.click(section(/Configuración contable/))
  expect(screen.getByDisplayValue('Consultoría')).toBe(activity)
  expect(write).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Activar contabilidad' }))
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'setup', config: expect.objectContaining({ activity: 'Consultoría', plan: 'pymes', auto: false }),
  }), profile.id))
  await waitFor(() => expect(screen.getAllByLabelText('Cambios sin guardar')).toHaveLength(1))
  expect(report).toHaveBeenLastCalledWith(true, undefined)
})

it('respeta los accesos directos a contabilidad y copias sin guardar ni perder cambios', async () => {
  const { open, report, write } = mount('accounting')
  fireEvent.change(await screen.findByLabelText('Actividad principal'), { target: { value: 'Servicios' } })
  open('backups')
  expect(section(/Copias de seguridad/).getAttribute('aria-pressed')).toBe('true')
  expect(report).toHaveBeenLastCalledWith(true, undefined)
  open('accounting')
  expect(screen.getByDisplayValue('Servicios')).toBeTruthy()
  expect(write).not.toHaveBeenCalled()
})
