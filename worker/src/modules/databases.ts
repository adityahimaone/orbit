// Every database in one place: Cloudflare's from the numbers Usage already reads, Turso's and
// custom libSQL servers from their own APIs. No rows are shown, there is no console (ADR 0003).
// One owner per number: what is per database is judged here, account limits stay with Usage.
import { daysUntilFull } from '../../../web/src/forecast.ts'
import * as backup from '../backup.ts'
import { publicUrl } from './apps.ts'
import { forbiddenHost } from '../catalogue.ts'
import { dayOf, dueCustom, loadTurso, type Meta, probe, type Row, STATEMENTS, syncCustom, TABLE_NAMES, tursoAllowances, tursoReady, tursoStatements } from '../database-sources.ts'
import { demoMode, type Env } from '../env.ts'
import type { Item, Module, Read, Registry, Source, State, Write } from '../registry.ts'
import { CutOff } from '../upstreams.ts'
import { body, HttpError, json, sha256 } from '../util.ts'
import { hasKey, seal, unseal } from '../vault.ts'
import { limits, used as cloudflareUsed } from './usage.ts'
import { CLOUDFLARE, type Piece, sourceNode } from '../topology.ts'

export type Series = { day: string; reads?: number; writes?: number; bytes?: number }
type Problem = { code: string; severity: 'danger' | 'warn' | 'info'; params?: Record<string, string | number> }
export type Database = {
  id: string; provider: 'cloudflare' | 'turso' | 'custom'; kind: string; name: string; named: boolean; hidden: boolean; apps: string[]
  region?: string; group?: string; host?: string; tables?: number; indexes?: number; ms?: number; error?: string
  reads: number | null; writes: number | null; bytes: number | null; spark: number[]; at: number; problems: Problem[]; full?: number
  /** Added with a credential of its own, so Orbit can list its tables and remove it again. */
  managed?: boolean
  /** A D1 Orbit can copy to Turso. */
  copyable?: boolean
  /** A Turso database that Orbit made as a backup. */
  backup?: BackupRow
}
export type BackupRow = { id: number; source: string; name: string; target: string; how: 'schedule' | 'manual'; status: backup.Run['status']; at: number; finished: number | null; tables: number; rows: number; bytes: number | null; error: string; checked: number | null; readable: boolean | null }

/** A free Turso plan holds 100 databases; a warning comes before that. */
const MANY = 80

const backupRow = (r: backup.Run): BackupRow => ({ id: r.id, source: r.source, name: r.source_name, target: r.target, how: r.how, status: r.status, at: r.started_at, finished: r.finished_at, tables: r.tables, rows: r.rows, bytes: r.bytes, error: r.error, checked: r.checked_at, readable: r.check_ok === null ? null : !!r.check_ok })

const runs = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM backup_runs ORDER BY started_at DESC, id DESC LIMIT 200').all<backup.Run>()).results

/** Spikes and trends are only said when the numbers are big enough to matter. */
const FLOOR = 10_000
/** The largest one D1 database may grow on the free plan. */
const D1_MAX = 500_000_000
const ID = '((?:cf:(?:d1|r2|do)|turso|custom):[A-Za-z0-9._:-]{1,90})'

/** Which split of a Usage day feeds which number, per Cloudflare kind. */
const CF = [
  { kind: 'd1', reads: 'd1.rowsRead', writes: 'd1.rowsWritten', bytes: 'd1.bytes' },
  { kind: 'r2', reads: 'r2.classB', writes: 'r2.classA', bytes: 'r2.bytes' },
  { kind: 'do', reads: 'do.requests', writes: null, bytes: null },
] as const

type UsageDay = { day: string; data: Record<string, number | Record<string, number>> }

async function usageDays(reg: Registry, since: string): Promise<UsageDay[]> {
  const { results } = await reg.db.prepare('SELECT day, data FROM usage_days WHERE day >= ? ORDER BY day').bind(since).all<{ day: string; data: string }>()
  return results.map((r) => ({ day: r.day, data: JSON.parse(r.data) }))
}

/** `cf:d1:<id>` and friends, each with its days, from the splits Usage stored. */
export function cloudflareSeries(days: UsageDay[]) {
  const out = new Map<string, Series[]>()
  for (const { day, data } of days) {
    for (const k of CF) {
      const at = new Map<string, Series>()
      for (const field of ['reads', 'writes', 'bytes'] as const) {
        const metric = k[field]
        const split = metric ? (data[`by:${metric}`] as Record<string, number> | undefined) : undefined
        for (const [name, value] of Object.entries(split ?? {})) {
          let row = at.get(name)
          if (!row) at.set(name, (row = { day }))
          row[field] = value
        }
      }
      for (const [name, row] of at) {
        const id = `cf:${k.kind}:${name}`
        let list = out.get(id)
        if (!list) out.set(id, (list = []))
        list.push(row)
      }
    }
  }
  return out
}

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }

