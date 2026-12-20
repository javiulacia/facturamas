import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient, settingsAPI } from '../services/api'
import ManualBackups from './ManualBackups'

const profile = { id: 'a'.repeat(24), name: 'Empresa de prueba' }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function choose(data: object) {
  vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [] })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const save = vi.spyOn(settingsAPI, 'importBackup')
  const { container } = render(<ManualBackups onBack={vi.fn()} />)
  const file = { name: 'copia.json', text: async () => JSON.stringify({ profiles: [profile], ...data }) }
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } })
  return { confirm, save }
}

test('previsualiza los hechos contables de la copia v5 y respeta la cancelación', async () => {
  const { confirm, save } = choose({ version: 5, scope: 'profile', profileId: profile.id, accountingEvents: [{}, {}] })
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Copia v5[\s\S]*2 hechos contables/)))
  expect(save).not.toHaveBeenCalled()
})

test.each([1, 2, 3, 4])('avisa de la ausencia de historial en la copia general v%d', async version => {
  const { confirm, save } = choose({ version })
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringContaining('sin historial contable')))
  expect(save).not.toHaveBeenCalled()
})

test.each([{ version: 5 }, { version: 6 }, { version: 4, accountingEvents: [{}] }])(
  'rechaza un historial incompatible con su versión', async data => {
    const { confirm, save } = choose(data)
    await screen.findByRole('alert')
    expect(confirm).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })
