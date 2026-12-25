// The Log page keeps its filters in the address, so a view can be shared or bookmarked.
export const FILTERS = ['q', 'from', 'to', 'log', 'module', 'source', 'level', 'actor', 'action', 'status', 'order'] as const
export type Filter = (typeof FILTERS)[number]
export type LogFilters = Partial<Record<Filter, string>> & { page: number }

export function parseFilters(url: string): LogFilters {
  const p = new URLSearchParams(url.split('?')[1])
  const out: LogFilters = { page: Math.max(1, Math.trunc(Number(p.get('page'))) || 1) }
  for (const k of FILTERS) {
    const v = p.get(k)
    if (v) out[k] = v
  }
  return out
}

/** Two queries of the same log. Rows of another one must not stand under this one's name while it loads. */
export const sameLog = (a: string, b: string) => new URLSearchParams(a).get('log') === new URLSearchParams(b).get('log')

/** Changing any filter goes back to the first page. */
export function withFilter(f: LogFilters, key: Filter | 'page', value: string): LogFilters {
  if (key === 'page') return { ...f, page: Number(value) }
  const next: LogFilters = { ...f, page: 1 }
  if (value) next[key] = value
  else delete next[key]
  return next
}

export function pageUrl(f: LogFilters) {
  const p = new URLSearchParams()
  for (const k of FILTERS) if (f[k]) p.set(k, f[k]!)
  if (f.page > 1) p.set('page', String(f.page))
  const q = p.toString()
  return q ? `/logs?${q}` : '/logs'
}

/** The server takes seconds; a day chosen here means that whole day in the browser's time zone. */
export function apiQuery(f: LogFilters) {
  const p = new URLSearchParams()
  for (const k of FILTERS) if (f[k] && k !== 'from' && k !== 'to') p.set(k, f[k]!)
  for (const [key, time] of [['from', '00:00:00'], ['to', '23:59:59']] as const) {
    const day = f[key]
    const at = day ? new Date(`${day}T${time}`).getTime() : NaN
    if (!Number.isNaN(at)) p.set(key, String(Math.floor(at / 1000)))
  }
  if (f.page > 1) p.set('page', String(f.page))
  return p
}

/**
 * Fetches an export chunk by chunk and joins it. The end time is pinned first, so rows logged
 * while this runs cannot shift the chunks.
 */
export async function exportFile(f: LogFilters, format: 'json' | 'csv', get: (path: string) => Promise<Response>, now = Date.now()) {
  const query = apiQuery({ ...f, page: 1 })
  if (!query.has('to')) query.set('to', String(Math.floor(now / 1000)))
  query.set('format', format)
  const parts: string[] = []
  for (let chunk: string | null = '1'; chunk;) {
    query.set('chunk', chunk)
    const res = await get(`/api/log/export?${query}`)
    parts.push(await res.text())
    chunk = res.headers.get('X-Next-Chunk')
  }
  return format === 'csv' ? parts.join('') : JSON.stringify(parts.flatMap((p) => JSON.parse(p)), null, 2)
}