export function judge(series: Series[], meta: Meta, error: string, today: string): Problem[] {
  const out: Problem[] = []
  if (meta.blockReads) out.push({ code: 'db_blocked_reads', severity: 'danger' })
  if (meta.blockWrites) out.push({ code: 'db_blocked_writes', severity: 'danger' })
  if (error) out.push({ code: 'db_error', severity: 'warn', params: { error } })
  const past = series.filter((s) => s.day < today).slice(-14)
  const now = series.find((s) => s.day === today)
  for (const k of ['reads', 'writes'] as const) {
    const usual = median(past.map((s) => s[k] ?? 0))
    const value = now?.[k] ?? 0
    if (past.length >= 7 && value > FLOOR && value > usual * 3) out.push({ code: `db_spike_${k}`, severity: 'warn', params: { times: Math.round(value / Math.max(1, usual)) } })
  }
  if (meta.deleteProtection === false) out.push({ code: 'db_unprotected', severity: 'warn' })
  const recent = series.slice(-30)
  if (recent.length >= 30 && recent.every((s) => !s.reads && !s.writes) && recent.some((s) => s.reads !== undefined)) out.push({ code: 'db_unused', severity: 'info' })
  return out
}

const meta = (r?: Row) => (r ? (JSON.parse(r.meta) as Meta) : {})

async function collect(reg: Registry, days: number): Promise<{ list: Database[]; series: Map<string, Series[]> }> {
  const today = dayOf(reg.now())
  const since = dayOf(reg.now() - days * 86400)
  const [rows, own] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM databases'),
    reg.db.prepare('SELECT db, day, data FROM database_days WHERE day >= ? ORDER BY day').bind(since),
  ])
  const series = cloudflareSeries(await usageDays(reg, since))
  for (const r of own.results as { db: string; day: string; data: string }[]) {
    let list = series.get(r.db)
    if (!list) series.set(r.db, (list = []))
    list.push({ day: r.day, ...JSON.parse(r.data) })
  }
  const known = new Map((rows.results as Row[]).map((r) => [r.id, r]))
  // A Cloudflare id the owner named but that had no traffic is still a database.
  const self = backup.ownId()
  const ids = new Set([self, ...series.keys(), ...known.keys()])
  const copies = new Map((await runs(reg)).filter((x) => x.status !== 'deleted').map((x) => [x.target, x]))
  const last = await reg.db.prepare("SELECT ok_at FROM source_state WHERE source = 'usage'").first<{ ok_at: number }>()
  const list = [...ids].map((id): Database => {
    const r = known.get(id)
    const cf = id.startsWith('cf:')
    const provider = cf ? 'cloudflare' : id.startsWith('turso:') ? 'turso' : 'custom'
    const kind = cf ? id.split(':')[1] : r?.kind === 'turso' ? 'turso' : 'libsql'
    const mine = series.get(id) ?? []
    const m = meta(r)
    const now = mine.find((s) => s.day === today)
    const sized = [...mine].reverse().find((s) => s.bytes !== undefined)
    const raw = id.split(':').slice(cf ? 2 : 1).join(':')
    const copy = provider === 'turso' ? copies.get(r?.name ?? '') : undefined
    // A backup is meant to sit still.
    const problems = copy ? [] : judge(mine, m, r?.error ?? '', today)
    const full = cf && kind === 'd1' ? daysUntilFull(mine.filter((s) => s.bytes !== undefined).map((s) => [Date.parse(`${s.day}T00:00:00Z`) / 1000, (s.bytes! / D1_MAX) * 100])) : null
    if (full !== null && full <= 30) problems.push({ code: 'db_full_soon', severity: 'warn', params: { days: full } })
    const named = r?.name || (id === self ? 'orbit' : '')
    // An id is not a name: show enough of it to tell two apart.
    const opaque = /^[0-9a-f]{32}$|^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(raw)
    return {
      id, provider, kind, name: named || (opaque ? `${kind.toUpperCase()} ${raw.slice(0, 8)}` : raw), named: !!named || !opaque, hidden: !!r?.hidden, apps: r ? JSON.parse(r.apps) : [],
      managed: !!m.sealed, copyable: id === self || (cf && kind === 'd1' && !!m.sealed), ...(copy ? { backup: backupRow(copy) } : {}),
      region: m.region, group: m.group, host: m.hostname ?? (m.url ? new URL(m.url).hostname : undefined), tables: m.tables, indexes: m.indexes, ms: m.ms, ...(r?.error ? { error: r.error } : {}),
      reads: provider === 'custom' ? null : now?.reads ?? null, writes: provider === 'custom' || kind === 'do' ? null : now?.writes ?? null, bytes: sized?.bytes ?? m.month?.bytes ?? null,
      spark: mine.slice(-14).map((s) => (provider === 'custom' ? s.bytes ?? 0 : (s.reads ?? 0) + (s.writes ?? 0))),
      at: cf ? last?.ok_at ?? 0 : r?.synced_at ?? 0, problems, ...(full === null ? {} : { full }),
    }
  }).sort((a, b) => a.provider.localeCompare(b.provider) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  return { list, series }
}

