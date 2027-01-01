// How much CPU, memory and traffic each VPS service used over time. systemd counts CPU time,
// bytes and restarts since a service started, so a rate is the difference of two reports.

export type Counters = {
  name: string; since: number | null; restarts: number | null; memory: number | null
  cpu_ns?: number | null; tasks?: number | null; io_read?: number | null; io_write?: number | null; net_in?: number | null; net_out?: number | null
}
/** The whole VPS: CPU time in ticks since boot, and memory in bytes. */
export type HostCounters = { cpu_busy: number | null; cpu_total: number | null; mem_used: number | null; mem_total: number | null }
export type Snapshot = { at: number; units: Counters[]; host?: HostCounters | null }

/** The key of the whole VPS in a row. No unit can be called this. */
export const HOST = '*'
/** cpu in % of one core (the VPS: of all cores), memory in bytes, tasks, then bytes per second. */
export const METRICS = ['cpu', 'mem', 'tasks', 'io', 'rx', 'tx'] as const
export type Metric = (typeof METRICS)[number]
/** One minute of one service: the metrics, then how often it restarted. */
export type Sample = (number | null)[]
/** [sum, count, highest] per metric, then restarts. Sums add up, so hours can be merged. */
export type Totals = number[]
const RESTARTS = METRICS.length * 3
export const noTotals = (): Totals => new Array(RESTARTS + 1).fill(0)

const HOUR = 3600
const KEEP_MINUTES = 48 * HOUR
const KEEP_HOURS = 90 * 86400
/** A longer pause between two reports says nothing about the time in between. */
const GAP = 600

/** Per second, or null when it is unknown or the counter started again. */
const rate = (now: number | null | undefined, before: number | null | undefined, seconds: number) =>
  now == null || before == null || now < before || seconds <= 0 || seconds > GAP ? null : (now - before) / seconds
const sum = (...v: (number | null)[]) => (v.every((n) => n === null) ? null : v.reduce<number>((a, n) => a + (n ?? 0), 0))
const round = (n: number | null, digits = 0) => (n === null ? null : Math.round(n * 10 ** digits) / 10 ** digits)

export function samples(prev: Snapshot | null, next: Snapshot): Record<string, Sample> {
  const out: Record<string, Sample> = {}
  const seconds = prev ? next.at - prev.at : 0
  const old = new Map(prev?.units.map((u) => [u.name, u]))
  for (const u of next.units) {
    const p = old.get(u.name)
    const again = !!p && u.since !== null && p.since !== null && u.since !== p.since
    // Counters of a service that started again must not be compared with its last run.
    const q = again ? undefined : p
    const cpu = rate(u.cpu_ns, q?.cpu_ns, seconds)
    const restarts = p && u.restarts !== null && p.restarts !== null && u.restarts > p.restarts ? u.restarts - p.restarts : again ? 1 : 0
    out[u.name] = [
      cpu === null ? null : round(cpu / 1e7, 2), u.memory, u.tasks ?? null,
      round(sum(rate(u.io_read, q?.io_read, seconds), rate(u.io_write, q?.io_write, seconds))),
      round(rate(u.net_in, q?.net_in, seconds)), round(rate(u.net_out, q?.net_out, seconds)), restarts,
    ]
  }
  const h = next.host, p = prev?.host
  if (h) {
    const busy = rate(h.cpu_busy, p?.cpu_busy, seconds), total = rate(h.cpu_total, p?.cpu_total, seconds)
    out[HOST] = [busy === null || !total ? null : round((100 * busy) / total, 2), h.mem_used, null, null, null, null, 0]
  }
  return out
}

export function addSample(t: Totals, s: Sample) {
  for (let i = 0; i < METRICS.length; i++) {
    const v = s[i]
    if (v === null || v === undefined) continue
    t[i * 3] += v
    t[i * 3 + 1]++
    t[i * 3 + 2] = Math.max(t[i * 3 + 2], v)
  }
  t[RESTARTS] += s[METRICS.length] ?? 0
}

