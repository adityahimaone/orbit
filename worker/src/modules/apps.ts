// Own apps, seen from two sides: this Worker checks the public address every minute, and the
// VPS agent reports systemd units and timers. Read only: Orbit never starts or stops anything.
import { analyticsReady, deploys, type WorkerNow, workerSeries, workersNow, zoneSeries } from '../app-cloudflare.ts'
import { demoMode, type Env } from '../env.ts'
import { type AppState, type Cause, type Check, count, type Expect, fresh, type Inside, judge, type Live, locate, merge, noStats, p95, type Stats, step, uptime, wibDay } from '../probe.ts'
import type { Item, Module, Read, Registry, Source, State, Write } from '../registry.ts'
import { choice } from '../settings.ts'
import { CLOUDFLARE, type Piece, SELF_DEVICE } from '../topology.ts'
import { average, highest, history, HOST, type HostCounters, leaking, recent, restartsOf } from '../unit-usage.ts'
import { body, HttpError, json } from '../util.ts'

export type Unit = { name: string; active: string; sub: string; since: number | null; restarts: number | null; memory: number | null; cpu_ns?: number | null; tasks?: number | null; io_read?: number | null; io_write?: number | null; net_in?: number | null; net_out?: number | null }
export type Timer = { name: string; active: string; result: string; last: number | null; next: number | null }
export type Services = { units: Unit[]; timers: Timer[]; host?: HostCounters | null }
export type Monitor = { id: string; name: string; grp: string; url: string; unit: string | null; script: string | null; expect: Expect; slow_ms: number; fail_after: number; enabled: boolean; position: number; created_at: number }
type Window = { id: number; monitor: string; starts_at: number; ends_at: number; note: string }
type Minute = Record<string, [r: 0 | 1 | 2 | 3, ms: number | null]>

/** What the form for a new app starts with. Every app keeps its own limit. */
const slow = choice('modules.apps.slow', { options: [1000, 2000, 3000, 5000], default: 2000, unit: 'ms' })
/** Alerts, each over the last quarter hour. */
const memLimit = choice('modules.apps.memory', { options: ['off', 256, 512, 1024, 2048], default: 1024, unit: 'mb' })
const cpuLimit = choice('modules.apps.cpu', { options: ['off', 50, 80, 150], default: 80, unit: 'percent' })
const errorLimit = choice('modules.apps.errors', { options: ['off', 1, 5, 10], default: 5, unit: 'percent' })
const target = choice('modules.apps.slo', { options: [99, 99.5, 99.9], default: 99.5, unit: 'percent' })
/** Monday's message, at this hour in WIB. */
const weekly = choice('modules.apps.weekly', { options: ['off', 8, 9, 18], default: 'off', unit: 'hour' })
/** Restarts within an hour that count as a loop, and failed requests before a rate means something. */
const LOOP = 3
const MIN_ERRORS = 5

// Free plan: 50 outgoing requests per run, shared with whichever other source runs that minute.
export const MAX_MONITORS = 12
// More than six at once would queue, and the queue would count as response time.
const AT_ONCE = 6
const TIMEOUT = 10_000
const MAX_TEXT = 64 * 1024
const HOUR = 3600
const DAY = 86400
const KEEP_MINUTES = 48 * HOUR
const KEEP_HOURS = 400 * DAY
/** First minute that no hour row covers yet. */
const UNFOLDED = 'COALESCE((SELECT MAX(at) FROM uptime WHERE size = 3600) + 3600, 0)'

const probes: Source = { name: 'probes', interval: 60, staleAfter: 180, always: true, fetch: async (reg) => ({ payload: await run(reg), at: reg.now() }) }
// Attention reads the state of each unit and timer, and a restart can make a loop. The other
// counters change with every report; what they add up to (memory, CPU) is judged by the cron
// tick, which looks every minute.
const services: Source = { name: 'services', interval: 60, staleAfter: 180, optional: true,
  signature: (p) => { const s = p as Services; return JSON.stringify([s.units.map((u) => [u.name, u.active, u.sub, u.restarts]), s.timers.map((t) => [t.name, t.active, t.result])]) } }
/** The Workers behind apps. It asks nothing while no app names one. */
const workerStats: Source = { name: 'workers', interval: 300, staleAfter: 900, optional: true, cost: 1,
  due: async (reg) => !!(await reg.db.prepare('SELECT 1 FROM monitors WHERE enabled = 1 AND script IS NOT NULL').first()),
  fetch: async (reg) => {
    const { results } = await reg.db.prepare('SELECT DISTINCT script FROM monitors WHERE enabled = 1 AND script IS NOT NULL').all<{ script: string }>()
    return { payload: await workersNow(reg, results.map((r) => r.script)), at: reg.now() }
  } }
const sources = (env: Env) => (env.ORBIT_CF_ANALYTICS_TOKEN ? [probes, services, workerStats] : [probes, services])

