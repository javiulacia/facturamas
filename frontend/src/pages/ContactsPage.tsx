import RecordList, { type Column } from '../components/RecordList'
import { contactsAPI } from '../services/api'
import type { Contact, Profile } from '../types'

const columns: Column<Contact>[] = [
  { label: 'Empresa', value: contact => contact.company },
  { label: 'Cargo', value: contact => contact.role },
  { label: 'Teléfono', value: contact => contact.phone },
  { label: 'Correo electrónico', value: contact => contact.email },
]

const searchText = (contact: Contact) =>
  [contact.name, contact.company, contact.role, contact.phone, contact.email].join(' ')

export default function ContactsPage({ activeProfile }: { activeProfile: Profile }) {
  return (
    <RecordList profile={activeProfile} title="Contactos" path="/contacts" createLabel="Nuevo contacto"
      objectLabel="el contacto" placeholder="Nombre, empresa o teléfono"
      load={contactsAPI.listContacts} remove={contactsAPI.deleteContact} columns={columns} searchText={searchText} />
  )
}
