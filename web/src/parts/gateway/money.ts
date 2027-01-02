import { locale } from '../../i18n'

const usd = (v: number) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(v)
/** A cost above zero and below one cent is never shown as nothing. */
export const money = (v: number) => (v > 0 && v < 0.01 ? `<${usd(0.01)}` : usd(v))
/** A length in tokens, as providers write it: 128K, 1M. */
export const tokens = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: n < 1e6 ? 0 : 1 }).format(n)
