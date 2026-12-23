import { lazy, Suspense, useCallback, useContext, useEffect, useState } from 'react'
import { useRead } from '../hooks/useRead'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { formResolver } from '../utils/formResolver'
import {
  Building2, Cloud, ContactRound, Database, Landmark, ReceiptText, Save, ClipboardList,
  Monitor, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, UserRound,
} from 'lucide-react'
import { TabContext, useTabStatus } from '../workspace/refresh'
import { apiError, settingsAPI } from '../services/api'
import type { Profile } from '../types'
import { SettingsSchema, type Settings } from '../utils/validation'
import { AssistantSettings } from '../assistant/AssistantSettings'
import CloudSchedule from './CloudSchedule'
import ManualBackups from './ManualBackups'
import SecuritySettings from './SecuritySettings'
import DocumentSettings from './DocumentSettings'
import DataActions from './DataActions'
import ProfileLogo from './ProfileLogo'
import './settings.css'

const AccountingSettings = lazy(() => import('../accounting/AccountingSettings'))
const TaxSettings = lazy(() => import('../hacienda/TaxSettings'))
// The original filename and preview only belong to the unsaved form.
const profileSchema = SettingsSchema.omit({ logoUrl: true }).extend({
  logo: z.union([SettingsSchema.shape.logoUrl, z.object({ name: z.string(), src: z.string() })]),
})
type ProfileForm = z.infer<typeof profileSchema>

function profileForm({ logoUrl, ...settings }: Settings): ProfileForm {
  return { phone: '', iban: '', ...settings, logo: logoUrl ?? '' }
}

export type SettingsSection = 'backups' | 'accounting' | 'hacienda' | `hacienda/${string}`

interface SettingsProps {
  activeProfile: Profile
  onProfileUpdated: () => void
  settingsSection?: SettingsSection
}

const pages = [
  { key: 'profile', name: 'Perfil y facturación', Icon: SlidersHorizontal },
  { key: 'accounting', name: 'Configuración contable', Icon: Settings2 },
  { key: 'hacienda', name: 'Hacienda', Icon: ClipboardList },
  { key: 'backups', name: 'Copias de seguridad', Icon: Cloud },
  { key: 'security', name: 'Seguridad', Icon: ShieldCheck },
  { key: 'ai', name: 'Apple Intelligence', Icon: Sparkles },
  { key: 'data', name: 'Gestión de datos', Icon: Database },
] as const

