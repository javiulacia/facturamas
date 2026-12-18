import { useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil, Trash2 } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { apiError } from '../services/api'
import type { Profile } from '../types'
import LoadError from './LoadError'

interface RecordRow {
  id?: string
  name: string
}

export interface Column<T> {
  label: string
  value: (row: T) => string | number | undefined
  render?: (row: T) => ReactNode
}

interface RecordListProps<T extends RecordRow> {
  profile: Profile
  title: string
  path: string
  createLabel: string
  objectLabel: string
  placeholder: string
  load: (signal: AbortSignal) => Promise<{ data: T[] | null }>
  remove: (id: string) => Promise<unknown>
  columns: Column<T>[]
  searchText: (row: T) => string
  subtitle?: (row: T) => string
  extraAction?: (row: T, reload: () => Promise<void>, disabled: boolean) => ReactNode
  busy?: boolean
}

const normalize = (text: string) => text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })
const nameColumn: Column<RecordRow> = { label: 'Nombre', value: row => row.name }
const action = 'inline-flex h-9 w-9 items-center justify-center rounded-md border'

export default function RecordList<T extends RecordRow>({
  profile, title, path, createLabel, objectLabel, placeholder, load, remove, columns, searchText, subtitle, extraAction, busy,
}: RecordListProps<T>) {
  const { rows, setRows, loading, failed, reload } = useCollection(load)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ index: number; ascending: boolean } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const navigate = useNavigate()
  const plural = title.toLowerCase()
  const term = normalize(query)
  const headers: Column<T>[] = useMemo(() => [nameColumn, ...columns], [columns])
  const visible = useMemo(() => {
    const matches = term ? rows.filter(row => normalize(searchText(row)).includes(term)) : rows
    if (!sort) return matches
    const { value } = headers[sort.index]
    return [...matches].sort((a, b) => {
      const left = value(a)
      const right = value(b)
      const order = typeof left === 'number' && typeof right === 'number'
        ? left - right : collator.compare(String(left ?? ''), String(right ?? ''))
      return sort.ascending ? order : -order
    })
  }, [rows, term, sort, headers, searchText])

  const deleteRow = async (row: T) => {
    if (!row.id || !window.confirm(`¿Eliminar ${objectLabel} ${row.name}?`)) return
    setDeleting(true)
    try {
      await remove(row.id)
      setRows(current => current.filter(item => item.id !== row.id))
    } catch (error) {
      alert(apiError(error, 'Error al eliminar ' + objectLabel))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">{title}</h1>
          <p className="mt-2 text-sm text-gray-500">
            {profile.name}
            {!failed && !loading && <span> · {term ? `${visible.length} de ${rows.length}` : rows.length}
              {rows.length === 1 ? ' registro' : ' registros'}</span>}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input type="search" aria-label={'Buscar ' + plural} placeholder={placeholder} value={query}
            onChange={event => setQuery(event.target.value)}
            className="w-full rounded-md border border-gray-300 px-4 py-2 sm:w-64" />
          <button type="button" onClick={() => navigate(path + '/new')}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            {createLabel}
          </button>
        </div>
      </div>
      {failed ? (
        <LoadError name={'la lista de ' + plural} retry={reload} />
      ) : loading && !rows.length ? (
        <p role="status" className="text-center text-gray-500">Cargando {plural}…</p>
      ) : !visible.length ? (
        <p role="status" className="rounded-lg bg-white p-8 text-center text-gray-500 shadow">
          {term ? `No se encontraron ${plural}.` : `Todavía no hay ${plural} en este perfil.`}
        </p>
      ) : (
        <table className="fm-record-list w-full overflow-hidden rounded-lg bg-white text-left shadow"
          aria-label={title} aria-busy={loading}>
          <thead className="bg-gray-50">
            <tr>
              {headers.map(({ label }, index) => {
                const selected = sort?.index === index
                const Indicator = selected ? (sort.ascending ? ArrowUp : ArrowDown) : ArrowUpDown
                return (
                  <th key={label} scope="col" aria-sort={selected ? (sort.ascending ? 'ascending' : 'descending') : undefined}>
                    <button type="button" className="inline-flex items-center gap-2 text-left hover:text-gray-700"
                      onClick={() => setSort({ index, ascending: !selected || !sort.ascending })}>
                      {label}<Indicator size={12} aria-hidden="true" className={selected ? 'text-blue-600' : 'text-gray-400'} />
                    </button>
                  </th>
                )
              })}
              <th scope="col" className="w-px">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(row => {
              const editPath = `${path}/${row.id}/edit`
              const disabled = !row.id || !!busy || deleting || loading
              return (
                <tr key={row.id} className="text-sm text-gray-700">
                  <td className="font-semibold text-gray-900">
                    {disabled ? row.name : <Link to={editPath} className="fm-record">{row.name}</Link>}
                    {subtitle && <p className="mt-1 text-xs font-normal text-gray-500">{subtitle(row)}</p>}
                  </td>
                  {columns.map(column => (
                    <td key={column.label} data-label={column.label}>
                      {column.render ? column.render(row) : column.value(row) || '—'}
                    </td>
                  ))}
                  <td>
                    <div className="flex items-center gap-2">
                      {extraAction?.(row, reload, disabled)}
                      <button type="button" title="Editar" aria-label="Editar" disabled={disabled}
                        className={action} onClick={() => navigate(editPath)}><Pencil size={16} /></button>
                      <button type="button" title="Eliminar" aria-label="Eliminar" disabled={disabled}
                        className={action} onClick={() => deleteRow(row)}><Trash2 size={16} /></button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
