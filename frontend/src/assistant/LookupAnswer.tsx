import { Link } from 'react-router-dom'

export type Lookup = { customerTaxId?: string; title: string; detail: string; rows: { label: string; value: string; to?: string }[] }

export default function LookupAnswer({ question, result }: { question: string; result: Lookup }) {
  return <section className="ai-answer">
    <h2>{question}</h2>
    <span className="ai-metric">{result.title}</span>
    <p role="status">{result.detail}</p>
    {result.rows.map(({ label, value, to }, index) => {
      const row = <><span>{label}</span><b>{value}</b></>
      return to ? <Link key={index} to={to}>{row}</Link> : <div key={index} className="ai-row">{row}</div>
    })}
  </section>
}