const monthOf = (series: Map<string, Series[]>, prefix: string, today: string) => {
  const out = { reads: 0, writes: 0, bytes: 0 }
  for (const [id, rows] of series) {
    if (!id.startsWith(prefix)) continue
    for (const s of rows) if (s.day.startsWith(today.slice(0, 7))) { out.reads += s.reads ?? 0; out.writes += s.writes ?? 0 }
    out.bytes += [...rows].reverse().find((s) => s.bytes !== undefined)?.bytes ?? 0
  }
  return out
}

const turso: Source = { name: 'turso', interval: 3600, cost: 14, staleAfter: 3 * 3600, fetch: async (reg) => ({ payload: await loadTurso(reg), at: reg.now() }) }
const copying: Source = {
  name: 'backup', interval: 60, staleAfter: 3600, optional: true, cost: 6,
  due: backup.due,
  fetch: async (reg) => {
    await backup.tickBackups(reg)
    return { payload: null, at: reg.now() }
  },
}
const custom: Source = {
  name: 'libsql', interval: 60, staleAfter: 3600, optional: true, cost: 2,
  due: async (reg) => !!(await dueCustom(reg)),
  fetch: async (reg) => {
    const row = await dueCustom(reg)
    if (row) await syncCustom(reg, row)
    return { payload: null, at: reg.now() }
  },
}
const sources = (env: Env) => [...(tursoReady(env) ? [turso, copying] : []), custom]

async function view(reg: Registry) {
  const today = dayOf(reg.now())
  // The month to date and a full month of days for spikes and sparklines.
  const { list, series } = await collect(reg, 45)
  const states: State[] = []
  if (tursoReady(reg.env)) states.push((await reg.state(turso)))
  const usageState = await reg.db.prepare("SELECT ok_at, tried_at, error FROM source_state WHERE source = 'usage'").first<{ ok_at: number; tried_at: number; error: string }>()
  if (usageState) states.push({ source: 'usage', state: !usageState.ok_at ? 'never' : reg.now() - usageState.ok_at > 2700 ? 'stale' : 'live', ok_at: usageState.ok_at, tried_at: usageState.tried_at, error: usageState.error || undefined } as State)
  const month = monthOf(series, 'turso:', today)
  const monthTurso = (await reg.db.prepare("SELECT meta FROM databases WHERE provider = 'turso'").all<{ meta: string }>()).results
    .reduce((n, r) => { const m = (JSON.parse(r.meta) as Meta).month; return m ? { reads: n.reads + m.reads, writes: n.writes + m.writes, bytes: n.bytes + m.bytes } : n }, { reads: 0, writes: 0, bytes: 0 })
  // Cloudflare's meters are Usage's own numbers, so the two pages cannot disagree.
  const cloudflare = cloudflareUsed((await usageDays(reg, `${today.slice(0, 7)}-01`)) as Parameters<typeof cloudflareUsed>[0], today)
    .filter((l) => l.used !== null && /^(d1|r2|do)\./.test(l.metric))
    .map((l) => ({ provider: 'cloudflare', metric: l.metric, used: l.used!, limit: l.limit, per: l.per }))
  const apps = (await reg.db.prepare('SELECT name FROM monitors ORDER BY position, name').all<{ name: string }>()).results.map((r) => r.name)
  return {
    databases: list, sources: states, apps, statements: STATEMENTS,
    allowances: [...cloudflare, ...(await tursoAllowances(reg, monthTurso.reads || monthTurso.bytes ? monthTurso : month))],
    backups: (await runs(reg)).map(backupRow),
    schedule: (await reg.db.prepare('SELECT source, next_at FROM backup_plans').all<{ source: string; next_at: number }>()).results,
    account: reg.env.ORBIT_CF_ACCOUNT_ID ?? '',
    turso: tursoReady(reg.env), cloudflare: demoMode(reg.env) || !!reg.env.ORBIT_CF_ANALYTICS_TOKEN,
    vault: hasKey(reg.env),
  }
}