const parse = (r: Record<string, unknown>) => ({ ...r, expect: JSON.parse(r.expect as string), enabled: !!r.enabled }) as unknown as Monitor
const monitorsSQL = 'SELECT * FROM monitors ORDER BY position, name'
const monitorRows = (reg: Registry) => reg.memo('monitors', async () => (await reg.db.prepare(monitorsSQL).all<Record<string, unknown>>()).results)
/** Read by the alerts, the page and the desktop app; the same rows within one request. */
const usedNow = (reg: Registry) => reg.memo('usage-recent', () => recent(reg.db, reg.now()))
const covers = (w: Window, id: string) => w.monitor === '*' || w.monitor === id

const unitOk = (u: Unit) => u.active === 'active' || u.active === 'reloading'

async function readText(res: Response) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const c of res.body ?? []) {
    chunks.push(c as Uint8Array)
    size += (c as Uint8Array).byteLength
    if (size >= MAX_TEXT) break
  }
  return Buffer.concat(chunks).toString('utf8', 0, MAX_TEXT)
}

async function probe(reg: Registry, m: Monitor): Promise<Check> {
  if (demoMode(reg.env)) return demoCheck(m, reg.now())
  const start = reg.deps.now()
  try {
    const res = await reg.deps.fetch(m.url, { redirect: 'manual', headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(TIMEOUT) })
    const ms = reg.deps.now() - start
    const needsText = res.status === 200 && (m.expect.field || m.expect.word || m.expect.date)
    const text = needsText ? await readText(res) : ''
    if (!needsText) await res.body?.cancel()
    return judge(res.status, res.headers.get('Location') ?? '', text, ms, m.expect, m.slow_ms, reg.now())
  } catch (e) {
    const timeout = e instanceof Error && e.name === 'TimeoutError'
    return { r: 2, ms: null, cause: 'no_answer', detail: timeout ? `timeout ${TIMEOUT / 1000} s` : '', net: true }
  }
}

/** Checks every monitor once, moves states, keeps incidents, and stores the minute. */
async function run(reg: Registry): Promise<Record<string, Live>> {
  const now = reg.now()
  const [rows, windows] = await reg.db.batch<Record<string, unknown>>([
    reg.db.prepare(monitorsSQL),
    reg.db.prepare('SELECT * FROM maintenance WHERE starts_at <= ?1 AND ends_at > ?1').bind(now),
  ])
  const monitors = rows.results.map(parse)
  const busy = windows.results as unknown as Window[]
  const before = ((await reg.state(probes)).payload ?? {}) as Record<string, Live>
  const report = await reg.state(services)
  const units = new Map((report.state === 'live' ? (report.payload as Services).units : []).map((u) => [u.name, u]))

  const checked = monitors.filter((m) => m.enabled && !busy.some((w) => covers(w, m.id)))
  const results = new Map<string, Check>()
  for (let i = 0; i < checked.length; i += AT_ONCE) {
    await Promise.all(checked.slice(i, i + AT_ONCE).map(async (m) => { results.set(m.id, await probe(reg, m)) }))
  }

  const inside = (m: Monitor): Inside => {
    const u = m.unit ? units.get(m.unit) : undefined
    if (!u) return 'unknown'
    if (!unitOk(u)) return 'bad'
    // "Fine on the VPS" only counts when the agent said so after the trouble began.
    const began = before[m.id]?.bad_at || (results.get(m.id)!.r ? now : 0)
    return report.ok_at >= began ? 'ok' : 'unknown'
  }
  const onVps = checked.filter((m) => m.unit)
  const lost = onVps.filter((m) => { const c = results.get(m.id)!; return c.r === 2 && c.net && inside(m) === 'unknown' })
  const vpsGone = lost.length >= 2 && lost.length > onVps.length / 2

  const out: Record<string, Live> = {}
  const minute: Minute = {}
  const stmts: D1PreparedStatement[] = []
  const close = (id: string) => stmts.push(reg.db.prepare('UPDATE incidents SET closed_at = ? WHERE monitor = ? AND closed_at IS NULL').bind(now, id))
  const isBad = (s?: AppState) => s === 'down' || s === 'degraded'
  for (const m of monitors) {
    const old = before[m.id] ?? fresh(now)
    const raw = results.get(m.id)
    if (!raw) {
      const cause: Cause = m.enabled ? 'maintenance' : ''
      if (m.enabled) minute[m.id] = [3, null]
      if (isBad(old.state)) close(m.id)
      out[m.id] = { ...fresh(now), state: 'paused', cause, since: old.state === 'paused' ? old.since : now }
      continue
    }
    const c = vpsGone && lost.includes(m) ? { ...raw, cause: 'vps' as const } : locate(raw, inside(m))
    minute[m.id] = [c.r, c.ms]
    const live = step(old, c, m.fail_after, now)
    out[m.id] = live
    if (live.state !== old.state) {
      if (isBad(old.state)) close(m.id)
      if (isBad(live.state)) stmts.push(reg.db.prepare('INSERT INTO incidents (monitor, state, cause, detail, opened_at) VALUES (?,?,?,?,?)').bind(m.id, live.state, live.cause, live.detail, live.since))
    } else if (isBad(live.state) && live.cause !== old.cause) {
      stmts.push(reg.db.prepare('UPDATE incidents SET cause = ?, detail = ? WHERE monitor = ? AND closed_at IS NULL').bind(live.cause, live.detail, m.id))
    }
  }
  stmts.push(reg.db.prepare('INSERT INTO probe_minutes VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = excluded.data').bind(now - (now % 60), JSON.stringify(minute)))
  await reg.db.batch(stmts)
  await roll(reg)
  return out
}