export function addTotals(into: Totals, from: Totals) {
  for (let i = 0; i < METRICS.length; i++) {
    into[i * 3] += from[i * 3]
    into[i * 3 + 1] += from[i * 3 + 1]
    into[i * 3 + 2] = Math.max(into[i * 3 + 2], from[i * 3 + 2])
  }
  into[RESTARTS] += from[RESTARTS]
}

export const average = (t: Totals, m: Metric) => { const i = METRICS.indexOf(m) * 3; return t[i + 1] ? t[i] / t[i + 1] : null }
export const highest = (t: Totals, m: Metric) => { const i = METRICS.indexOf(m) * 3; return t[i + 1] ? t[i + 2] : null }
export const restartsOf = (t: Totals) => t[RESTARTS]

/**
 * Memory that only goes up is how a leak looks. It takes most of a day of hours, a clear and
 * large rise from the first quarter to the last, and few steps down.
 */
export function leaking(hourly: (number | null)[]): boolean {
  const v = hourly.filter((n): n is number => n !== null)
  if (v.length < 20) return false
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
  const quarter = Math.floor(v.length / 4)
  const first = mean(v.slice(0, quarter)), last = mean(v.slice(-quarter))
  const falls = v.filter((n, i) => i && n < v[i - 1] * 0.99).length
  return last - first >= 50 * 2 ** 20 && last >= first * 1.3 && falls <= v.length / 8
}

/** Stores one minute and folds the oldest finished hour, so it also catches up after a pause. */
export async function store(db: D1Database, now: number, prev: Snapshot | null, next: Snapshot) {
  if (prev && next.at <= prev.at) return
  const data = samples(prev, next)
  if (!Object.keys(data).length) return
  // One round trip for the minute and the question whether an hour is ready to fold.
  const [, found] = await db.batch<{ at: number | null }>([
    db.prepare('INSERT INTO unit_usage VALUES (60, ?, ?) ON CONFLICT(size, at) DO UPDATE SET data = excluded.data')
      .bind(next.at - (next.at % 60), JSON.stringify(data)),
    db.prepare('SELECT MIN(at) AS at FROM unit_usage WHERE size = 60 AND at < ? AND at >= COALESCE((SELECT MAX(at) FROM unit_usage WHERE size = 3600) + 3600, 0)')
      .bind(now - (now % HOUR)),
  ])
  const first = found.results[0]
  if (!first?.at) return
  const hour = first.at - (first.at % HOUR)
  const { results } = await db.prepare('SELECT data FROM unit_usage WHERE size = 60 AND at >= ? AND at < ?').bind(hour, hour + HOUR).all<{ data: string }>()
  const folded: Record<string, Totals> = {}
  for (const r of results) for (const [name, s] of Object.entries(JSON.parse(r.data) as Record<string, Sample>)) addSample((folded[name] ??= noTotals()), s)
  await db.batch([
    db.prepare('INSERT INTO unit_usage VALUES (3600, ?, ?) ON CONFLICT(size, at) DO UPDATE SET data = excluded.data').bind(hour, JSON.stringify(folded)),
    db.prepare('DELETE FROM unit_usage WHERE size = 60 AND at < ?').bind(now - KEEP_MINUTES),
    db.prepare('DELETE FROM unit_usage WHERE size = 3600 AND at < ?').bind(now - KEEP_HOURS),
  ])
}

export type Recent = {
  /** Last 24 hours per service. */
  day: Record<string, Totals>
  /** Average memory per hour of those 24 hours, oldest first. */
  memory: Record<string, (number | null)[]>
  /** The last 15 minutes and the restarts of the last hour. */
  now: Record<string, { cpu: number | null; mem: number | null; minutes: number; restarts: number }>
}