type Statement = { query: string; rowsRead: number; rowsWritten: number; rowsReturned?: number; runs?: number }

/** Asked when a database page is open. Text as the provider reports it, never with parameters. */
async function statements(reg: Registry, db: Database): Promise<Statement[]> {
  if (demoMode(reg.env)) return db.kind === 'r2' || db.kind === 'do' || db.provider === 'custom' ? [] : [
    { query: 'SELECT * FROM questions WHERE category = ? ORDER BY id', rowsRead: 184_000, rowsWritten: 0, rowsReturned: 1_200, runs: 240 },
    { query: 'INSERT INTO attempts (user_id, question_id, answer, at) VALUES (?,?,?,?)', rowsRead: 0, rowsWritten: 5_400, rowsReturned: 0, runs: 5_400 },
  ]
  if (db.provider === 'turso') return tursoStatements(reg, db.name)
  if (db.kind !== 'd1' || !reg.env.ORBIT_CF_ANALYTICS_TOKEN || !/^[0-9a-f-]{36}$/.test(db.id.slice(6))) return []
  const hour = (at: number) => `${new Date(at * 1000).toISOString().slice(0, 13)}:00:00Z`
  const res = await reg.upstreams.run('cf-graphql', () => reg.deps.fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${reg.env.ORBIT_CF_ANALYTICS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `{ viewer { accounts(filter: {accountTag: ${JSON.stringify(reg.env.ORBIT_CF_ACCOUNT_ID)}}) { d1QueriesAdaptiveGroups(limit: 10, filter: {AND: [{datetimeHour_geq: "${hour(reg.now() - 86400)}", datetimeHour_leq: "${hour(reg.now())}", databaseId: "${db.id.slice(6)}"}]}, orderBy: [sum_rowsRead_DESC]) { count sum { rowsRead rowsWritten rowsReturned } dimensions { query } } } } }` }),
  }))
  const out = (await res.json().catch(() => null)) as { data?: { viewer?: { accounts?: { d1QueriesAdaptiveGroups?: { count: number; sum: { rowsRead: number; rowsWritten: number; rowsReturned: number }; dimensions: { query: string } }[] }[] } } } | null
  const rows = out?.data?.viewer?.accounts?.[0]?.d1QueriesAdaptiveGroups
  if (res.status !== 200 || !rows) throw new Error('no statements')
  return rows.map((r) => ({ query: String(r.dimensions.query).slice(0, 300), rowsRead: r.sum.rowsRead, rowsWritten: r.sum.rowsWritten, rowsReturned: r.sum.rowsReturned, runs: r.count }))
}

async function one(reg: Registry, id: string, days: number) {
  const { list, series } = await collect(reg, days)
  const database = list.find((d) => d.id === id)
  if (!database) throw new HttpError(404, 'not_found')
  const limit = database.provider === 'cloudflare' ? Object.fromEntries(limits.filter((l) => l.per === 'day' && l.metric.startsWith(`${database.kind}.`)).map((l) => [l.metric.split('.')[1], l.limit])) : {}
  const upstream = database.provider === 'turso' ? 'turso' : database.provider === 'cloudflare' ? 'cf-graphql' : `libsql:${id.slice('custom:'.length)}`
  const events = (await reg.db.prepare('SELECT at, action, params FROM events WHERE source = ? ORDER BY at DESC LIMIT 20').bind(upstream).all<{ at: number; action: string; params: string }>()).results
  return { database, days: series.get(id) ?? [], limit, events: events.map((e) => ({ at: e.at, action: e.action, params: JSON.parse(e.params) })) }
}

export type TableRows = { name: string; rows: number | null }

const counts = async (query: backup.Query) => {
  const names = (await backup.tables(query)).map((t) => t.name)
  const out: TableRows[] = []
  // A few to a statement: each statement is one request to a database behind the API.
  for (let i = 0; i < names.length; i += 20) {
    const part = names.slice(i, i + 20)
    const rows = await query(part.map((n) => `SELECT ? AS name, COUNT(*) AS n FROM ${backup.quote(n)}`).join(' UNION ALL '), part)
    out.push(...rows.map((r) => ({ name: String(r.name), rows: Number(r.n) })))
  }
  return out
}

