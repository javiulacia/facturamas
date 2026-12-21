import { Link } from 'react-router-dom'

export type Lookup = { customerTaxId?: string; title: string; detail: string; rows: { customerTaxId?: string; label: string; value: string; to?: string }[] }

export default function LookupAnswer({ result, selection }: {
  result: Lookup
  selection?: { taxId?: string; choose: (taxId: string) => void }
}) {
  return <section className="ai-answer">
    <span className="ai-metric">{result.title}</span>
    <p role="status">{result.detail}</p>
    {result.rows.map(({ label, value, to, customerTaxId }, index) => {
      const row = <><span>{label}</span><b>{value}</b></>
      if (customerTaxId && selection) return <div key={index} className="ai-customer">
        {to ? <Link to={to}>{row}</Link> : <div className="ai-row">{row}</div>}
        <button className="prefs-btn" aria-pressed={customerTaxId === selection.taxId}
          onClick={() => selection.choose(customerTaxId)}>
          {customerTaxId === selection.taxId ? 'Seleccionado' : 'Elegir cliente'}
        </button>
      </div>
      return to ? <Link key={index} to={to}>{row}</Link> : <div key={index} className="ai-row">{row}</div>
    })}
  </section>
}
