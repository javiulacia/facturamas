import { useId, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useBooks } from './books'
import { eur } from './model'

export function Editor({ children, onSubmit, cancel, action, disabled, warning }: {
  children: ReactNode; onSubmit: () => void; cancel?: string; action: string; disabled?: boolean; warning?: string
}) {
  const { change, busy } = useBooks()
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!disabled && !warning && !busy) onSubmit()
  }
  return <form className="ac-stack" onSubmit={submit} onChange={change}>
    <fieldset className="ac-stack" disabled={busy}>{children}</fieldset>
    {warning && <p className="ac-warning" role="alert">{warning}</p>}
    <div className="ac-actions">
      <button className="ac-button primary" type="submit" disabled={busy || disabled || !!warning}>{action}</button>
      {cancel && <Link className="ac-button" to={cancel}>Cancelar</Link>}
    </div>
  </form>
}

export function AccountField({ label, value, set, prefix, required = true }: {
  label: string; value: string; set: (account: string) => void; prefix?: string; required?: boolean
}) {
  const listId = useId()
  const { data } = useBooks()
  return <label>{label}
    <input aria-label={label} required={required} value={value} inputMode="numeric" pattern={prefix ?? '[0-9]{3,12}'}
      maxLength={12} list={listId} onChange={e => set(e.target.value.trim())} />
    <datalist id={listId}>{Object.entries(data.accounts).filter(([code]) => !prefix || new RegExp('^' + prefix + '$').test(code))
      .map(([code, name]) => <option value={code} key={code}>{name}</option>)}</datalist>
  </label>
}

export function MoneyField({ label, value, set, optional = false, compact = false }: {
  label: string; value: string; set: (amount: string) => void; optional?: boolean; compact?: boolean
}) {
  return <label>{compact ? <span className="sr-only">{label}</span> : label}
    <input required={!optional} inputMode="decimal" placeholder="0,00" className="ac-num" maxLength={16}
      pattern="[0-9]+([.,][0-9]{1,2})?" title="Importe en euros con hasta dos decimales" value={value} onChange={e => set(e.target.value)} />
  </label>
}

export function Stat({ label, value, to }: { label: string; value: number | string; to?: string }) {
  const body = <><span>{label}</span><strong>{typeof value === 'string' ? value : eur(value)}</strong></>
  return to ? <Link to={to}>{body}</Link> : <div>{body}</div>
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="ac-empty">{children}</p>
}