/** A libSQL database's tables with their row counts. Never the rows themselves (ADR 0003). */
async function libsqlCounts(reg: Registry, host: string, token: string): Promise<TableRows[]> {
  const [list] = await backup.pipeline(reg, host, token, [{ sql: TABLE_NAMES }])
  const names = list.map((r) => String(r[0]?.value)).slice(0, 200)
  const answers = names.length ? await backup.pipeline(reg, host, token, names.map((n) => ({ sql: `SELECT COUNT(*) FROM ${backup.quote(n)}` }))) : []
  return names.map((name, i) => ({ name, rows: Number(answers[i]?.[0]?.[0]?.value ?? NaN) }))
}

async function tableList(reg: Registry, database: Database): Promise<TableRows[]> {
  if (demoMode(reg.env)) return [{ name: 'events', rows: 1840 }, { name: 'history', rows: 1008 }, { name: 'renewals', rows: 12 }]
  if (database.provider === 'cloudflare') {
    const source = (await backup.sources(reg)).find((s) => s.id === database.id)
    if (!source) throw new HttpError(409, 'db_tables_needs_token')
    return counts((await source.open()).query)
  }
  const row = await reg.db.prepare('SELECT meta FROM databases WHERE id = ?').bind(database.id).first<{ meta: string }>()
  const m = row ? (JSON.parse(row.meta) as Meta) : {}
  if (database.provider === 'turso') {
    if (!m.hostname) throw new HttpError(502, 'db_failed')
    return libsqlCounts(reg, m.hostname, await backup.databaseToken(reg, database.name, 'read-only'))
  }
  return libsqlCounts(reg, m.url!, await unseal(reg.env, database.id, m.url!, m.sealed!))
}

// What D1 and Turso allow for free. D1: developers.cloudflare.com/d1/platform/limits and pricing.
// Turso: turso.tech/pricing, read 2026-12-25.
const FREE = { d1: { database: 500_000_000, readsDay: 5_000_000, writesDay: 100_000 }, turso: { storage: 5_000_000_000, readsMonth: 500_000_000, writesMonth: 10_000_000, databases: 100 } }

export function verdict(use: { largest: number; total: number; readsDay: number; writesDay: number; rows: number }) {
  // Ten backups a month write every row once each.
  const d1 = { storage: use.largest / FREE.d1.database, reads: use.readsDay / FREE.d1.readsDay, writes: use.writesDay / FREE.d1.writesDay }
  const turso = { storage: use.total / FREE.turso.storage, reads: (use.readsDay * 30) / FREE.turso.readsMonth, writes: (use.writesDay * 30 + use.rows * 10) / FREE.turso.writesMonth }
  const pct = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1e6) / 1e4])) as { storage: number; reads: number; writes: number }
  const tight = (Object.entries(d1).sort((a, b) => b[1] - a[1])[0])
  const advice = tight[1] < 0.7 ? 'stay' : Math.max(...Object.values(turso)) < 0.7 ? 'consider' : 'neither'
  return { advice: advice as 'stay' | 'consider' | 'neither', tight: tight[0] as 'storage' | 'reads' | 'writes', d1: pct(d1), turso: pct(turso) }
}

async function migration(reg: Registry) {
  const today = dayOf(reg.now())
  const { list, series } = await collect(reg, 8)
  const good = await backup.latestGood(reg)
  const d1 = list.filter((d) => d.provider === 'cloudflare' && d.kind === 'd1')
  const databases = await Promise.all(d1.map(async (d) => {
    const week = (series.get(d.id) ?? []).filter((s) => s.day < today).slice(-7)
    const average = (k: 'reads' | 'writes') => (week.length ? Math.round(week.reduce((n, s) => n + (s[k] ?? 0), 0) / week.length) : null)
    const last = good.find((r) => r.source === d.id)
    const tables = last ? ((JSON.parse(last.state) as backup.State).copy ?? []).map((t) => ({ name: t.name, rows: t.rows })) : []
    // Orbit's own database says its size with every answer.
    const size = d.bytes ?? (d.id === backup.ownId() ? (await reg.db.prepare('SELECT 1').run()).meta.size_after ?? null : null)
    return { id: d.id, name: d.name, bytes: size, readsDay: average('reads'), writesDay: average('writes'), days: week.length, tables }
  }))
  const sum = (k: 'bytes' | 'readsDay' | 'writesDay') => databases.reduce((n, d) => n + (d[k] ?? 0), 0)
  const rows = databases.reduce((n, d) => n + d.tables.reduce((m, t) => m + t.rows, 0), 0)
  return { databases, free: FREE, ...verdict({ largest: Math.max(0, ...databases.map((d) => d.bytes ?? 0)), total: sum('bytes'), readsDay: sum('readsDay'), writesDay: sum('writesDay'), rows }) }
}

