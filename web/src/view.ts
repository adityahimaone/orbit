// Turns the text a tool returned into something to look at. It is data from a server: shown, never followed.
type Shown = { rows: Record<string, unknown>[]; columns: string[]; total: number } | { text: string }

const MAX_ROWS = 100
const MAX_COLUMNS = 6
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isRows = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.length > 0 && v.every(isRecord)

/** A list of records becomes a table, also when it is the one list inside an object. Anything else stays text. */
export function shape(text: string): Shown {
  let v: unknown
  try { v = JSON.parse(text) } catch { return { text } }
  const lists = isRecord(v) ? Object.values(v).filter(isRows) : []
  const all = isRows(v) ? v : lists.length === 1 ? lists[0] : isRecord(v) && Object.keys(v).length && Object.values(v).every((x) => typeof x !== 'object' || x === null) ? [v] : null
  if (!all) return { text: JSON.stringify(v, null, 2) }
  const rows = all.slice(0, MAX_ROWS)
  // Columns with short values say more than nested ones, so those come first.
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const flat = names.filter((n) => rows.every((r) => typeof r[n] !== 'object' || r[n] === null))
  return { rows, columns: [...flat, ...names.filter((n) => !flat.includes(n))].slice(0, MAX_COLUMNS), total: all.length }
}

export const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 160 ? `${s.slice(0, 160)}…` : s
}

/** The required input of a tool with empty values, to fill in. */
export function example(schema: unknown): string {
  const s = isRecord(schema) ? schema : {}
  const props = isRecord(s.properties) ? s.properties : {}
  const empty: Record<string, unknown> = { string: '', number: 0, integer: 0, boolean: false, array: [], object: {} }
  const required = Array.isArray(s.required) ? s.required.filter((k): k is string => typeof k === 'string') : []
  return JSON.stringify(Object.fromEntries(required.map((k) => { const p = props[k]; return [k, isRecord(p) ? p.default ?? empty[String(p.type)] ?? '' : ''] })), null, 2)
}
