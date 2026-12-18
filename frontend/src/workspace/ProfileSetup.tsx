import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Building2, RotateCcw, UserRound, X } from 'lucide-react'
import ManualBackups from '../pages/ManualBackups'
import { apiError, profilesAPI } from '../services/api'
import type { Profile } from '../types'
import { hasProfileId, newProfileSchema, suggestedSeries, type NewProfile } from '../utils/newProfile'
import { Popup } from './Launcher'

const types = [
  { type: 'company', label: 'Sociedad', Icon: Building2 },
  { type: 'self_employed', label: 'Autónomo', Icon: UserRound },
] as const

interface Props {
  close?: () => void
  created: (profile: Profile & { id: string }) => void
  keepDrafts?: boolean
}

export function ProfileSetup({ close, created, keepDrafts }: Props) {
  const [restoring, setRestoring] = useState(false)
  const { handleSubmit, watch, register, resetField, setError, formState: { errors, dirtyFields, isSubmitting } } = useForm<NewProfile>({
    resolver: zodResolver(newProfileSchema),
    defaultValues: { country: 'España' },
  })
  const type = watch('type')
  const nameLabel = type === 'company' ? 'Razón social' : type === 'self_employed' ? 'Nombre y apellidos' : 'Nombre o razón social'

  async function submit(values: NewProfile) {
    try {
      const { data } = await profilesAPI.createProfile(values)
      if (!hasProfileId(data)) {
        setError('root', { message: 'No se pudo confirmar el alta. Vuelve a abrir la aplicación antes de repetirla.' })
        return
      }
      created(data)
    } catch (error) {
      setError('root', { message: apiError(error, 'No se pudo crear el perfil. Comprueba la conexión e inténtalo de nuevo.') })
    }
  }

  function field(key: Exclude<keyof NewProfile, 'type'>, label: string) {
    return <label>
      {label}
      <input type={key === 'email' ? 'email' : 'text'} {...register(key)}
        required aria-invalid={!!errors[key]} />
      {errors[key] && <small>{errors[key].message}</small>}
    </label>
  }

  const form = <form className="fm-new-profile" onSubmit={handleSubmit(submit)} noValidate hidden={restoring}>
    {close && <header>
      <h2>Nuevo perfil</h2>
      <button type="button" className="fm-icon" aria-label="Cerrar" onClick={close} disabled={isSubmitting}><X /></button>
    </header>}
    <fieldset disabled={isSubmitting}>
      <legend>Tipo de perfil</legend>
      <div className="fm-profile-types">
        {types.map(({ type: value, label, Icon }) =>
          <label key={value}>
            <Icon size={18} />{label}
            <input type="radio" value={value} required {...register('type', {
              onChange: event => {
                if (!dirtyFields.defaultSeries) resetField('defaultSeries', { defaultValue: suggestedSeries(event.target.value) })
              },
            })} />
          </label>
        )}
      </div>
      {errors.type && <small>{errors.type.message}</small>}
      <div className="fm-profile-fields">
        {field('name', nameLabel)}
        {field('taxId', type === 'self_employed' ? 'NIF' : 'NIF / CIF')}
        {field('address', 'Dirección fiscal')}
        {field('postalCode', 'Código postal')}
        {field('city', 'Ciudad')}
        {field('country', 'País')}
        {field('email', 'Correo electrónico')}
        {field('defaultSeries', 'Serie de facturas')}
      </div>
    </fieldset>
    {close && <p>{keepDrafts
      ? 'Tus borradores seguirán abiertos. Podrás cambiar al nuevo perfil desde el menú.'
      : 'Cada perfil tiene sus propias facturas y clientes. Al crear el perfil se abrirá su configuración.'}</p>}
    {errors.root && <p role="alert">{errors.root.message}</p>}
    <footer>
      {close
        ? <button type="button" onClick={close} disabled={isSubmitting}>Cancelar</button>
        : <button type="button" className="fm-restore" disabled={isSubmitting} onClick={() => setRestoring(true)}>
            <RotateCcw size={15} />Restaurar una copia
          </button>}
      <button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Creando…' : 'Crear perfil'}</button>
    </footer>
  </form>
  if (close) return <Popup label="Nuevo perfil" close={() => { if (!isSubmitting) close() }}>{form}</Popup>

  return <main className="fm-workspace fm-first-run">
    <div className="fm-first-content">
      <header>
        <div className="fm-brand"><img src="/brand/facturamas-icon.png" alt="" />Facturamas</div>
        <h1>{restoring ? 'Recupera tus datos' : 'Crea tu primer perfil'}</h1>
        {!restoring && <p>Indica quién emite las facturas. Podrás añadir más perfiles y mantener separados sus clientes y documentos.</p>}
      </header>
      {form}
      {restoring && <div className="fm-page prefs">
        <ManualBackups onBack={() => setRestoring(false)} />
      </div>}
    </div>
  </main>
}
