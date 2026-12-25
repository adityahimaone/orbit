// The two providers Orbit reads itself: Turso's platform API and custom libSQL servers.
// Both are read only, and a custom server only ever gets the statements listed here.
import { demoMode, type Env } from './env.ts'
import type { Registry } from './registry.ts'
import { getJSON, StatusError } from './modules/fetch.ts'
import { CutOff } from './upstreams.ts'
import { HttpError } from './util.ts'
import { unseal, type Sealed } from './vault.ts'

const TURSO = 'https://api.turso.tech/v1/organizations'
/** Requests one run may spend on the day-by-day numbers, so it stays inside the Worker's budget. */
const PER_RUN = 10
const BACKFILL = 30
const KEEP_DAYS = 400

export const TABLE_NAMES = "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~' ORDER BY name"

export const STATEMENTS = [
  'PRAGMA page_count',
  'PRAGMA page_size',
  "SELECT type, COUNT(*) FROM sqlite_schema WHERE type IN ('table','index') GROUP BY type",
] as const

export const dayOf = (at: number) => new Date(at * 1000).toISOString().slice(0, 10)
const shift = (day: string, by: number) => dayOf(Date.parse(`${day}T00:00:00Z`) / 1000 + by * 86400)
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

export type Figures = { rows_read?: number; rows_written?: number; storage_bytes?: number }
export type Meta = {
  hostname?: string; region?: string; group?: string; blockReads?: boolean; blockWrites?: boolean; deleteProtection?: boolean
  month?: { reads: number; writes: number; bytes: number }
  /** The oldest day fetched, and the last day whose numbers are complete. */
  from?: string; closed?: string
  url?: string; sealed?: Sealed; tables?: number; indexes?: number; ms?: number
}
export type Row = { id: string; provider: 'cloudflare' | 'turso' | 'custom'; kind: string; name: string; meta: string; apps: string; hidden: number; synced_at: number; error: string }

export const tursoOrg = (env: Env) => { const o = env.ORBIT_TURSO_ORG?.trim() ?? ''; return /^[A-Za-z0-9_-]{1,64}$/.test(o) ? o : '' }
export const tursoReady = (env: Env) => demoMode(env) || (!!env.ORBIT_TURSO_TOKEN && !!tursoOrg(env))

const turso = <T>(reg: Registry, path: string) => getJSON<T>(reg, `${TURSO}/${tursoOrg(reg.env)}${path}`, reg.env.ORBIT_TURSO_TOKEN!)

const putDay = (reg: Registry, db: string, day: string, data: { reads?: number; writes?: number; bytes?: number }) =>
  reg.db.prepare('INSERT INTO database_days VALUES (?,?,?) ON CONFLICT(db, day) DO UPDATE SET data = excluded.data WHERE data <> excluded.data').bind(db, day, JSON.stringify(data))

export type Allowance = { provider: string; metric: string; used: number; limit: number; per: 'month' | 'total' }

