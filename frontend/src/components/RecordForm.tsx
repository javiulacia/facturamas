import type { FormEventHandler, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Profile } from '../types'

interface RecordFormProps {
  title: string
  profile: Profile
  backTo: string
  onSubmit: FormEventHandler<HTMLFormElement>
  saving: boolean
  submitLabel: string
  children: ReactNode
}

export default function RecordForm({ title, profile, backTo, onSubmit, saving, submitLabel, children }: RecordFormProps) {
  const navigate = useNavigate()

  return (
    <form className="w-full space-y-8" onSubmit={onSubmit}>
      <div>
        <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
        <p className="mt-2 text-sm text-gray-500">{profile.name}</p>
      </div>
      {children}
      <div className="flex flex-wrap justify-end gap-3 pb-8">
        <button type="button" disabled={saving} onClick={() => navigate(backTo)}
          className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
          Cancelar
        </button>
        <button type="submit" disabled={saving}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
          {saving ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