export default function Settings({ activeProfile: profile, onProfileUpdated, settingsSection }: SettingsProps) {
  const [page, setPage] = useState<typeof pages[number]['key']>('profile')
  const [taxTarget, setTaxTarget] = useState<{ path: string }>()
  const [taxDirty, setTaxDirty] = useState(false)
  const { active } = useContext(TabContext)
  const [accountingDirty, setAccountingDirty] = useState(false)
  const [scheduleDirty, setScheduleDirty] = useState(false)
  const [securityDirty, setSecurityDirty] = useState(false)
  const [documentsDirty, setDocumentsDirty] = useState(false)
  const documents = window.invoicesDesktop?.documents
  const security = window.invoicesDesktop?.security
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const company = profile.type === 'company'
  const [readingLogo, setReadingLogo] = useState(false)
  const { control, register, handleSubmit, reset, formState: { errors, isDirty, isSubmitting } } = useForm<ProfileForm>({
    resolver: formResolver<ProfileForm>(profileSchema),
  })

  useTabStatus(isDirty || scheduleDirty || accountingDirty || securityDirty || documentsDirty || taxDirty)
  useEffect(() => {
    if (!settingsSection) return
    if (settingsSection === 'accounting' || settingsSection === 'backups') setPage(settingsSection)
    else {
      setPage('hacienda')
      setTaxTarget({ path: settingsSection })
    }
  }, [settingsSection])

  const applySettings = useCallback(({ data }: { data: Settings }) => {
    reset(profileForm(data))
    setSaved(false)
    setError('')
  }, [reset])
  const { status, reload } = useRead(settingsAPI.getSettings, applySettings, false)
  const loading = status === 'loading'
  const unavailable = status === 'failed'
  const message = unavailable ? 'No se pudo cargar la configuración del perfil.' : error

  async function submit({ logo, ...data }: ProfileForm) {
    if (readingLogo || !profile.id) return
    setError('')
    setSaved(false)
    try {
      const response = await settingsAPI.updateSettings(profile.id, {
        ...data, defaultWithholding: company ? 0 : data.defaultWithholding,
        ...(typeof logo === 'object'
          ? { logoData: logo.src.slice(logo.src.indexOf(',') + 1), logoUrl: '' }
          : { logoUrl: logo }),
      })
      reset(profileForm(response.data))
      setSaved(true)
      onProfileUpdated()
    } catch (reason) {
      setError(apiError(reason, 'No se pudieron guardar los cambios.'))
    }
  }

  function field(key: Exclude<keyof ProfileForm, 'logo'>, label: string, type = 'text', className = '') {
    return <label className={className}>
      {label}
      <input type={type} {...register(key, type === 'number' ? { valueAsNumber: true } : {})}
        step={type === 'number' ? '0.1' : undefined} aria-invalid={!!errors[key]} />
      {errors[key] && <small>{errors[key]?.message}</small>}
    </label>
  }

  return <div className="prefs">
    <header>
      <div>
        <h1>Configuración</h1>
        {page === 'security' ? <p><Monitor />Este Mac · Todos los perfiles de Facturamas</p>
          : <p>{company ? <Building2 /> : <UserRound />}{company ? 'Sociedad' : 'Autónomo'} · {profile.name}</p>}
      </div>
    </header>
    <nav aria-label="Secciones de configuración">
      {pages.map(({ key, name, Icon }) => (key !== 'security' || security) && <button key={key} aria-pressed={page === key} onClick={() => setPage(key)}>
        <Icon />{name}
        {((key === 'profile' && isDirty) || (key === 'backups' && scheduleDirty) ||
          (key === 'accounting' && accountingDirty) || (key === 'security' && securityDirty) ||
          (key === 'hacienda' && taxDirty) || (key === 'data' && documentsDirty)) && <i aria-label="Cambios sin guardar" />}
      </button>)}
    </nav>

    <form hidden={page !== 'profile'} noValidate onSubmit={handleSubmit(submit)}>
      <fieldset disabled={loading || unavailable || isSubmitting} className="prefs-columns">
        <div className="prefs-panel">
          <h2><Building2 />Datos fiscales</h2>
          <div className="prefs-grid">
            {field('name', company ? 'Razón social' : 'Nombre y apellidos', 'text', 'wide')}
            {field('taxId', company ? 'NIF / CIF' : 'NIF')}
            {field('address', 'Dirección fiscal', 'text', 'full')}
            {field('postalCode', 'Código postal')}
            {field('city', 'Ciudad')}
            {field('country', 'País')}
          </div>
          <hr />
          <h2><ContactRound />Contacto</h2>
          <div className="prefs-grid">
            {field('email', 'Correo electrónico', 'email', 'wide')}
            {field('phone', 'Teléfono', 'tel')}
          </div>
          <hr />
          <section aria-label="Pago">
            <h2><Landmark />Pago</h2>
            <div className="prefs-grid">
              {field('iban', 'IBAN', 'text', 'full')}
            </div>
          </section>
        </div>
        <div className="prefs-panel">
          <h2><ReceiptText />Facturación</h2>
          <div className="prefs-grid pairs">
            {field('defaultSeries', 'Serie de facturas')}
            <label>Moneda
              <select {...register('defaultCurrency')}>
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
              </select>
            </label>
            {field('defaultVat', 'IVA por defecto (%)', 'number')}
            {!company && field('defaultWithholding', 'IRPF por defecto (%)', 'number')}
          </div>
          <hr />
          <Controller control={control} name="logo" render={({ field, fieldState }) =>
            <ProfileLogo key={loading ? 'loading' : profile.id} profileId={profile.id}
              value={field.value} onChange={field.onChange} urlRef={field.ref} error={fieldState.error?.message}
              reading={readingLogo} onReading={setReadingLogo} />
          } />
        </div>
      </fieldset>
      <div className="prefs-actions end">
        {message && <p role="alert" className="prefs-warning">{message}</p>}
        {saved && !message && !isDirty && <p role="status" className="prefs-success">Configuración guardada.</p>}
        <button className="prefs-btn" type="button" disabled={loading || readingLogo || isSubmitting || (!isDirty && !message)} onClick={reload}>
          {message && !isDirty ? 'Volver a cargar' : 'Descartar cambios'}
        </button>
        <button className="prefs-btn primary" type="submit" disabled={loading || unavailable || readingLogo || isSubmitting || !isDirty || !profile.id}>
          <Save />{isSubmitting ? 'Guardando…' : 'Guardar configuración'}
        </button>
      </div>
    </form>

    {(page === 'accounting' || accountingDirty) && <div hidden={page !== 'accounting'}>
      <TabContext.Provider value={{ active: active && page === 'accounting', report: setAccountingDirty }}>
        <Suspense fallback={<p role="status">Cargando la contabilidad…</p>}>
          <AccountingSettings key={profile.id} profile={profile} />
        </Suspense>
      </TabContext.Provider>
    </div>}
    {(page === 'hacienda' || taxDirty) && <div hidden={page !== 'hacienda'}>
      <Suspense fallback={<p role="status">Cargando las obligaciones fiscales…</p>}>
        <TaxSettings key={profile.id} profile={profile} visible={active && page === 'hacienda'}
          target={taxTarget} onDirty={setTaxDirty} />
      </Suspense>
    </div>}
    <div id="backups" hidden={page !== 'backups'} className="prefs-columns">
      <CloudSchedule profileId={profile.id!} visible={page === 'backups'} onDirty={setScheduleDirty} />
      <ManualBackups profile={profile} />
    </div>
    {security && (page === 'security' || securityDirty) && <div hidden={page !== 'security'}>
      <SecuritySettings api={security} visible={active && page === 'security'} onDirty={setSecurityDirty} />
    </div>}
    {page === 'ai' && <AssistantSettings profile={profile} />}
    <div hidden={page !== 'data'}>
      {documents && profile.id && (page === 'data' || documentsDirty) &&
        <DocumentSettings key={profile.id} api={documents} profileId={profile.id}
          visible={active && page === 'data'} onDirty={setDocumentsDirty} />}
      <DataActions key={'delete-' + profile.id} profile={profile} visible={active && page === 'data'} backups={() => setPage('backups')} />
    </div>
  </div>
}
