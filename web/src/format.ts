import { locale, t, tx } from './i18n'

export type SourceState = { source: string; state: 'live' | 'stale' | 'never'; ok_at: number; tried_at: number; error?: string }
export type Node = { name: string; host?: string; os: string; online: boolean | null; load_avg: string | null; mem_pct: number | null; disk_pct: number | null; lat: number | null; lon: number | null; self: boolean
  spec?: { cpu?: string; cores?: number; mem_total?: number; disk_total?: number; os?: string; gpu?: string }
  relay?: string
  exit?: boolean
  cpu_pct?: number
  uptime?: number
  gpu?: { util_pct: number; temp_c: number; mem_used: number; mem_total: number }
  battery?: { pct: number; charging: boolean }
  measured_at?: number; last_seen?: string; key_expiry?: string }
export type Params = Record<string, string | number>
export type Item = { key: string; module: string; severity: 'danger' | 'warn'; code: string; params: Params; detail: string }

/** Age of data in words. `0` means the source never answered. */
export function age(at: number, now: number): string {
  if (!at) return t('time.never')
  const s = Math.max(0, Math.floor(now / 1000 - at))
  if (s < 5) return t('time.now')
  const [value, unit] = s < 60 ? [s, 'second'] : s < 3600 ? [s / 60, 'minute'] : s < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day']
  return new Intl.RelativeTimeFormat(locale(), { numeric: 'always', style: 'short' }).format(-Math.floor(value as number), unit as Intl.RelativeTimeFormatUnit)
}

/** Unknown is "—", never 0. */
export const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`)
export const number = (v: number) => new Intl.NumberFormat(locale()).format(v)

export function status(n: Node, limit = 90): 'danger' | 'ok' | 'off' | 'unknown' {
  if (n.online === null) return 'unknown'
  if (!n.online) return 'off'
  return (n.disk_pct ?? 0) >= limit ? 'danger' : 'ok'
}

export const dateTime = (v: string | number) => new Date(typeof v === 'number' ? v * 1000 : v).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
export const date = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * Attention items and events carry a code and its values. A code this build does not know
 * (rows written before codes existed hold a sentence) is shown as it is.
 */
export function attentionTitle(code: string, p: Params = {}): string {
  const values = { ...p, date: p.at ? dateTime(p.at) : '' }
  if (code === 'cert_expiry' && Number(p.count) < 0) return t('attention.cert_expired', values)
  if (code === 'host_down' && p.status) return t('attention.host_error', values)
  return tx(`attention.${code}`, code, values)
}

export function attentionDetail(i: { code: string; params: Params; detail: string }): string {
  if (i.code === 'mcp_failed' || i.code === 'mcp_view') return tx(`tools.error.${i.detail}`, i.detail)
  if (i.code === 'node_down' && i.params.seen && !String(i.params.seen).startsWith('0001')) return t('attention.lastSeen', { date: dateTime(i.params.seen) })
  if (i.params.due) return t('attention.due', { date: date(String(i.params.due)) })
  return i.detail
}

/** Shows characters that are invisible or turn the text around, which could hide what is being approved. */
export const visible = (v: string) => v.replace(/[\p{Cf}\p{Cc}\p{Zl}\p{Zp}\p{Co}\p{Cs}]/gu, (c) => (c === '\n' ? c : `\\u{${c.codePointAt(0)!.toString(16)}}`))

export const actionName = (action: string) => tx(`actions.${action.replaceAll('.', '_')}`, action)

/** Today as YYYY-MM-DD, where the browser is. */
export const today = () => new Date().toLocaleDateString('sv')

export const certDays = (expires: number, now: number) => (expires ? Math.floor((expires - now / 1000) / 86400) : null)

export type Mark = 'ok' | 'warn' | 'danger' | 'off' | 'unknown'
export const rank: Record<Mark, number> = { danger: 0, warn: 1, unknown: 2, off: 3, ok: 4 }

export const moduleName = (id: string) => tx(`nav.${id}`, id)
export { itemPath } from './paths'

export const appMark: Record<'up' | 'degraded' | 'down' | 'unknown' | 'paused', Mark> = { up: 'ok', degraded: 'warn', down: 'danger', unknown: 'unknown', paused: 'off' }

export const ms = (v: number | null) => (v === null ? '—' : `${number(Math.round(v))} ms`)
/** Rounds down, so 99.99% with one failure never reads as 100%. */
export const percent = (v: number | null) => (v === null ? '—' : `${number(Math.floor(v * 100) / 100)}%`)
export const fileSize = (v: number) => (v < 1000 ? `${number(v)} B` : v < 1e6 ? `${number(Math.round(v / 1000))} KB` : `${number(Math.round(v / 1e5) / 10)} MB`)
export const gigabytes = (v: number) => `${number(Math.round(v / 1024 ** 3))} GB`
export const bytes = (v: number | null) => (v === null ? '—' : `${number(Math.round(v / 1024 / 1024))} MB`)

/** A length of time in its two largest units. */
/** A share out of 100, rounded down. Something above zero never reads as 0%. */
export const share = (pct: number) => (pct <= 0 ? '0%' : pct < 1 ? '<1%' : `${number(Math.floor(pct))}%`)

/** What a source said when it failed, as a sentence. The raw text stays in the Log. */
export function sourceError(error: string): string {
  const status = /^status (\d{3})$/.exec(error)?.[1]
  if (status) return status === '401' || status === '403' ? t('source.refused') : t('source.status', { status })
  if (error === 'unreachable') return t('source.unreachable')
  if (error.startsWith('cut_off')) return t('source.cutOff')
  return tx(`errors.${error}`, tx(`tools.error.${error}`, t('source.unknown')))
}

/** Items whose `count` is a number of things to act on. In others it is days, or there is none. */
const COUNTED = new Set(['alerts', 'mail_urgent', 'mail_urgent_work', 'mcp_approval', 'mcp_review'])

/** The one badge rule: how many open things wait for the owner. The menu and the bell both use it. */
export const openCount = (items: { code: string; params: Params }[]) => items.reduce((n, i) => n + (COUNTED.has(i.code) ? Number(i.params.count) || 1 : 1), 0)

export function duration(seconds: number): string {
  const m = Math.max(0, Math.floor(seconds / 60))
  const parts: [number, string][] = [[Math.floor(m / 1440), 'day'], [Math.floor((m % 1440) / 60), 'hour'], [m % 60, 'minute']]
  const first = parts.findIndex(([n]) => n > 0)
  return (first < 0 ? parts.slice(2) : parts.slice(first, first + 2).filter(([n]) => n > 0))
    .map(([n, unit]) => new Intl.NumberFormat(locale(), { style: 'unit', unit, unitDisplay: 'short' }).format(n)).join(' ')
}

/** Why an app is in its state, plus the technical detail when there is one. */
export const causeText = (cause: string, detail = '') => `${tx(`apps.cause.${cause}`, cause)}${detail ? ` (${detail})` : ''}`

/** Whether link.json or a target means this device, by its tailnet name or its own. */
export const called = (node: { name: string; host?: string }, device: string) => [node.name, node.host].some((n) => n?.toLowerCase() === device.toLowerCase())
