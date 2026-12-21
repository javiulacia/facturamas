export type LookupRow = { customerTaxId?: string; label: string; value: string; to?: string }
export type Lookup = { customerTaxId?: string; title: string; detail: string; rows: LookupRow[] }
export type QuarterContext = { metric: 'overview' | 'vat' | 'result' | 'balance'; period: string; currency: string }
