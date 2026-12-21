import { lazy, Suspense, useCallback, useContext, useEffect, useState } from 'react'
import { useRead } from '../hooks/useRead'
import { useForm } from 'react-hook-form'
import { formResolver } from '../utils/formResolver'
import {
  Building2, Cloud, ContactRound, Database, Landmark, ReceiptText, Save,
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
import './settings.css'

const AccountingSettings = lazy(() => import('../accounting/AccountingSettings'))
export type SettingsSection = 'backups' | 'accounting'

interface SettingsProps {
  activeProfile: Profile
  onProfileUpdated: () => void
  settingsSection?: SettingsSection
}

const pages = [
  { key: 'profile', name: 'Perfil y facturación', Icon: SlidersHorizontal },
  { key: 'accounting', name: 'Configuración contable', Icon: Settings2 },
  { key: 'backups', name: 'Copias de seguridad', Icon: Cloud },
  { key: 'security', name: 'Seguridad', Icon: ShieldCheck },
  { key: 'ai', name: 'Apple Intelligence', Icon: Sparkles },
  { key: 'data', name: 'Gestión de datos', Icon: Database },
] as const

export default function Settings({ activeProfile: profile, onProfileUpdated, settingsSection }: SettingsProps) {
  const [page, setPage] = useState<typeof pages[number]['key']>(settingsSection ?? 'profile')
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
  const { register, handleSubmit, reset, formState: { errors, isDirty, isSubmitting } } = useForm<Settings>({
    resolver: formResolver<Settings>(SettingsSchema),
  })

  useTabStatus(isDirty || scheduleDirty || accountingDirty || securityDirty || documentsDirty)
  useEffect(() => { if (settingsSection) setPage(settingsSection) }, [settingsSection])

  const applySettings = useCallback(({ data }: { data: Settings }) => {
    reset(data)
    setSaved(false)
    setError('')
  }, [reset])
  const { status, reload } = useRead(settingsAPI.getSettings, applySettings, false)
  const loading = status === 'loading'
  const unavailable = status === 'failed'
  const message = unavailable ? 'No se pudo cargar la configuración del perfil.' : error

  async function submit(data: Settings) {
    setError('')
    setSaved(false)
    try {
      const response = await settingsAPI.updateSettings({ ...data, defaultWithholding: company ? 0 : data.defaultWithholding })
      reset(response.data)
      setSaved(true)
      onProfileUpdated()
    } catch (reason) {
      setError(apiError(reason, 'No se pudieron guardar los cambios.'))
    }
  }

  function field(key: keyof Settings, label: string, type = 'text', className = '') {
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
          (key === 'data' && documentsDirty)) && <i aria-label="Cambios sin guardar" />}
      </button>)}
    </nav>

    <form hidden={page !== 'profile'} noValidate onSubmit={handleSubmit(submit)}>
      <fieldset disabled={loading || unavailable || isSubmitting} className="prefs-columns">
        <section className="prefs-panel">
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
        </section>
        <section className="prefs-panel">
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
          <h2><Landmark />Pago e identidad</h2>
          <div className="prefs-grid">
            {field('iban', 'IBAN', 'text', 'full')}
            {field('logoUrl', 'URL del logotipo', 'text', 'full')}
          </div>
        </section>
      </fieldset>
      <div className="prefs-actions end">
        {message && <p role="alert" className="prefs-warning">{message}</p>}
        {saved && !message && !isDirty && <p role="status" className="prefs-success">Configuración guardada.</p>}
        <button className="prefs-btn" type="button" disabled={loading || isSubmitting || (!isDirty && !message)} onClick={reload}>
          {message && !isDirty ? 'Volver a cargar' : 'Descartar cambios'}
        </button>
        <button className="prefs-btn primary" type="submit" disabled={loading || unavailable || isSubmitting || !isDirty}>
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