const reads: Read[] = [
  { path: /^migration$/, run: (reg) => migration(reg) },
  { path: new RegExp(`^tables/${ID}$`), run: async (reg, [id]) => {
    const database = (await collect(reg, 2)).list.find((d) => d.id === id)
    if (!database) throw new HttpError(404, 'not_found')
    // A backup's counts were taken when it was made.
    if (database.backup?.status === 'ok') {
      const run = await reg.db.prepare('SELECT state FROM backup_runs WHERE id = ?').bind(database.backup.id).first<{ state: string }>()
      return { tables: ((JSON.parse(run!.state) as backup.State).copy ?? []).map((t) => ({ name: t.name, rows: t.rows })), error: '', at: database.backup.finished }
    }
    try {
      return { tables: await tableList(reg, database), error: '', at: reg.now() }
    } catch (e) {
      if (e instanceof CutOff) throw e
      if (!(e instanceof HttpError)) console.error('table list failed', id, e)
      return { tables: [], error: e instanceof HttpError ? e.message : 'db_failed', at: reg.now() }
    }
  } },
  { path: new RegExp(`^db/${ID}$`), run: (reg, [id], query) => one(reg, id, [7, 30, 365].includes(Number(query.get('days'))) ? Number(query.get('days')) : 30) },
  // Apart from the page, so a slow or refused provider does not hold the charts back.
  { path: new RegExp(`^statements/${ID}$`), run: async (reg, [id]) => {
    const database = (await collect(reg, 2)).list.find((d) => d.id === id)
    if (!database) throw new HttpError(404, 'not_found')
    try {
      return { statements: await statements(reg, database), failed: false }
    } catch (e) {
      if (e instanceof CutOff) throw e
      return { statements: [], failed: true }
    }
  } },
]

const ok = () => json({ ok: true })
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Takes what `wrangler d1 list` prints, as a table or as --json. Only ids and names are read. */
export function parseD1(text: string): [string, string][] {
  try {
    const list = JSON.parse(text) as { uuid?: unknown; name?: unknown }[]
    if (Array.isArray(list)) return list.flatMap((d) => (typeof d.uuid === 'string' && UUID.test(d.uuid) && typeof d.name === 'string' ? [[d.uuid.toLowerCase(), d.name.slice(0, 64)] as [string, string]] : []))
  } catch { /* not JSON: a table */ }
  return text.split('\n').flatMap((line) => {
    const m = new RegExp(`(${UUID.source})[\\s│|,]+([A-Za-z0-9_-]{1,64})`, 'i').exec(line)
    return m ? [[m[1].toLowerCase(), m[2]] as [string, string]] : []
  })
}

const putAbout = (reg: Registry, id: string, column: 'name' | 'apps' | 'hidden', value: string | number) => {
  const provider = id.startsWith('cf:') ? 'cloudflare' : id.startsWith('turso:') ? 'turso' : 'custom'
  const kind = provider === 'cloudflare' ? id.split(':')[1] : 'libsql'
  return reg.db.prepare(`INSERT INTO databases (id, provider, kind, ${column}) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET ${column} = excluded.${column}`).bind(id, provider, kind, value)
}

