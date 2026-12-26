// The amount of a renewal is free text. Only a text with a clear currency and number counts;
// anything else is reported as unreadable rather than guessed.
const SYMBOLS: [RegExp, string][] = [
  [/^(rp\.?|idr)/i, 'IDR'], [/^(us\$|usd)/i, 'USD'], [/^(s\$|sgd)/i, 'SGD'], [/^\$/, 'USD'],
  [/^(€|eur)/i, 'EUR'], [/^(£|gbp)/i, 'GBP'], [/^(¥|jpy)/i, 'JPY'],
]

export function money(text: string): { currency: string; value: number } | null {
  let s = text.replace(/\s+/g, '').replace(/\/(mo|month|bln|bulan|yr|year|thn|tahun)$/i, '')
  let currency = ''
  for (const [mark, code] of SYMBOLS) {
    if (mark.test(s)) { currency = code; s = s.replace(mark, ''); break }
    // Also "20 USD" and "150.000 IDR".
    const after = new RegExp(`(${mark.source.slice(1)})$`, 'i')
    if (mark.source.startsWith('^(') && after.test(s)) { currency = code; s = s.replace(after, ''); break }
  }
  if (!currency || !/^\d[\d.,]*$/.test(s)) return null
  // Thousands come in groups of three; one other separator is the decimal one.
  const grouped = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.exec(s)
  const both = /^(\d{1,3}(?:([.,])\d{3})+)([.,])(\d{1,2})$/.exec(s)
  let value: number
  if (grouped) value = Number(s.replace(/[.,]/g, ''))
  else if (both && both[2] !== both[3]) value = Number(`${both[1].replace(/[.,]/g, '')}.${both[4]}`)
  else if (/^\d+([.,]\d{1,2})?$/.test(s)) value = Number(s.replace(',', '.'))
  else return null
  return { currency, value }
}