const add = (into: Record<string, Stats>, data: string) => {
  for (const [id, s] of Object.entries(JSON.parse(data) as Record<string, Stats>)) merge((into[id] ??= noStats()), s)
}
const addMinute = (into: Record<string, Stats>, data: string) => {
  for (const [id, [r, ms]] of Object.entries(JSON.parse(data) as Minute)) count((into[id] ??= noStats()), r, ms)
}

/** Folds the oldest finished hour into its hour and day rows. One hour a run, so it also catches up. */
async function roll(reg: Registry) {
  const now = reg.now()
  const first = await reg.db.prepare(`SELECT MIN(at) AS at FROM probe_minutes WHERE at < ? AND at >= ${UNFOLDED}`).bind(now - (now % HOUR)).first<{ at: number | null }>()
  if (!first?.at) return
  const hour = first.at - (first.at % HOUR)
  const day = wibDay(hour)
  const [minutes, hours] = await reg.db.batch<{ data: string }>([
    reg.db.prepare('SELECT data FROM probe_minutes WHERE at >= ? AND at < ?').bind(hour, hour + HOUR),
    reg.db.prepare('SELECT data FROM uptime WHERE size = 3600 AND at >= ? AND at < ? AND at <> ?').bind(day, day + DAY, hour),
  ])
  const h: Record<string, Stats> = {}
  for (const r of minutes.results) addMinute(h, r.data)
  const d: Record<string, Stats> = {}
  for (const r of [...hours.results, { data: JSON.stringify(h) }]) add(d, r.data)
  const put = 'INSERT INTO uptime VALUES (?,?,?) ON CONFLICT(size, at) DO UPDATE SET data = excluded.data'
  await reg.db.batch([
    reg.db.prepare(put).bind(HOUR, hour, JSON.stringify(h)),
    reg.db.prepare(put).bind(DAY, day, JSON.stringify(d)),
    reg.db.prepare('DELETE FROM probe_minutes WHERE at < ?').bind(now - KEEP_MINUTES),
    reg.db.prepare('DELETE FROM uptime WHERE size = 3600 AND at < ?').bind(now - KEEP_HOURS),
  ])
}

const DAYS = 90
/** The list draws the last week, one bar per two hours. */
const BAR = 2 * HOUR
const BARS = 84

async function current(reg: Registry) {
  const states: State[] = []
  const { payload: live, ...p } = await reg.state(probes)
  states.push(p)
  const { payload: report, ...s } = await reg.state(services)
  if (s.tried_at) states.push(s)
  return {
    sources: states,
    // Old results must not look current.
    live: (p.state === 'live' ? live : {}) as Record<string, Live>,
    report: (report ?? { units: [], timers: [] }) as Services,
    reportLive: s.state === 'live',
  }
}

