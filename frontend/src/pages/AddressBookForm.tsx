import { useCallback } from 'react'
import { useForm, type DefaultValues, type FieldPath, type Resolver } from 'react-hook-form'
import { useNavigate, useParams } from 'react-router-dom'
import LoadError from '../components/LoadError'
import RecordForm from '../components/RecordForm'
import { useRead } from '../hooks/useRead'
import { apiError, clientsAPI, contactsAPI } from '../services/api'
import type { Client, Contact, Profile } from '../types'
import { formResolver } from '../utils/formResolver'
import { ClientSchema, ContactSchema } from '../utils/validation'
import { useTabStatus } from '../workspace/refresh'

type Entry = Client | Contact

interface EditorProps<T extends Entry> {
  profile: Profile
  backTo: string
  noun: string
  initial: DefaultValues<T>
  resolver: Resolver<T>
  load: (id: string, signal: AbortSignal) => Promise<{ data: T }>
  create: (data: T) => Promise<unknown>
  update: (id: string, data: T) => Promise<unknown>
  sections: {
    title: string
    fields: {
      key: FieldPath<T>
      label: string
      type?: 'email' | 'tel'
      required?: boolean
      wide?: boolean
    }[]
  }[]
}

function Editor<T extends Entry>({ profile, backTo, noun, initial, resolver, load, create, update, sections }: EditorProps<T>) {
  const { id } = useParams()
  const navigate = useNavigate()
  const { register, reset, handleSubmit, formState, getFieldState } = useForm<T>({ defaultValues: initial, resolver })
  const { isDirty, isSubmitting, defaultValues } = formState
  useTabStatus(isDirty, id ? defaultValues?.name : undefined)

  const query = useCallback(async (signal: AbortSignal) => {
    if (!id) throw Error('Falta el identificador.')
    const { data } = await load(id, signal)
    if (data?.id !== id || !data.name) throw Error('Ficha incorrecta.')
    return { ...initial, ...data }
  }, [id, initial, load])
  // A change elsewhere must refresh the list, never replace a draft in this tab.
  const { status, reload } = useRead(id ? query : null, reset, false)

  const save = async (data: T) => {
    try {
      if (id) await update(id, data)
      else await create(data)
      navigate(backTo, { replace: true })
    } catch (error) {
      alert(apiError(error, 'Error al guardar el ' + noun))
    }
  }

  if (status === 'failed') return <LoadError name={'el ' + noun} retry={reload} />
  if (status === 'loading') return <p role="status">Cargando {noun}…</p>
  return (
    <RecordForm title={(id ? 'Editar ' : 'Nuevo ') + noun} profile={profile} backTo={backTo}
      onSubmit={handleSubmit(save)} saving={isSubmitting} submitLabel={id ? 'Guardar cambios' : 'Crear ' + noun}>
      {sections.map(section => (
        <section key={section.title} className="rounded-lg bg-white p-4 shadow sm:p-6">
          <h2 className="mb-4 font-semibold text-gray-900">{section.title}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {section.fields.map(({ key, label, type, required, wide }) => {
              const { error } = getFieldState(key, formState)
              return (
                <div key={key} className={wide ? 'sm:col-span-2' : undefined}>
                  <label className="block text-sm font-medium text-gray-700">
                    {label}{required && ' *'}
                    <input type={type ?? 'text'} {...register(key)} aria-required={required} aria-invalid={!!error}
                      className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
                  </label>
                  {error && <p role="alert" className="mt-1 text-sm text-red-500">{error.message}</p>}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </RecordForm>
  )
}

const clientEditor: Omit<EditorProps<Client>, 'profile'> = {
  noun: 'cliente', backTo: '/clients',
  initial: { name: '', taxId: '', address: '', city: '', postalCode: '', country: '', email: '' },
  resolver: formResolver<Client>(ClientSchema),
  load: clientsAPI.getClient, create: clientsAPI.createClient, update: clientsAPI.updateClient,
  sections: [
    { title: 'Datos del cliente', fields: [
      { key: 'name', label: 'Nombre', required: true, wide: true },
      { key: 'taxId', label: 'NIF/CIF', required: true },
      { key: 'email', label: 'Correo electrónico', type: 'email' },
    ] },
    { title: 'Dirección de facturación', fields: [
      { key: 'address', label: 'Dirección', required: true },
      { key: 'city', label: 'Ciudad', required: true },
      { key: 'postalCode', label: 'Código postal', required: true },
      { key: 'country', label: 'País', required: true },
    ] },
  ],
}

const contactEditor: Omit<EditorProps<Contact>, 'profile'> = {
  noun: 'contacto', backTo: '/contacts',
  initial: { name: '', company: '', role: '', phone: '', email: '' },
  resolver: formResolver<Contact>(ContactSchema),
  load: contactsAPI.getContact, create: contactsAPI.createContact, update: contactsAPI.updateContact,
  sections: [
    { title: 'Datos del contacto', fields: [
      { key: 'name', label: 'Nombre', required: true, wide: true },
      { key: 'company', label: 'Empresa' },
      { key: 'role', label: 'Cargo' },
      { key: 'phone', label: 'Teléfono', type: 'tel' },
      { key: 'email', label: 'Correo electrónico', type: 'email' },
    ] },
  ],
}

export default function AddressBookForm({ kind, activeProfile }: { kind: 'clients' | 'contacts'; activeProfile: Profile }) {
  return kind === 'clients'
    ? <Editor<Client> {...clientEditor} profile={activeProfile} />
    : <Editor<Contact> {...contactEditor} profile={activeProfile} />
}