/** The plan's limits, asked once a day. A token that may not see them just shows no meter. */
async function quotas(reg: Registry): Promise<Record<string, number> | null> {
  const today = dayOf(reg.now())
  const kept = await reg.db.prepare("SELECT value FROM meta WHERE key = 'turso_plan_day'").first<{ value: number }>()
  if (kept?.value === Date.parse(`${today}T00:00:00Z`) / 1000) return null
  let quota: Record<string, number> = {}
  try {
    const { subscription } = await turso<{ subscription?: { plan?: string; name?: string } }>(reg, '/subscription')
    const { plans } = await turso<{ plans?: { name: string; quotas?: Record<string, number> }[] }>(reg, '/plans')
    const mine = typeof subscription === 'string' ? subscription : subscription?.plan ?? subscription?.name
    quota = (Array.isArray(plans) ? plans.find((p) => p.name === mine)?.quotas : undefined) ?? {}
  } catch (e) {
    if (!(e instanceof StatusError)) throw e
  }
  await reg.db.prepare("INSERT INTO meta VALUES ('turso_plan_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(Date.parse(`${today}T00:00:00Z`) / 1000).run()
  return quota
}

type TursoDb = { Name: string; DbId: string; Hostname?: string; block_reads?: boolean; block_writes?: boolean; primaryRegion?: string; group?: string; delete_protection?: boolean }

/**
 * The organization's usage lists databases under `organization.databases`; next to it,
 * `organization.usage.databases` is only their number. Anything that is not a list is skipped.
 */
export function usageTotals(answer: unknown) {
  const a = answer as { databases?: unknown; organization?: { databases?: unknown } } | null
  const list = [a?.organization?.databases, a?.databases].find(Array.isArray) as { uuid?: string; total?: Figures }[] | undefined
  return new Map((list ?? []).map((d) => [String(d?.uuid), d?.total ?? {}]))
}

export async function loadTurso(reg: Registry) {
  const now = reg.now()
  const today = dayOf(now)
  if (demoMode(reg.env)) return demoTurso(reg)
  const list = (await turso<{ databases?: TursoDb[] }>(reg, '/databases')).databases
  if (!Array.isArray(list)) throw new Error('unexpected answer')
  const totals = usageTotals(await turso<unknown>(reg, '/usage'))
  const quota = await quotas(reg)
  const { results } = await reg.db.prepare("SELECT id, meta, synced_at FROM databases WHERE provider = 'turso'").all<{ id: string; meta: string; synced_at: number }>()
  const old = new Map(results.map((r) => [r.id, { meta: JSON.parse(r.meta) as Meta, synced: r.synced_at }]))
  const all = list.slice(0, 200).map((d) => {
    const id = `turso:${d.DbId}`
    const was = old.get(id)
    const total = totals.get(d.DbId)
    const meta: Meta = {
      ...was?.meta, hostname: d.Hostname, region: d.primaryRegion, group: d.group, blockReads: !!d.block_reads, blockWrites: !!d.block_writes, deleteProtection: !!d.delete_protection,
      ...(total ? { month: { reads: num(total.rows_read), writes: num(total.rows_written), bytes: num(total.storage_bytes) } } : {}),
    }
    return { id, name: d.Name, meta, synced: was?.synced ?? 0 }
  })

  const stmts: D1PreparedStatement[] = []
  let left = PER_RUN
  const fetchDay = async (db: (typeof all)[number], day: string) => {
    left--
    const end = day === today ? new Date(now * 1000).toISOString() : `${shift(day, 1)}T00:00:00Z`
    const { database } = await turso<{ database?: { total?: Figures } }>(reg, `/databases/${encodeURIComponent(db.name)}/usage?from=${day}T00:00:00Z&to=${encodeURIComponent(end)}`)
    const t = database?.total ?? {}
    stmts.push(putDay(reg, db.id, day, { reads: num(t.rows_read), writes: num(t.rows_written), bytes: num(t.storage_bytes) }))
  }
  const touched = new Set<string>()
  // Today first, the longest waiting ones first. A day that just ended is read once more.
  const yesterday = shift(today, -1)
  const copies = new Set((await reg.db.prepare("SELECT target FROM backup_runs WHERE status <> 'deleted'").all<{ target: string }>()).results.map((r) => r.target))
  const busy = all.filter((d) => !copies.has(d.name))
  for (const db of [...busy].sort((a, b) => a.synced - b.synced)) {
    if (left < 1) break
    const day = db.meta.closed && db.meta.closed < yesterday ? yesterday : today
    await fetchDay(db, day)
    if (day === yesterday) db.meta.closed = yesterday
    else db.meta.closed ??= yesterday
    db.meta.from ??= today
    touched.add(db.id)
  }
  // What is left over fills in the past, a day at a time.
  const oldest = shift(today, -BACKFILL)
  for (const db of busy) {
    while (left > 0 && db.meta.from && db.meta.from > oldest) {
      const day = shift(db.meta.from, -1)
      await fetchDay(db, day)
      db.meta.from = day
    }
  }
  const put = reg.db.prepare(`INSERT INTO databases (id, provider, kind, name, meta, synced_at) VALUES (?,'turso','libsql',?,?,?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, meta = excluded.meta, synced_at = excluded.synced_at`)
  stmts.push(...all.map((d) => put.bind(d.id, d.name, JSON.stringify(d.meta), touched.has(d.id) ? now : d.synced)))
  // Gone at Turso is gone here.
  const ids = JSON.stringify(all.map((d) => d.id))
  stmts.push(
    reg.db.prepare("DELETE FROM database_days WHERE db LIKE 'turso:%' AND db NOT IN (SELECT value FROM json_each(?))").bind(ids),
    reg.db.prepare("DELETE FROM databases WHERE provider = 'turso' AND id NOT IN (SELECT value FROM json_each(?))").bind(ids),
    reg.db.prepare('DELETE FROM database_days WHERE day < ?').bind(shift(today, -KEEP_DAYS)),
  )
  if (quota) stmts.push(reg.db.prepare("INSERT INTO meta VALUES ('turso_rows_read_limit', ?), ('turso_rows_written_limit', ?), ('turso_storage_limit', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(num(quota.rowsRead), num(quota.rowsWritten), num(quota.storage)))
  await reg.db.batch(stmts)
  return null
}

export async function tursoAllowances(reg: Registry, month: { reads: number; writes: number; bytes: number }): Promise<Allowance[]> {
  const { results } = await reg.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'turso_%_limit'").all<{ key: string; value: number }>()
  const limit = (k: string) => results.find((r) => r.key === k)?.value ?? 0
  return ([['rowsRead', month.reads, limit('turso_rows_read_limit'), 'month'], ['rowsWritten', month.writes, limit('turso_rows_written_limit'), 'month'], ['bytes', month.bytes, limit('turso_storage_limit'), 'total']] as const)
    .filter(([, , l]) => l > 0).map(([metric, used, l, per]) => ({ provider: 'turso', metric, used, limit: l, per }))
}

/** The top statements of one database, asked when its page is open. */
export async function tursoStatements(reg: Registry, name: string) {
  const out = await turso<{ top_queries?: { query: string; rows_read: number; rows_written: number }[] | null }>(reg, `/databases/${encodeURIComponent(name)}/stats`)
  return (Array.isArray(out.top_queries) ? out.top_queries : []).slice(0, 10).map((q) => ({ query: String(q.query).slice(0, 300), rowsRead: num(q.rows_read), rowsWritten: num(q.rows_written) }))
}

type Cell = { type: string; value?: string }

/** One pipeline request with the listed statements. Nothing from a form ever becomes SQL. */
export async function probe(reg: Registry, id: string, url: string, token: string) {
  const started = Date.now()
  let res: Response
  try {
    res = await reg.upstreams.run(`libsql:${id}`, () => reg.deps.fetch(`${url.replace(/\/+$/, '')}/v2/pipeline`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [...STATEMENTS.map((sql) => ({ type: 'execute', stmt: { sql } })), { type: 'close' }] }),
    }))
  } catch (e) {
    if (e instanceof CutOff) throw e
    throw new HttpError(502, 'db_unreachable')
  }
  if (res.status !== 200) throw new HttpError(502, res.status === 401 || res.status === 403 ? 'db_refused' : 'db_failed')
  const out = (await res.json().catch(() => null)) as { results?: { type: string; response?: { result?: { rows?: Cell[][] } } }[] } | null
  const rows = STATEMENTS.map((_, i) => (out?.results?.[i]?.type === 'ok' ? out.results[i].response?.result?.rows : undefined))
  if (rows.some((r) => !r)) throw new HttpError(502, 'db_not_libsql')
  const count = (type: string) => num(rows[2]!.find((r) => r[0]?.value === type)?.[1]?.value)
  return { bytes: num(rows[0]![0]?.[0]?.value) * num(rows[1]![0]?.[0]?.value), tables: count('table'), indexes: count('index'), ms: Date.now() - started }
}