async function view(reg: Registry) {
  const now = reg.now()
  const from = wibDay(now) - (DAYS - 1) * DAY
  const c = await current(reg)
  const bars = now - (now % BAR) - (BARS - 1) * BAR
  const [rows, windows, days, minutes, hours] = await reg.db.batch<Record<string, any>>([
    reg.db.prepare(monitorsSQL),
    reg.db.prepare('SELECT * FROM maintenance WHERE ends_at > ? ORDER BY starts_at').bind(now),
    reg.db.prepare('SELECT at, data FROM uptime WHERE size = 86400 AND at >= ? ORDER BY at').bind(from),
    reg.db.prepare(`SELECT at, data FROM probe_minutes WHERE at >= ${UNFOLDED}`),
    reg.db.prepare('SELECT at, data FROM uptime WHERE size = 3600 AND at >= ?').bind(bars),
  ])
  const perDay = new Map<number, Record<string, Stats>>(days.results.map((r) => [r.at, JSON.parse(r.data)]))
  const perBar = new Map<number, Record<string, Stats>>()
  const bar = (at: number) => {
    const from = at - (at % BAR)
    if (!perBar.has(from)) perBar.set(from, {})
    return perBar.get(from)!
  }
  for (const r of hours.results) add(bar(r.at), r.data)
  // The running hour is not folded into a day or hour row yet.
  for (const r of minutes.results) {
    addMinute(bar(r.at), r.data)
    const day = wibDay(r.at)
    if (!perDay.has(day)) perDay.set(day, {})
    addMinute(perDay.get(day)!, r.data)
  }
  const unit = (name: string | null) => c.report.units.find((u) => u.name === name)
  const used = await usedNow(reg)
  const slo = await reg.setting(target)
  const cf = await cloudflareData(reg)
  const monitors = rows.results.map(parse).map((m) => {
    const total = noStats(), week = noStats(), month = noStats()
    const slot = (s?: Stats): [good: number, degraded: number, down: number] | null => (s && s[0] + s[1] + s[2] ? [s[0], s[1], s[2]] : null)
    const strip: ReturnType<typeof slot>[] = []
    for (let i = 0; i < DAYS; i++) {
      const s = perDay.get(from + i * DAY)?.[m.id]
      strip.push(slot(s))
      if (!s) continue
      merge(total, s)
      if (i >= DAYS - 7) merge(week, s)
      if (i >= DAYS - 30) merge(month, s)
    }
    const l = c.live[m.id]
    const u = unit(m.unit)
    const day = m.unit ? used.day[m.unit] : undefined
    const host = new URL(m.url).hostname
    const measured = month[0] + month[1] + month[2]
    return {
      ...m,
      state: (m.enabled ? l?.state ?? 'unknown' : 'paused') as AppState, cause: l?.cause ?? '', detail: l?.detail ?? '',
      since: l?.since ?? 0, at: l?.at ?? 0, ms: l?.ms ?? null, fails: l?.fails ?? 0,
      inside: u ? { ...u, state: !c.reportLive ? 'unknown' : unitOk(u) ? 'ok' : 'bad' } : null,
      uptime: uptime(total, (now - Math.max(from, m.created_at)) / 60), p95: p95(week), days: strip,
      // Down minutes the target still allows over 30 days of measured minutes.
      budget: measured ? { target: slo, allowed: Math.round(measured * (1 - slo / 100)), used: month[2] } : null,
      day: day ? { cpu: average(day, 'cpu'), mem: average(day, 'mem'), mem_max: highest(day, 'mem'), restarts: restartsOf(day) } : null,
      deployed_at: cf.workers.find((w) => w.name === m.script)?.deployed_at ?? null,
      cert_expires: cf.hosts.find((h) => h.name === host)?.cert_expires || null,
      recent: Array.from({ length: BARS }, (_, i) => slot(perBar.get(bars + i * BAR)?.[m.id])),
    }
  })
  const own = new Set(monitors.map((m) => m.unit))
  return {
    monitors,
    units: c.report.units.filter((u) => !own.has(u.name)).map((u) => ({ ...u, state: !c.reportLive ? 'unknown' : unitOk(u) ? 'ok' : 'bad' })),
    timers: c.report.timers.map((t) => ({ ...t, state: !c.reportLive ? 'unknown' : timerOk(t) ? 'ok' : 'bad' })),
    maintenance: windows.results,
    max_monitors: MAX_MONITORS,
    slow_ms: await reg.setting(slow),
    workers: cf.workers.map((w) => w.name),
    sources: c.sources,
  }
}

/** States and certificates for the desktop app, without the history the page draws. */
export async function glance(reg: Registry) {
  const [c, cf, rows] = await Promise.all([current(reg), cloudflareData(reg), monitorRows(reg)])
  return {
    monitors: rows.map(parse).map((m) => ({
      name: m.name, state: (m.enabled ? c.live[m.id]?.state ?? 'unknown' : 'paused') as AppState,
      cert_expires: cf.hosts.find((h) => h.name === new URL(m.url).hostname)?.cert_expires || null,
    })),
    sources: c.sources,
  }
}

/** What the Cloudflare module already stored: deploys and certificates, without asking again. */
async function cloudflareData(reg: Registry) {
  const out = { workers: [] as { name: string; deployed_at?: string }[], hosts: [] as { name: string; cert_expires: number }[], zones: [] as { id?: string; name: string }[] }
  const { results } = await reg.db.prepare("SELECT source, payload FROM source_state WHERE source IN ('cloudflare', 'uptime') AND payload IS NOT NULL").all<{ source: string; payload: string }>()
  for (const r of results) {
    if (r.source === 'uptime') out.hosts = JSON.parse(r.payload)
    else {
      const a = JSON.parse(r.payload) as Pick<typeof out, 'workers' | 'zones'>
      out.workers = a.workers
      out.zones = a.zones
    }
  }
  return out
}

/** CPU, memory and traffic of the app's service and of the whole VPS. */
async function usage(reg: Registry, id: string, range: string) {
  const m = await one(reg, id)
  const now = reg.now()
  const [points, host] = await Promise.all([m.unit ? history(reg.db, now, m.unit, range) : null, history(reg.db, now, HOST, range)])
  if (!host) throw new HttpError(400, 'bad_request')
  return { unit: m.unit, points, host }
}