const writes: Write[] = [
  { method: 'POST', path: /^names$/, own: true, run: async (reg, _, req) => {
    const b = await body(req, 20_000)
    const found = typeof b.text === 'string' ? parseD1(b.text).slice(0, 100) : []
    if (!found.length) throw new HttpError(400, 'db_no_names')
    await reg.db.batch(found.map(([id, name]) => putAbout(reg, `cf:d1:${id}`, 'name', name)))
    return json({ named: found.length })
  } },
  { method: 'PUT', path: new RegExp(`^db/${ID}$`), own: true, run: async (reg, [id], req) => {
    const b = await body(req)
    const stmts: D1PreparedStatement[] = []
    // Turso names are Turso's own.
    if (typeof b.name === 'string' && !id.startsWith('turso:') && b.name.trim().length <= 64) stmts.push(putAbout(reg, id, 'name', b.name.trim()))
    if (Array.isArray(b.apps) && b.apps.length <= 10 && b.apps.every((a) => typeof a === 'string' && a.length <= 60)) stmts.push(putAbout(reg, id, 'apps', JSON.stringify(b.apps)))
    if (typeof b.hidden === 'boolean') stmts.push(putAbout(reg, id, 'hidden', b.hidden ? 1 : 0))
    if (!stmts.length) throw new HttpError(400, 'invalid_input')
    await reg.db.batch(stmts)
    return ok()
  } },
  // A new server that Orbit will call with a secret: a recent passkey.
  { method: 'POST', path: /^custom$/, own: true, lock: 'databases.add', fresh: true, run: async (reg, _, req) => {
    const b = await body(req)
    const provider = b.provider === 'd1' || b.provider === 'turso' ? b.provider : 'other'
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    const token = typeof b.token === 'string' ? b.token.trim() : ''
    if (!name || name.length > 64 || !token || token.length > 4000) throw new HttpError(400, 'invalid_input')
    if (provider === 'd1') {
      const account = String(b.account || reg.env.ORBIT_CF_ACCOUNT_ID || '').trim().toLowerCase()
      const database = String(b.database ?? '').trim().toLowerCase()
      if (!/^[0-9a-f]{32}$/.test(account) || !new RegExp(`^${UUID.source}$`).test(database)) throw new HttpError(400, 'invalid_input')
      const id = `cf:d1:${database}`
      if (id === backup.ownId()) throw new HttpError(409, 'db_already_own')
      const url = backup.d1Url(account, database)
      const found = demoMode(reg.env) ? [] : await backup.tables(backup.restQuery(reg, url, token))
      const m: Meta = { url, sealed: await seal(reg.env, id, url, token), tables: found.length }
      await reg.db.prepare("INSERT INTO databases (id, provider, kind, name, meta, synced_at) VALUES (?,'cloudflare','d1',?,?,?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, meta = excluded.meta, error = ''").bind(id, name, JSON.stringify(m), reg.now()).run()
      return json({ id })
    }
    const url = publicUrl(String(b.url ?? '').trim().replace(/^libsql:\/\//i, 'https://'))
    if (!url || !url.startsWith('https://')) throw new HttpError(400, 'invalid_input')
    if (forbiddenHost(new URL(url).hostname)) throw new HttpError(403, 'db_host_refused')
    const slug = sha256(url).slice(0, 12)
    const id = `custom:${slug}`
    const found = demoMode(reg.env) ? { bytes: 4_096_000, tables: 6, indexes: 9, ms: 42 } : await probe(reg, slug, url, token)
    const m: Meta = { url, sealed: await seal(reg.env, id, url, token), tables: found.tables, indexes: found.indexes, ms: found.ms }
    await reg.db.batch([
      reg.db.prepare("INSERT INTO databases (id, provider, kind, name, meta, synced_at) VALUES (?,'custom',?,?,?,?) ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, name = excluded.name, meta = excluded.meta, synced_at = excluded.synced_at, error = ''").bind(id, provider === 'turso' ? 'turso' : 'libsql', name, JSON.stringify(m), reg.now()),
      reg.db.prepare('INSERT INTO database_days VALUES (?,?,?) ON CONFLICT(db, day) DO UPDATE SET data = excluded.data').bind(id, dayOf(reg.now()), JSON.stringify({ bytes: found.bytes })),
    ])
    return json({ id })
  } },
  { method: 'DELETE', path: new RegExp(`^custom/(custom:[a-f0-9]{12}|cf:d1:${UUID.source})$`), own: true, run: async (reg, [id]) => {
    const r = await reg.db.prepare("DELETE FROM databases WHERE id = ? AND (provider = 'custom' OR meta LIKE '%\"sealed\"%')").bind(id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    await reg.db.batch([reg.db.prepare('DELETE FROM database_days WHERE db = ?').bind(id), reg.db.prepare('DELETE FROM backup_plans WHERE source = ?').bind(id), reg.db.prepare('DELETE FROM upstreams WHERE id = ?').bind(`libsql:${id.slice(7)}`)])
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^backup/(cf:d1:[A-Za-z0-9-]{1,64})$`), own: true, run: async (reg, [id]) => {
    const source = (await backup.sources(reg)).find((s) => s.id === id)
    if (!source) throw new HttpError(404, 'not_found')
    const run = await backup.start(reg, source, 'manual')
    await backup.kick(reg)
    return json({ id: run })
  } },
  // Deleting takes a PIN or passkey in this very request, and only touches databases Orbit made.
  { method: 'DELETE', path: /^backups\/(\d{1,10})$/, own: true, lock: 'databases.backup_delete', confirm: true, run: async (reg, [id]) => {
    const run = await reg.db.prepare("SELECT * FROM backup_runs WHERE id = ? AND status IN ('ok','failed')").bind(Number(id)).first<backup.Run>()
    if (!run) throw new HttpError(404, 'not_found')
    if (!demoMode(reg.env)) {
      const res = await backup.tursoCall(reg, 'DELETE', `/databases/${encodeURIComponent(run.target)}`)
      // Gone already is as good as deleted.
      if (res.status !== 200 && res.status !== 404) throw new HttpError(502, res.status === 401 || res.status === 403 ? 'backup_token_read_only' : 'backup_delete_failed')
    }
    await reg.db.batch([
      reg.db.prepare("UPDATE backup_runs SET status = 'deleted' WHERE id = ?").bind(run.id),
      reg.db.prepare("DELETE FROM database_days WHERE db IN (SELECT id FROM databases WHERE provider = 'turso' AND name = ?)").bind(run.target),
      reg.db.prepare("DELETE FROM databases WHERE provider = 'turso' AND name = ?").bind(run.target),
    ])
    return ok()
  } },
]

/** The newest finished run of each database, and how many copies are piling up. */
async function backupItems(reg: Registry): Promise<Item[]> {
  const all = await runs(reg)
  const out: Item[] = []
  const seen = new Set<string>()
  for (const r of all) {
    if (r.status === 'running' || r.status === 'deleted' || seen.has(r.source)) continue
    seen.add(r.source)
    if (r.status === 'failed') out.push({ key: `db:backup:${r.source}`, module: 'databases', severity: 'danger', code: 'db_backup_failed', params: { name: r.source_name }, detail: r.error })
    else if (r.check_ok === 0) out.push({ key: `db:restore:${r.source}`, module: 'databases', severity: 'danger', code: 'db_backup_unreadable', params: { name: r.source_name }, detail: r.target })
  }
  const kept = all.filter((r) => r.status === 'ok' || r.status === 'failed').length
  if (kept >= MANY) out.push({ key: 'db:backup:many', module: 'databases', severity: 'warn', code: 'db_backup_many', params: { count: kept } })
  return out
}

async function attention(reg: Registry) {
  const { list } = await collect(reg, 45)
  const out: Item[] = await backupItems(reg)
  for (const d of list) {
    if (d.hidden) continue
    for (const p of d.problems) {
      if (p.severity === 'info') continue
      out.push({ key: `db:${d.id}:${p.code}`, module: 'databases', severity: p.severity, code: p.code, params: { name: d.name, ...(p.params?.times !== undefined ? { times: p.params.times } : {}), ...(p.params?.days !== undefined ? { count: p.params.days } : {}) }, ...(p.params?.error ? { detail: String(p.params.error) } : {}) })
    }
  }
  // Turso publishes its limits to Orbit; Cloudflare's are watched by Usage.
  const month = (await reg.db.prepare("SELECT meta FROM databases WHERE provider = 'turso'").all<{ meta: string }>()).results
    .reduce((n, r) => { const m = (JSON.parse(r.meta) as Meta).month; return m ? { reads: n.reads + m.reads, writes: n.writes + m.writes, bytes: n.bytes + m.bytes } : n }, { reads: 0, writes: 0, bytes: 0 })
  for (const a of await tursoAllowances(reg, month)) {
    const pct = Math.floor((a.used / a.limit) * 100)
    if (pct >= 70) out.push({ key: `db:turso:${a.metric}`, module: 'databases', severity: pct >= 90 ? 'danger' : 'warn', code: 'db_allowance', params: { name: a.metric === 'rowsRead' ? 'Turso rows read' : a.metric === 'rowsWritten' ? 'Turso rows written' : 'Turso storage', pct } })
  }
  return out
}

async function topologyPiece(reg: Registry): Promise<Piece> {
  const edges: NonNullable<Piece['edges']> = []
  const nodes: NonNullable<Piece['nodes']> = []
  if (demoMode(reg.env) || reg.env.ORBIT_CF_ANALYTICS_TOKEN) edges.push({ from: 'module:databases', to: CLOUDFLARE, kind: 'depends' })
  if (tursoReady(reg.env)) {
    nodes.push({ id: 'account:turso', kind: 'account', name: 'Turso', href: '/databases', ...sourceNode(await reg.state(turso)) })
    edges.push({ from: 'module:databases', to: 'account:turso', kind: 'depends' })
    // A copy that once worked is a sync from D1. Failures are on the Databases page.
    if (await reg.db.prepare("SELECT 1 FROM backup_runs WHERE status = 'ok' AND source LIKE 'cf:d1:%' LIMIT 1").first()) edges.push({ from: CLOUDFLARE, to: 'account:turso', kind: 'syncs' })
  }
  return { nodes, edges }
}

export const databases: Module = {
  topology: topologyPiece,
  id: 'databases',
  category: 'data',
  sources,
  read: view,
  reads,
  writes,
  attention,
  settled: async () => 'ok',
  alerts: true,
}