export async function recent(db: D1Database, now: number): Promise<Recent> {
  const hourNow = now - (now % HOUR)
  const from = hourNow - 23 * HOUR
  const [hours, minutes] = await db.batch<{ at: number; data: string }>([
    db.prepare('SELECT at, data FROM unit_usage WHERE size = 3600 AND at >= ? ORDER BY at').bind(from),
    // The last hour for alerts, and whatever is not folded yet.
    db.prepare('SELECT at, data FROM unit_usage WHERE size = 60 AND at >= ? ORDER BY at').bind(now - HOUR - 60),
  ])
  const out: Recent = { day: {}, memory: {}, now: {} }
  const slots = new Map<number, Record<string, Totals>>()
  const slot = (at: number) => { if (!slots.has(at)) slots.set(at, {}); return slots.get(at)! }
  for (const r of hours.results) slots.set(r.at, JSON.parse(r.data))
  const folded = hours.results.at(-1)?.at ?? 0
  for (const r of minutes.results) {
    for (const [name, s] of Object.entries(JSON.parse(r.data) as Record<string, Sample>)) {
      const hour = r.at - (r.at % HOUR)
      if (hour > folded) addSample((slot(hour)[name] ??= noTotals()), s)
      const n = (out.now[name] ??= { cpu: null, mem: null, minutes: 0, restarts: 0 })
      n.restarts += s[METRICS.length] ?? 0
      if (r.at < now - 900) continue
      // Averages of the minutes in the window, built up one at a time.
      const k = n.minutes++
      const mix = (old: number | null, v: number | null | undefined) => (v == null ? old : old === null ? v : (old * k + v) / (k + 1))
      n.cpu = mix(n.cpu, s[0])
      n.mem = mix(n.mem, s[1])
    }
  }
  const names = new Set([...slots.values()].flatMap((s) => Object.keys(s)))
  for (const name of names) {
    const total = (out.day[name] = noTotals())
    for (let at = from; at <= hourNow; at += HOUR) {
      const s = slots.get(at)?.[name]
      if (s) addTotals(total, s)
      ;(out.memory[name] ??= []).push(s ? average(s, 'mem') : null)
    }
  }
  return out
}

const RANGES: Record<string, { span: number; step: number; size: 60 | 3600 }> = {
  '1h': { span: HOUR, step: 60, size: 60 }, '24h': { span: 24 * HOUR, step: 600, size: 60 },
  '7d': { span: 7 * 86400, step: HOUR, size: 3600 }, '30d': { span: 30 * 86400, step: 4 * HOUR, size: 3600 },
}

/** Chart points of one service or of the VPS. Every slot is sent, so missing data stays a gap. */
export async function history(db: D1Database, now: number, name: string, range: string) {
  const r = RANGES[range]
  if (!r) return null
  const end = now - (now % r.step)
  const start = end - r.span + r.step
  // Only this service is taken out of each row, inside the database.
  const path = `$."${name}"`
  type Row = { at: number; v: string | null }
  const [folded, minutes] = await db.batch<Row>([
    db.prepare('SELECT at, json_extract(data, ?) AS v FROM unit_usage WHERE size = 3600 AND at >= ? AND ?').bind(path, start, r.size === 3600 ? 1 : 0),
    db.prepare(`SELECT at, json_extract(data, ?) AS v FROM unit_usage WHERE size = 60 AND at >= MAX(?, ${r.size === 3600 ? 'COALESCE((SELECT MAX(at) FROM unit_usage WHERE size = 3600) + 3600, 0)' : '0'})`).bind(path, start),
  ])
  const slots = new Map<number, Totals>()
  const at = (t: number) => { const k = t - (t % r.step); if (!slots.has(k)) slots.set(k, noTotals()); return slots.get(k)! }
  for (const row of folded.results) if (row.v !== null) addTotals(at(row.at), JSON.parse(row.v))
  for (const row of minutes.results) if (row.v !== null) addSample(at(row.at), JSON.parse(row.v))
  const points: [number, ...(number | null)[]][] = []
  for (let t = start; t <= end; t += r.step) {
    const s = slots.get(t)
    points.push([t, ...METRICS.map((m) => (s ? round(average(s, m), m === 'cpu' ? 2 : 0) : null)), s ? restartsOf(s) : 0])
  }
  return points
}