/** Each part answers or says why not, so one missing permission does not empty the panel. */
async function edge(reg: Registry, id: string, range: string) {
  if (!['1h', '24h', '7d', '30d'].includes(range)) throw new HttpError(400, 'bad_request')
  const m = await one(reg, id)
  const host = new URL(m.url).hostname
  const demo = demoMode(reg.env)
  const ready = demo || analyticsReady(reg)
  const zone = (await cloudflareData(reg)).zones.find((z) => host === z.name || host.endsWith(`.${z.name}`))
  const errors: Record<string, string> = {}
  const part = async <T>(name: string, run: () => Promise<T>) => {
    try { return await run() } catch (e) { errors[name] = e instanceof Error ? e.message.slice(0, 200) : 'failed'; return null }
  }
  const [worker, traffic, deployed] = await Promise.all([
    ready && m.script ? part('worker', () => workerSeries(reg, m.script!, range)) : null,
    ready && (zone?.id || demo) ? part('traffic', () => zoneSeries(reg, zone?.id ?? '', host, range)) : null,
    m.script && (reg.env.ORBIT_CF_TOKEN || demo) ? part('deploys', () => deploys(reg, m.script!)) : null,
  ])
  return { configured: ready, script: m.script, worker, traffic, deploys: deployed ?? [], errors }
}

const timerOk = (t: Timer) => t.active === 'active' && (t.result === 'success' || t.result === '')

// step: seconds per chart point. Every slot is sent, so missing data stays a gap.
const RANGES: Record<string, { span: number; step: number; size?: number }> = {
  '1h': { span: HOUR, step: 60 }, '24h': { span: DAY, step: 600 },
  '7d': { span: 7 * DAY, step: HOUR, size: HOUR }, '30d': { span: 30 * DAY, step: 4 * HOUR, size: HOUR }, '90d': { span: 90 * DAY, step: DAY, size: DAY },
}

async function series(reg: Registry, id: string, range: string) {
  const r = RANGES[range]
  if (!r) throw new HttpError(400, 'bad_request')
  const m = await one(reg, id)
  const now = reg.now()
  // Day rows start at midnight in WIB, everything else on the UTC grid.
  const slot = (at: number) => (r.step === DAY ? wibDay(at) : at - (at % r.step))
  const end = slot(now)
  const start = end - r.span + r.step
  const path = `$."${id}"`
  type Row = { at: number; v: string | null }
  // Long ranges read the folded rows, plus the minutes of the running hour.
  const [minutes, folded] = await reg.db.batch<Row>([
    reg.db.prepare(`SELECT at, json_extract(data, ?) AS v FROM probe_minutes WHERE at >= ${r.size ? `MAX(?, ${UNFOLDED})` : '?'}`).bind(path, start),
    reg.db.prepare('SELECT at, json_extract(data, ?) AS v FROM uptime WHERE size = ? AND at >= ?').bind(path, r.size ?? 0, start),
  ])
  const slots = new Map<number, Stats>()
  const total = noStats()
  const each = (rows: Row[], put: (s: Stats, v: any) => void) => {
    for (const row of rows) {
      if (row.v === null) continue
      const at = slot(row.at)
      if (!slots.has(at)) slots.set(at, noStats())
      const v = JSON.parse(row.v)
      put(slots.get(at)!, v)
      put(total, v)
    }
  }
  each(folded.results, merge)
  each(minutes.results, (s, [r, ms]) => count(s, r, ms))
  const points = []
  for (let at = start; at <= end; at += r.step) {
    const s = slots.get(at)
    const answered = s ? s[0] + s[1] : 0
    points.push([at, answered ? Math.round(s![4] / answered) : null, s?.[0] ?? 0, s?.[1] ?? 0, s?.[2] ?? 0, s?.[3] ?? 0])
  }
  const answered = total[0] + total[1]
  return { range, step: r.step, points, avg: answered ? Math.round(total[4] / answered) : null, p95: p95(total), ...uptime(total, (now - Math.max(start, m.created_at)) / 60) }
}

async function one(reg: Registry, id: string) {
  const r = await reg.db.prepare('SELECT * FROM monitors WHERE id = ?').bind(id).first<Record<string, unknown>>()
  if (!r) throw new HttpError(404, 'not_found')
  return parse(r)
}

const ID = '([a-z0-9][a-z0-9-]{0,39})'
const reads: Read[] = [
  { path: new RegExp(`^${ID}/usage$`), run: (reg, [id], q) => usage(reg, id, q.get('range') ?? '24h') },
  { path: new RegExp(`^${ID}/cloudflare$`), run: (reg, [id], q) => edge(reg, id, q.get('range') ?? '24h') },
  { path: new RegExp(`^${ID}/series$`), run: (reg, [id], q) => series(reg, id, q.get('range') ?? '24h') },
  { path: new RegExp(`^${ID}/incidents$`), run: async (reg, [id]) => ({
    incidents: (await reg.db.prepare('SELECT id, state, cause, detail, opened_at, closed_at FROM incidents WHERE monitor = ? ORDER BY opened_at DESC, id DESC LIMIT 50').bind(id).all()).results,
  }) },
]

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '')