/** One custom server a run: the one that has waited longest. */
export const dueCustom = (reg: Registry) => reg.db.prepare("SELECT * FROM databases WHERE provider = 'custom' AND synced_at <= ? ORDER BY synced_at LIMIT 1").bind(reg.now() - 900).first<Row>()

export async function syncCustom(reg: Registry, row: Row) {
  const meta = JSON.parse(row.meta) as Meta
  const slug = row.id.slice('custom:'.length)
  try {
    const token = await unseal(reg.env, row.id, meta.url!, meta.sealed!)
    const found = demoMode(reg.env) ? { bytes: 4_096_000, tables: 6, indexes: 9, ms: 42 } : await probe(reg, slug, meta.url!, token)
    const next: Meta = { ...meta, tables: found.tables, indexes: found.indexes, ms: found.ms }
    await reg.db.batch([
      reg.db.prepare("UPDATE databases SET meta = ?, synced_at = ?, error = '' WHERE id = ?").bind(JSON.stringify(next), reg.now(), row.id),
      putDay(reg, row.id, dayOf(reg.now()), { bytes: found.bytes }),
    ])
  } catch (e) {
    if (!(e instanceof HttpError || e instanceof CutOff)) console.error('database check failed', row.id, e)
    await reg.db.prepare('UPDATE databases SET synced_at = ?, error = ? WHERE id = ?').bind(reg.now(), e instanceof HttpError ? e.message : e instanceof CutOff ? 'db_cut_off' : 'db_failed', row.id).run()
  }
}

async function demoTurso(reg: Registry) {
  const now = reg.now()
  const today = dayOf(now)
  const stmts: D1PreparedStatement[] = []
  const demo: [string, string, number][] = [['cpns', 'ap-northeast-1', 1], ['social-vault', 'ap-southeast-1', 0.3], ['switchyard', 'ap-southeast-1', 0]]
  // Backups made in the demo show up like Turso would list them.
  const copies = (await reg.db.prepare("SELECT target FROM backup_runs WHERE status = 'ok'").all<{ target: string }>()).results
  demo.push(...copies.map((c): [string, string, number] => [c.target, 'ap-southeast-1', 0]))
  demo.forEach(([name, region, weight], n) => {
    const id = `turso:demo-${name}`
    const days = Array.from({ length: BACKFILL }, (_, i) => shift(today, i - BACKFILL + 1))
    days.forEach((day, i) => stmts.push(putDay(reg, id, day, { reads: Math.round(weight * (40_000 + ((i * 3571) % 21_000) + (i === BACKFILL - 1 && n === 0 ? 180_000 : 0))), writes: Math.round(weight * (900 + ((i * 211) % 600))), bytes: 1_200_000 * (n + 1) + i * 30_000 })))
    const meta: Meta = { region, group: 'default', deleteProtection: n !== 1, month: { reads: Math.round(weight * 1_300_000), writes: Math.round(weight * 31_000), bytes: 2_000_000 * (n + 1) }, from: days[0], closed: shift(today, -1) }
    stmts.push(reg.db.prepare(`INSERT INTO databases (id, provider, kind, name, meta, synced_at) VALUES (?,'turso','libsql',?,?,?) ON CONFLICT(id) DO UPDATE SET meta = excluded.meta, synced_at = excluded.synced_at`).bind(id, name, JSON.stringify(meta), now))
  })
  await reg.db.batch(stmts)
  return null
}
