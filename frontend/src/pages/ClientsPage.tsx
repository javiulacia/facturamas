import RecordList, { type Column } from '../components/RecordList'
import { clientsAPI } from '../services/api'
import type { Client, Profile } from '../types'

const columns: Column<Client>[] = [
  { label: 'NIF/CIF', value: client => client.taxId, render: client =>
    <span className="inline-block min-w-[10ch]">{client.taxId}</span> },
  { label: 'Dirección', value: client => client.address },
  { label: 'Localidad', value: client => client.city, render: client => `${client.postalCode} ${client.city}` },
  { label: 'País', value: client => client.country, render: client =>
    <span className="inline-block min-w-[7ch]">{client.country}</span> },
  { label: 'Correo electrónico', value: client => client.email },
]

const searchText = (client: Client) =>
  [client.name, client.taxId, client.address, client.postalCode, client.city, client.country, client.email].join(' ')

export default function ClientsPage({ activeProfile }: { activeProfile: Profile }) {
  return (
    <RecordList profile={activeProfile} title="Clientes" path="/clients" createLabel="Nuevo cliente"
      objectLabel="el cliente" placeholder="Nombre, NIF o dirección"
      load={clientsAPI.listClients} remove={clientsAPI.deleteClient} columns={columns} searchText={searchText} />
  )
}