/** Public https addresses only, without credentials: the URL is shown in the browser. */
export function publicUrl(v: string) {
  let u: URL
  try { u = new URL(v) } catch { return null }
  const host = u.hostname
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !/\.[a-z][a-z0-9-]*$/.test(host) || /\.(local|localhost|internal|ts\.net|arpa)$/.test(host)) return null
  return u.href.length <= 300 ? u.href : null
}

async function input(req: Request) {
  const b = await body(req)
  const e = (b.expect && typeof b.expect === 'object' ? b.expect : {}) as Record<string, unknown>
  const expect: Expect = {}
  if (str(e.field, 80)) Object.assign(expect, { field: str(e.field, 80), equals: str(e.equals, 80) })
  if (str(e.word, 80)) expect.word = str(e.word, 80)
  if (str(e.date, 80)) Object.assign(expect, { date: str(e.date, 80), days: e.days })
  const i = { name: str(b.name, 60), grp: str(b.grp, 20), url: publicUrl(str(b.url, 300)), unit: str(b.unit, 80) || null, script: str(b.script, 63) || null, expect, slow_ms: b.slow_ms, fail_after: b.fail_after, enabled: b.enabled }
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
  const long = [expect.field, expect.equals, expect.word, expect.date].some((v) => (v?.length ?? 0) > 80)
  if (!i.name || i.name.length > 60 || !['vps', 'cloudflare', 'other'].includes(i.grp) || !i.url || (i.unit && !/^[\w@.-]{1,80}$/.test(i.unit)) || (i.script && !/^[\w-]{1,63}$/.test(i.script)) || long
    || !int(i.slow_ms, 100, 9000) || !int(i.fail_after, 1, 10) || typeof i.enabled !== 'boolean' || (expect.field && !expect.equals) || (expect.date && !int(expect.days, 0, 60))) {
    throw new HttpError(400, 'invalid_input')
  }
  return i as { name: string; grp: string; url: string; unit: string | null; script: string | null; expect: Expect; slow_ms: number; fail_after: number; enabled: boolean }
}

async function room(reg: Registry, except = '') {
  const r = await reg.db.prepare('SELECT COUNT(*) AS n FROM monitors WHERE enabled = 1 AND id <> ?').bind(except).first<{ n: number }>()
  if (r!.n >= MAX_MONITORS) throw new HttpError(409, 'too_many_monitors')
}

const done = (r: D1Result) => {
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
  return json({ ok: true })
}

const writes: Write[] = [
  { method: 'POST', path: /^monitors$/, run: async (reg, _, req) => {
    const i = await input(req)
    if (i.enabled) await room(reg)
    const id = i.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '')
    // These words are paths of this API or keys of attention items.
    if (!id || ['list', 'monitors', 'maintenance', 'vps'].includes(id)) throw new HttpError(400, 'invalid_input')
    const r = await reg.db.prepare(`INSERT INTO monitors (id, name, grp, url, unit, expect, slow_ms, fail_after, enabled, position, created_at, script)
      VALUES (?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(position), 0) + 1 FROM monitors),?,?) ON CONFLICT(id) DO NOTHING`)
      .bind(id, i.name, i.grp, i.url, i.unit, JSON.stringify(i.expect), i.slow_ms, i.fail_after, i.enabled ? 1 : 0, reg.now(), i.script).run()
    if (r.meta.changes !== 1) throw new HttpError(409, 'name_taken')
    return json({ ok: true, id })
  } },
  { method: 'PUT', path: new RegExp(`^monitors/${ID}$`), run: async (reg, [id], req) => {
    const i = await input(req)
    if (i.enabled) await room(reg, id)
    return done(await reg.db.prepare('UPDATE monitors SET name = ?, grp = ?, url = ?, unit = ?, expect = ?, slow_ms = ?, fail_after = ?, enabled = ?, script = ? WHERE id = ?')
      .bind(i.name, i.grp, i.url, i.unit, JSON.stringify(i.expect), i.slow_ms, i.fail_after, i.enabled ? 1 : 0, i.script, id).run())
  } },
  { method: 'DELETE', path: new RegExp(`^monitors/${ID}$`), run: async (reg, [id]) => {
    const [r] = await reg.db.batch([
      reg.db.prepare('DELETE FROM monitors WHERE id = ?').bind(id),
      reg.db.prepare('DELETE FROM incidents WHERE monitor = ?').bind(id),
      reg.db.prepare('DELETE FROM maintenance WHERE monitor = ?').bind(id),
    ])
    return done(r)
  } },
  { method: 'POST', path: /^maintenance$/, run: async (reg, _, req) => {
    const b = await body(req)
    const monitor = str(b.monitor, 40), note = str(b.note, 100)
    if (!Number.isInteger(b.minutes) || (b.minutes as number) < 5 || (b.minutes as number) > 7 * 1440 || note.length > 100) throw new HttpError(400, 'invalid_input')
    if (monitor !== '*') await one(reg, monitor)
    await reg.db.prepare('INSERT INTO maintenance (monitor, starts_at, ends_at, note) VALUES (?,?,?,?)').bind(monitor, reg.now(), reg.now() + (b.minutes as number) * 60, note).run()
    return json({ ok: true })
  } },
  { method: 'DELETE', path: /^maintenance\/(\d+)$/, run: async (reg, [id]) => done(await reg.db.prepare('DELETE FROM maintenance WHERE id = ?').bind(id).run()) },
]

