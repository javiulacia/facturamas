import { cents, type Special, type Tax } from './model'

export type SpecialInput = {
  mode: Special['mode']
  reference: string
  base: string
  rate: string
  deductible: string
  surchargeRate: string
  percent: string
  currency: string
  exchange: string
  foreign: string
}

export const initialSpecial: SpecialInput = {
  mode: 'reverseCharge', reference: '', base: '', rate: '', deductible: '', surchargeRate: '',
  percent: '', currency: '', exchange: '', foreign: '',
}

const limit = 9_000_000_000_000
const percentOK = (value: number) => value > 0 && value <= 10000
const amountOK = (value: number) => value > 0 && value <= limit
const rounded = (product: bigint, divisor: bigint) => Number((product + divisor / 2n) / divisor)
const percentage = (amount: number, rate: number) => rounded(BigInt(amount) * BigInt(rate), 10000n)

type Summary = { tax: Tax; total: number; special: Special }
type Result = { warning: string; summary?: Summary }

export function specialAmounts(input: SpecialInput): Result {
  const { mode } = input
  const special: Special = { mode, reference: input.reference.trim() }
  if (mode === 'currency') {
    const currency = input.currency.trim().toUpperCase()
    const exchange = input.exchange.trim().replace(',', '.')
    const foreignCents = cents(input.foreign)
    if (currency && (!/^[A-Z]{3}$/.test(currency) || currency === 'EUR')) return { warning: 'Indica una moneda de tres letras distinta de EUR.' }
    if (exchange && !/^\d{1,12}(?:\.\d{1,8})?$/.test(exchange)) return { warning: 'Introduce el cambio con un máximo de ocho decimales.' }
    if (!currency || !exchange || !input.foreign) return { warning: '' }
    if (!amountOK(foreignCents)) return { warning: 'Revisa el importe en la moneda de origen.' }
    const [units, fraction = ''] = exchange.split('.')
    const base = rounded(BigInt(foreignCents) * BigInt(units + fraction), 10n ** BigInt(fraction.length))
    if (!amountOK(base)) return { warning: 'El cambio debe dar un importe en euros positivo dentro del límite admitido.' }
    return { warning: '', summary: {
      special: { ...special, currency, exchange, foreignCents },
      tax: { base, vat: 0, rate: 0, deductible: 0, withholding: 0 }, total: base,
    } }
  }
  const base = cents(input.base)
  const rate = cents(input.rate)
  if (input.base && !amountOK(base)) return { warning: 'Introduce una base positiva con hasta dos decimales.' }
  if (input.rate && !percentOK(rate)) return { warning: 'El tipo de IVA debe ser mayor que cero y como máximo del 100 %, con hasta dos decimales.' }
  if (!input.base || !input.rate) return { warning: '' }
  const vat = percentage(base, rate)
  const tax: Tax = { base, vat, rate: rate / 100, deductible: 0, withholding: 0 }
  let total = base + vat
  if (!amountOK(total)) return { warning: 'La suma de la base y la cuota supera el límite admitido.' }
  if (mode === 'surcharge') {
    if (!input.surchargeRate) return { warning: '' }
    const extra = cents(input.surchargeRate)
    if (!percentOK(extra)) return { warning: 'El tipo de recargo debe ser mayor que cero y como máximo del 100 %, con hasta dos decimales.' }
    special.surchargeRate = extra / 100
    special.surcharge = percentage(base, extra)
    total += special.surcharge
  } else if (mode === 'prorata') {
    if (!input.percent) return { warning: '' }
    if (!/^\d{1,3}$/.test(input.percent) || Number(input.percent) > 100) return { warning: 'Indica un porcentaje entero del 0 al 100.' }
    special.percent = Number(input.percent)
    tax.deductible = percentage(vat, special.percent * 100)
  } else {
    total = mode === 'import' ? vat : base
    tax.deductible = cents(input.deductible)
    if (input.deductible && !(tax.deductible >= 0 && tax.deductible <= vat)) {
      return { warning: 'La cuota deducible debe estar entre cero y la cuota de IVA.', summary: { tax, total, special } }
    }
  }
  if (!amountOK(total)) return { warning: 'Revisa el total a pagar. Debe ser positivo y estar dentro del límite admitido.' }
  return { warning: '', summary: { tax, total, special } }
}
