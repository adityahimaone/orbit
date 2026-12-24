// Pure rules for app monitoring: what one check means, and when a state changes.
// The registry and the database stay out of this file so every rule is easy to test.

/** 0 good, 1 answered but not right, 2 failed, 3 maintenance (never counted). */
export type Result = 0 | 1 | 2 | 3
export type AppState = 'up' | 'degraded' | 'down' | 'unknown' | 'paused'
export type Cause = '' | 'route' | 'app' | 'no_answer' | 'vps' | 'http' | 'slow' | 'stale' | 'content' | 'unit' | 'maintenance'
/** `field` must equal `equals`; `word` must appear; `date` may be at most `days` weekdays old. */
export type Expect = { field?: string; equals?: string; word?: string; date?: string; days?: number }
/** `net`: nothing proves the app itself answered. */
export type Check = { r: Result; ms: number | null; cause: Cause; detail: string; net?: boolean }
export type Inside = 'ok' | 'bad' | 'unknown'
export type Live = {
  state: AppState; cause: Cause; detail: string; since: number; at: number; ms: number | null
  /** Consecutive failed, not-good, good and answered checks. */
  fails: number; bad: number; good: number; reach: number
  /** Time of the first check in the current run of bad ones. */
  bad_at: number
}

export const RECOVER = 2
const WIB = 7 * 3600
export const wibDay = (at: number) => at - ((at + WIB) % 86400)

/** Weekdays after `date` up to today in WIB. Null when the date is not a date. */
export function weekdaysSince(date: string, now: number): number | null {
  const from = /^\d{4}-\d{2}-\d{2}/.test(date) ? Date.parse(`${date.slice(0, 10)}T00:00:00Z`) : NaN
  if (Number.isNaN(from)) return null
  const today = Math.floor((now + WIB) / 86400) * 86_400_000
  let n = 0
  // A year is far past every limit, so the loop stays short even for a wrong date.
  for (let d = from + 86_400_000; d <= today && n < 260; d += 86_400_000) if (new Date(d).getUTCDay() % 6) n++
  return n
}

const at = (v: unknown, path: string): unknown => path.split('.').reduce<any>((o, k) => (o && typeof o === 'object' ? o[k] : undefined), v)

export function judge(status: number, location: string, text: string, ms: number, expect: Expect, slowMs: number, now: number): Check {
  // Caddy sends unknown hostnames to the main site with a 302, so a redirect means the route is gone.
  if (status >= 300 && status < 400) return { r: 2, ms: null, cause: 'no_answer', detail: `HTTP ${status} ${location}`.trim().slice(0, 200), net: true }
  // These come from a proxy in front of the app: Caddy (502 to 504) or Cloudflare (520 to 530).
  if ([502, 503, 504].includes(status) || (status >= 520 && status <= 530)) return { r: 2, ms: null, cause: 'no_answer', detail: `HTTP ${status}`, net: true }
  if (status !== 200) return { r: 2, ms: null, cause: 'http', detail: `HTTP ${status}` }
  const bad = (cause: Cause, detail: string): Check => ({ r: 1, ms, cause, detail: detail.slice(0, 200) })
  if (expect.word && !text.includes(expect.word)) return bad('content', `"${expect.word}"`)
  if (expect.field || expect.date) {
    let v: unknown
    try { v = JSON.parse(text) } catch { return bad('content', 'JSON') }
    if (expect.field) {
      const got = at(v, expect.field)
      if (got === undefined || String(got) !== expect.equals) return bad('content', `${expect.field} = ${got === undefined ? '?' : String(got)}`)
    }
    if (expect.date) {
      const got = String(at(v, expect.date) ?? '')
      const age = weekdaysSince(got, now)
      if (age === null) return bad('content', `${expect.date} = ${got || '?'}`)
      if (age > (expect.days ?? 1)) return bad('stale', got.slice(0, 10))
    }
  }
  return ms > slowMs ? bad('slow', `${ms} ms`) : { r: 0, ms, cause: '', detail: '' }
}

/** Joins the public check with what systemd says on the VPS, to tell where a problem is. */
export function locate(c: Check, inside: Inside): Check {
  if (c.r === 2) {
    if (inside === 'bad') return { ...c, cause: 'app' }
    return c.net && inside === 'ok' ? { ...c, cause: 'route' } : c
  }
  return inside === 'bad' ? { ...c, r: 1, cause: 'unit', detail: '' } : c
}

export const fresh = (at: number): Live => ({ state: 'unknown', cause: '', detail: '', since: at, at, ms: null, fails: 0, bad: 0, good: 0, reach: 0, bad_at: 0 })

export function step(p: Live, c: Check, failAfter: number, now: number): Live {
  const n: Live = {
    ...p, at: now, ms: c.ms,
    fails: c.r === 2 ? p.fails + 1 : 0,
    bad: c.r ? p.bad + 1 : 0,
    good: c.r ? 0 : p.good + 1,
    reach: c.r === 2 ? 0 : p.reach + 1,
    bad_at: c.r ? p.bad_at || now : 0,
  }
  const unsure = p.state === 'unknown' || p.state === 'paused'
  if (n.fails >= failAfter) n.state = 'down'
  else if (n.good >= RECOVER || (unsure && c.r === 0)) n.state = 'up'
  else if (p.state === 'down') n.state = n.reach >= RECOVER ? 'degraded' : 'down'
  else if (n.bad >= failAfter) n.state = 'degraded'
  else if (p.state === 'paused') n.state = 'unknown'
  if (n.state !== p.state) n.since = (n.state === 'down' || n.state === 'degraded') && (p.state === 'up' || unsure) ? n.bad_at : now
  if (n.state === 'up') Object.assign(n, { cause: '', detail: '' })
  // While down, a half-good answer must not replace the reason it went down.
  else if (c.r === 2 || (c.r && n.state !== 'down')) Object.assign(n, { cause: c.cause, detail: c.detail })
  return n
}

// Percentiles cannot be averaged, so each period keeps a latency histogram.
const EDGES = [50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10_000]
/** [good, degraded, down, maintenance, sum of ms, histogram...] */
export type Stats = number[]
export const noStats = (): Stats => new Array(5 + EDGES.length + 1).fill(0)

export function count(s: Stats, r: Result, ms: number | null) {
  s[r]++
  if (ms === null || r > 1) return
  s[4] += ms
  const i = EDGES.findIndex((e) => ms <= e)
  s[5 + (i < 0 ? EDGES.length : i)]++
}

export const merge = (into: Stats, from: Stats) => { for (let i = 0; i < into.length; i++) into[i] += from[i] ?? 0 }

export function p95(s: Stats): number | null {
  const hist = s.slice(5)
  const total = hist.reduce((a, b) => a + b, 0)
  if (!total) return null
  let seen = 0
  for (const [i, n] of hist.entries()) {
    if (n && seen + n >= total * 0.95) {
      const lo = i ? EDGES[i - 1] : 0
      return Math.round(lo + ((EDGES[i] ?? lo) - lo) * ((total * 0.95 - seen) / n))
    }
    seen += n
  }
  return null
}

/** Uptime over measured minutes, and how much of the period was measured at all. */
export function uptime(s: Stats, minutes: number) {
  const measured = s[0] + s[1] + s[2]
  return {
    pct: measured ? (100 * (s[0] + s[1])) / measured : null,
    coverage: Math.min(100, (100 * (measured + s[3])) / Math.max(1, minutes)),
  }
}