const MB = 2 ** 20

/** Heavy, looping, leaking or failing apps. Only from data that is current. */
async function resources(reg: Registry, monitors: Monitor[], reportLive: boolean, add: (key: string, severity: Item['severity'], code: string, params: Item['params']) => void) {
  const on = monitors.filter((m) => m.enabled)
  if (reportLive) {
    const used = await usedNow(reg)
    const mem = await reg.setting(memLimit), cpu = await reg.setting(cpuLimit)
    for (const m of on) {
      const now = m.unit ? used.now[m.unit] : undefined
      if (!now) continue
      // A few minutes, so that one busy moment is not a message.
      const lasting = now.minutes >= 10
      if (lasting && mem !== 'off' && now.mem !== null && now.mem >= mem * MB) add(`mem:${m.id}`, 'warn', 'app_memory', { name: m.name, count: mem })
      if (lasting && cpu !== 'off' && now.cpu !== null && now.cpu >= cpu) add(`cpu:${m.id}`, 'warn', 'app_cpu', { name: m.name, count: cpu })
      if (now.restarts >= LOOP) add(`loop:${m.id}`, 'danger', 'app_restarts', { name: m.name, count: LOOP })
      if (leaking(used.memory[m.unit!] ?? [])) add(`leak:${m.id}`, 'warn', 'app_leak', { name: m.name })
    }
  }
  const limit = await reg.setting(errorLimit)
  if (limit === 'off' || !reg.env.ORBIT_CF_ANALYTICS_TOKEN) return
  const s = await reg.state(workerStats)
  if (s.state !== 'live') return
  for (const m of on) {
    const w = m.script ? (s.payload as WorkerNow)[m.script] : undefined
    if (w && w.errors >= MIN_ERRORS && (100 * w.errors) / w.requests >= limit) add(`errors:${m.id}`, 'danger', 'app_errors', { name: m.name, count: limit })
  }
}

async function attention(reg: Registry) {
  const c = await current(reg)
  const monitors = (await monitorRows(reg)).map(parse)
  const out: Item[] = []
  const item = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail?: string) => out.push({ key: `apps:${key}`, module: 'apps', severity, code, params, detail })
  const gone = monitors.filter((m) => m.enabled && c.live[m.id]?.state === 'down' && c.live[m.id].cause === 'vps')
  // One outage is one item, not one per app.
  if (gone.length) item('vps', 'danger', 'app_vps', { count: gone.length })
  for (const m of monitors) {
    const l = c.live[m.id]
    if (!m.enabled || !l || (l.state !== 'down' && l.state !== 'degraded') || (l.state === 'down' && l.cause === 'vps')) continue
    item(m.id, l.state === 'down' ? 'danger' : 'warn', `app_${l.cause}`, { name: m.name }, l.detail)
  }
  for (const s of c.sources) {
    if (s.state === 'live') { if (s.error) item(`source:${s.source}`, 'warn', 'source_failed', { source: s.source }, s.error); continue }
    // With the VPS gone the agent is silent too; that is the same outage.
    if (s.source === 'services' && gone.length) continue
    if (s.state === 'stale' || s.error) item(`source:${s.source}`, 'warn', s.error ? 'source_failed' : 'agent_silent', { source: s.source }, s.error)
  }
  if (c.reportLive) {
    const own = new Set(monitors.filter((m) => m.enabled).map((m) => m.unit))
    for (const u of c.report.units) if (!own.has(u.name) && !unitOk(u)) item(`unit:${u.name}`, 'danger', 'unit_failed', { name: u.name }, `${u.active} (${u.sub})`)
    for (const t of c.report.timers) if (!timerOk(t)) item(`timer:${t.name}`, 'warn', t.active === 'active' ? 'timer_failed' : 'timer_off', { name: t.name }, t.active === 'active' ? t.result : t.active)
  }
  await resources(reg, monitors, c.reportLive, item)
  return out
}

/** An item leaves the list when it is fixed, but also when the agent goes silent or an app is paused. */
async function settled(reg: Registry, key: string): Promise<'ok' | 'gone' | 'unknown'> {
  const c = await current(reg)
  const [, kind, name] = /^apps:(?:(source|unit|timer|mem|cpu|loop|leak|errors):)?(.+)$/.exec(key)!
  if (kind === 'source') {
    const s = c.sources.find((x) => x.source === name)
    return s?.state === 'live' && !s.error ? 'ok' : 'unknown'
  }
  const monitors = (await reg.db.prepare(monitorsSQL).all<Record<string, unknown>>()).results.map(parse).filter((m) => m.enabled)
  if (kind && ['mem', 'cpu', 'loop', 'leak', 'errors'].includes(kind)) {
    if (!monitors.some((m) => m.id === name)) return 'gone'
    const fresh = kind === 'errors' ? (await reg.state(workerStats)).state === 'live' : c.reportLive
    return fresh && !(await attention(reg)).some((i) => i.key === key) ? 'ok' : 'unknown'
  }
  if (kind) {
    if (!c.reportLive) return 'unknown'
    const unit = kind === 'unit' ? c.report.units.find((u) => u.name === name) : undefined
    const timer = kind === 'timer' ? c.report.timers.find((t) => t.name === name) : undefined
    if ((!unit && !timer) || (unit && monitors.some((m) => m.unit === name))) return 'gone'
    return (unit ? unitOk(unit) : timerOk(timer!)) ? 'ok' : 'unknown'
  }
  if (name === 'vps') {
    const onVps = monitors.filter((m) => m.unit)
    if (!onVps.length) return 'gone'
    return onVps.some((m) => ['up', 'degraded'].includes(c.live[m.id]?.state)) ? 'ok' : 'unknown'
  }
  const state = c.live[name]?.state
  if (!monitors.some((m) => m.id === name) || state === 'paused') return 'gone'
  return state === 'up' ? 'ok' : 'unknown'
}

const words = {
  en: { title: 'Apps, last 7 days', down: 'down', min: 'min', fine: 'No outages.', memory: 'Most memory' },
  id: { title: 'Aplikasi, 7 hari terakhir', down: 'mati', min: 'mnt', fine: 'Tidak ada yang mati.', memory: 'Memory terbanyak' },
}

/** On Mondays only; an empty text sends nothing. */
async function week(reg: Registry, lang: 'en' | 'id') {
  const now = reg.now()
  if (new Date((now + 7 * HOUR) * 1000).getUTCDay() !== 1) return ''
  const w = words[lang]
  const v = await view(reg)
  const all = v.monitors.map((m) => ({ name: m.name, down: m.days.slice(-7).reduce((n, d) => n + (d?.[2] ?? 0), 0), mem: m.day?.mem ?? null }))
  const down = all.filter((m) => m.down).sort((a, b) => b.down - a.down).slice(0, 5)
  const heavy = all.filter((m) => m.mem !== null).sort((a, b) => b.mem! - a.mem!).slice(0, 3)
  return [
    `📈 ${w.title}`,
    down.length ? down.map((m) => `${m.name}: ${w.down} ${m.down} ${w.min}`).join('\n') : w.fine,
    ...(heavy.length ? [`${w.memory}:\n${heavy.map((m) => `${m.name}: ${Math.round(m.mem! / MB)} MB`).join('\n')}`] : []),
    `${reg.env.ORBIT_ORIGIN}/apps`,
  ].join('\n\n')
}

function demoCheck(m: Monitor, now: number): Check {
  if (m.id === 'job-agent') return { r: 2, ms: null, cause: 'no_answer', detail: 'HTTP 502', net: true }
  if (m.id === 'idx') return { r: 1, ms: 240, cause: 'stale', detail: '2026-12-18' }
  return { r: 0, ms: 80 + ((now / 60) * 37 + m.id.length * 53) % 160 | 0, cause: '', detail: '' }
}

/** Each watched app, and where it runs as far as Orbit can tell: the VPS, or Cloudflare. */
async function topologyPiece(reg: Registry): Promise<Piece> {
  const monitors = (await reg.db.prepare(monitorsSQL).all<Record<string, unknown>>()).results.map(parse).filter((m) => m.enabled)
  const source = await reg.state(probes)
  const live = (source.payload ?? {}) as Record<string, Live>
  const marks = { up: 'ok', degraded: 'warn', down: 'danger', unknown: 'unknown', paused: 'off' } as const
  return {
    nodes: monitors.map((m) => ({
      id: `service:${m.id}`, kind: 'service', name: m.name,
      // Checks that stopped running say nothing about now.
      mark: source.state === 'live' ? marks[live[m.id]?.state ?? 'unknown'] : 'unknown',
      at: source.ok_at, stale: source.state === 'stale', href: `/apps?a=${m.id}`,
    })),
    edges: monitors.flatMap((m) => {
      const from = `service:${m.id}`
      if (m.unit || m.grp === 'vps') return [{ from, to: SELF_DEVICE, kind: 'runs' as const }]
      return m.script || m.grp === 'cloudflare' ? [{ from, to: CLOUDFLARE, kind: 'runs' as const }] : []
    }),
  }
}

export const apps: Module = {
  id: 'apps',
  briefing: { at: weekly, text: week },
  sources,
  read: view,
  topology: topologyPiece,
  reads,
  writes,
  attention,
  settled,
  alerts: true,
  settings: [slow, memLimit, cpuLimit, errorLimit, target, weekly],
  samples: async (reg): Promise<Record<string, number>> => {
    const states = Object.values((await current(reg)).live).filter((l) => l.state !== 'unknown' && l.state !== 'paused')
    return states.length ? { 'apps.up': states.filter((l) => l.state !== 'down').length } : {}
  },
}
