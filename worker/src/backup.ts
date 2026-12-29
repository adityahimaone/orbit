// Copies a D1 database into a brand new Turso database, table by table. Every run makes its
// own database and never writes into an older one. The work is cut into steps small enough
// for one Worker invocation; what is done is kept in the run's `state`, without any token.
import { demoMode, type Env } from './env.ts'
import { insertEvent } from './events.ts'
import type { Registry } from './registry.ts'
import { tursoOrg } from './database-sources.ts'
import { HttpError } from './util.ts'
import { unseal, type Sealed } from './vault.ts'

declare const ORBIT_D1_UUID: string | undefined

const TURSO = 'https://api.turso.tech/v1/organizations'
const EVERY = 3
/** Jakarta has no daylight saving, so its midnight is always 17:00 UTC. */
const WIB = 7 * 3600
/** A Worker on the Free plan may make 50 subrequests in one invocation. */
const BUDGET = 40
const BATCH_ROWS = 500
const BATCH_PARAMS = 6000
const FLUSH_BYTES = 400_000
const FLUSH_STATEMENTS = 20
/** Failed steps in a row before a run is given up. */
const TRIES = 3
/** Rows that only matter to a running Orbit; their tables are copied empty. */
const EPHEMERAL = new Set(['sessions', 'ceremonies', 'limits', 'bootstrap',
  // Work items of an employer: they stay in this one database, see modules/office.ts.
  'office_data', 'office_texts', 'office_codes'])
/** Mail of a work account stays out of a second provider, see docs/adr/0001. */
const SKIP_ROWS: Record<string, string> = {
  mails: "account NOT IN (SELECT connection FROM mail_accounts WHERE kind = 'work')",
  // The copy of the owner's context notes; the vault is the master and stays with one provider less.
  source_state: "source <> 'context'",
}

/** The node of Orbit's own database on the Databases page. */
export const ownId = () => `cf:d1:${typeof ORBIT_D1_UUID === 'string' && ORBIT_D1_UUID ? ORBIT_D1_UUID : 'orbit'}`

export const nextMidnight = (after: number, days = 1) => (Math.floor((after + WIB) / 86400) + days) * 86400 - WIB

export const stamp = (at: number) => new Date((at + WIB) * 1000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13)

export const targetName = (source: string, at: number) =>
  `${source.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'd1'}-backup-${stamp(at)}`

type Value = string | number | null | ArrayBuffer | number[]
export type Query = (sql: string, params?: Value[]) => Promise<Record<string, Value>[]>

export type Source = { id: string; name: string; query: Query }

export type D1Meta = { url?: string; sealed?: Sealed }

export const d1Url = (account: string, database: string) => `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}`

/** Reads another D1 over Cloudflare's API with the token the owner stored for it. */
export function restQuery(reg: Registry, url: string, token: string): Query {
  return async (sql, params = []) => {
    const res = await reg.upstreams.run('cf-d1', () => reg.deps.fetch(`${url}/query`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    }))
    const out = (await res.json().catch(() => null)) as { success?: boolean; result?: { results?: Record<string, Value>[] }[] } | null
    if (res.status !== 200 || !out?.success || !Array.isArray(out.result?.[0]?.results)) throw new HttpError(502, res.status === 401 || res.status === 403 ? 'd1_refused' : 'd1_failed')
    return out.result[0].results
  }
}

const bound = (db: D1Database): Query => async (sql, params = []) => (await db.prepare(sql).bind(...params).all<Record<string, Value>>()).results

/** Orbit's own database, and every D1 the owner added with a token. */
export async function sources(reg: Registry): Promise<{ id: string; name: string; open: () => Promise<Source> }[]> {
  const own = { id: ownId(), name: 'orbit', open: async () => ({ id: ownId(), name: 'orbit', query: bound(reg.db) }) }
  const { results } = await reg.db.prepare("SELECT id, name, meta FROM databases WHERE provider = 'cloudflare' AND kind = 'd1' AND meta LIKE '%\"sealed\"%'").all<{ id: string; name: string; meta: string }>()
  return [own, ...results.filter((r) => r.id !== own.id).map((r) => ({
    id: r.id, name: r.name || r.id.slice(6),
    open: async () => {
      const m = JSON.parse(r.meta) as D1Meta
      return { id: r.id, name: r.name || r.id.slice(6), query: restQuery(reg, m.url!, await unseal(reg.env, r.id, m.url!, m.sealed!)) }
    },
  }))]
}

export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`

export type Table = { name: string; sql: string }

/** Tables in the order they were made, so that what others point at comes first. */
export async function tables(query: Query): Promise<Table[]> {
  return (await query("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite~_%' ESCAPE '~' AND name NOT LIKE '~_cf%' ESCAPE '~' AND sql IS NOT NULL ORDER BY rowid")) as unknown as Table[]
}

// ---- Turso ----

export async function tursoCall<T>(reg: Registry, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await reg.upstreams.run('turso', () => reg.deps.fetch(`${TURSO}/${tursoOrg(reg.env)}${path}`, {
    method, redirect: 'manual', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${reg.env.ORBIT_TURSO_TOKEN!}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }))
  return { status: res.status, data: (await res.json().catch(() => null)) as T }
}

const refused = (status: number, otherwise: string) => new HttpError(502, status === 401 || status === 403 ? 'backup_token_read_only' : otherwise)

export async function databaseToken(reg: Registry, name: string, authorization: 'full-access' | 'read-only') {
  const res = await tursoCall<{ jwt?: string }>(reg, 'POST', `/databases/${encodeURIComponent(name)}/auth/tokens?expiration=10m&authorization=${authorization}`)
  if (res.status !== 200 || typeof res.data?.jwt !== 'string') throw refused(res.status, 'backup_no_db_token')
  return res.data.jwt
}

type Arg = { type: 'null' } | { type: 'integer' | 'text'; value: string } | { type: 'float'; value: number } | { type: 'blob'; base64: string }
export type Statement = { sql: string; args?: Arg[] }

export function arg(v: Value): Arg {
  if (v === null || v === undefined) return { type: 'null' }
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v }
  if (typeof v === 'string') return { type: 'text', value: v }
  return { type: 'blob', base64: Buffer.from(v as ArrayBuffer).toString('base64') }
}

type Cell = { type: string; value?: string }

/** About how many bytes a row takes in a request. */
const weigh = (row: Record<string, Value>) => Object.values(row).reduce<number>((n, v) => n + (typeof v === 'string' ? v.length : v && typeof v === 'object' ? (('byteLength' in v ? v.byteLength : v.length) * 4) / 3 : 8) + 20, 0)
export type Answer = Cell[][]

/** Runs statements on one libSQL server and gives back each one's rows. Any failed statement fails all. */
export async function pipeline(reg: Registry, host: string, token: string, statements: Statement[]): Promise<Answer[]> {
  let res: Response
  try {
    res = await reg.deps.fetch(`${host.includes('://') ? host.replace(/\/+$/, '') : `https://${host}`}/v2/pipeline`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [...statements.map((stmt) => ({ type: 'execute', stmt })), { type: 'close' }] }),
    })
  } catch {
    throw new HttpError(502, 'backup_unreachable')
  }
  if (res.status !== 200) throw new HttpError(502, res.status === 401 || res.status === 403 ? 'backup_no_db_token' : 'backup_write_failed')
  const out = (await res.json().catch(() => null)) as { results?: { type: string; response?: { result?: { rows?: Cell[][] } } }[] } | null
  return statements.map((_, i) => {
    const r = out?.results?.[i]
    if (r?.type !== 'ok') throw new HttpError(502, 'backup_write_failed')
    return r.response?.result?.rows ?? []
  })
}

// ---- Runs ----

type Progress = { name: string; rows: number; after: number; done: boolean; bytes?: number }
export type State = { host?: string; schema?: boolean; copy?: Progress[]; rest?: boolean; tries?: number }
export type Run = { id: number; source: string; source_name: string; target: string; how: 'schedule' | 'manual'; status: 'running' | 'ok' | 'failed' | 'deleted'; started_at: number; updated_at: number; finished_at: number | null; tables: number; rows: number; bytes: number | null; error: string; state: string; checked_at: number | null; check_ok: number | null }

export const backupReady = (env: Env) => demoMode(env) || (!!env.ORBIT_TURSO_TOKEN && !!tursoOrg(env))

/** Makes the run's row. The copying happens in `step`. */
export async function start(reg: Registry, source: { id: string; name: string }, how: Run['how']) {
  if (!backupReady(reg.env)) throw new HttpError(409, 'backup_not_configured')
  if (await reg.db.prepare("SELECT 1 FROM backup_runs WHERE source = ? AND status = 'running'").bind(source.id).first()) throw new HttpError(409, 'backup_running')
  const now = reg.now()
  const base = targetName(source.name, now)
  // Two in the same minute get a number, never the same database.
  const taken = (await reg.db.prepare('SELECT COUNT(*) AS n FROM backup_runs WHERE target = ? OR target LIKE ?').bind(base, `${base}-%`).first<{ n: number }>())!.n
  const target = taken ? `${base}-${taken + 1}` : base
  const r = await reg.db.prepare("INSERT INTO backup_runs (source, source_name, target, how, status, started_at, updated_at) VALUES (?,?,?,?,'running',?,?) RETURNING id")
    .bind(source.id, source.name, target, how, now, now).first<{ id: number }>()
  return r!.id
}

const save = (reg: Registry, run: Run, state: State) => {
  const copy = state.copy ?? []
  return reg.db.prepare('UPDATE backup_runs SET state = ?, tables = ?, rows = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(state), copy.filter((t) => t.done).length, copy.reduce((n, t) => n + t.rows, 0), reg.now(), run.id).run()
}

const event = (reg: Registry, run: Run, ok: boolean, params: Record<string, unknown>) =>
  insertEvent(reg.db, reg.now(), { kind: 'sync', module: 'databases', source: 'backup', actor: run.how === 'manual' ? 'user' : 'cron', action: ok ? 'backup.ok' : 'backup.failed', level: ok ? 'info' : 'error', status: ok ? 'ok' : 'error', target: run.target, params })

async function finish(reg: Registry, run: Run, state: State, bytes: number | null) {
  const copy = state.copy ?? []
  const rows = copy.reduce((n, t) => n + t.rows, 0)
  const now = reg.now()
  await reg.db.batch([
    reg.db.prepare("UPDATE backup_runs SET status = 'ok', state = ?, tables = ?, rows = ?, bytes = ?, finished_at = ?, updated_at = ?, checked_at = ?, check_ok = 1, error = '' WHERE id = ?")
      .bind(JSON.stringify(state), copy.length, rows, bytes, now, now, now, run.id),
    event(reg, run, true, { rows, tables: copy.length }),
  ])
}

export async function fail(reg: Registry, run: Run, error: string) {
  await reg.db.batch([
    reg.db.prepare("UPDATE backup_runs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?").bind(error.slice(0, 100), reg.now(), reg.now(), run.id),
    event(reg, run, false, { error }),
  ])
}

const create = (sql: string) => sql.replace(/^CREATE (TABLE|UNIQUE INDEX|INDEX|TRIGGER|VIEW)\s+(?!IF NOT EXISTS)/i, 'CREATE $1 IF NOT EXISTS ')

/** The counts in the copy, to hold against what was read, and its size. */
async function inspect(reg: Registry, host: string, token: string, names: string[]) {
  const answers = await pipeline(reg, host, token, [
    ...names.map((n) => ({ sql: `SELECT COUNT(*) FROM ${quote(n)}` })),
    { sql: 'PRAGMA page_count' }, { sql: 'PRAGMA page_size' },
  ])
  const value = (i: number) => Number(answers[i]?.[0]?.[0]?.value ?? NaN)
  return { counts: names.map((_, i) => value(i)), bytes: value(names.length) * value(names.length + 1) }
}

/**
 * Carries one running run as far as the request budget allows. Returns true while there is
 * more to do. Repeating a step is harmless: statements are idempotent.
 */
export async function step(reg: Registry, run: Run): Promise<boolean> {
  const state = JSON.parse(run.state) as State
  try {
    if (demoMode(reg.env)) {
      state.copy = [{ name: 'events', rows: 1840, after: 0, done: true }, { name: 'history', rows: 1008, after: 0, done: true }, { name: 'renewals', rows: 12, after: 0, done: true }]
      await finish(reg, run, state, 3_100_000)
      return false
    }
    const list = await sources(reg)
    const found = list.find((s) => s.id === run.source)
    if (!found) throw new HttpError(404, 'backup_source_gone')
    const source = await found.open()
    let spent = 0

    if (!state.host) {
      const groups = await tursoCall<{ groups?: { name: string }[] }>(reg, 'GET', '/groups')
      if (groups.status !== 200) throw refused(groups.status, 'backup_no_group')
      const group = groups.data?.groups?.find((g) => g.name === 'default')?.name ?? groups.data?.groups?.[0]?.name
      if (!group) throw new HttpError(502, 'backup_no_group')
      const made = await tursoCall<{ database?: { Hostname?: string } }>(reg, 'POST', '/databases', { name: run.target, group })
      spent += 2
      // 409: an earlier try made it and could not say so.
      const got = made.status === 409 ? await tursoCall<{ database?: { Hostname?: string } }>(reg, 'GET', `/databases/${run.target}`) : made
      const host = got.data?.database?.Hostname
      if (got.status !== 200 || !host) throw refused(got.status, got.status === 400 ? 'backup_create_refused' : 'backup_create_failed')
      state.host = host
      await save(reg, run, state)
    }

    const token = await databaseToken(reg, run.target, 'full-access')
    spent++
    const all = await tables(source.query)
    if (!state.schema) {
      await pipeline(reg, state.host, token, [{ sql: 'PRAGMA foreign_keys = OFF' }, ...all.map((t) => ({ sql: create(t.sql) }))])
      spent++
      state.schema = true
      state.copy = all.map((t) => ({ name: t.name, rows: 0, after: 0, done: EPHEMERAL.has(t.name) }))
      await save(reg, run, state)
    }

    const copy = state.copy!
    let pending: Statement[] = []
    let size = 0
    /** Sends what is buffered; only then is the progress it stands for kept. */
    const flush = async () => {
      if (!pending.length) return
      await pipeline(reg, state.host!, token, [{ sql: 'PRAGMA foreign_keys = OFF' }, ...pending])
      spent++
      pending = []
      size = 0
      await save(reg, run, state)
    }

    for (const table of copy) {
      const sql = all.find((t) => t.name === table.name)?.sql
      if (table.done || !sql) { table.done = true; continue }
      const flat = /WITHOUT\s+ROWID/i.test(sql)
      const columns = (await source.query(`SELECT name FROM pragma_table_info(?) ORDER BY cid`, [table.name])).map((c) => String(c.name))
      const most = Math.max(1, Math.min(BATCH_ROWS, Math.floor(BATCH_PARAMS / (columns.length + 1))))
      // Shrinks for a table with large rows, so that one request stays small.
      let limit = most
      const where = SKIP_ROWS[table.name]
      while (!table.done) {
        // Leaves room for the last flush, the triggers and the check.
        if (spent >= BUDGET - 5) { await flush(); await save(reg, run, state); return true }
        const rows = flat
          ? await source.query(`SELECT * FROM ${quote(table.name)}${where ? ` WHERE ${where}` : ''} ORDER BY ${columns.length > 1 ? '1, 2' : '1'} LIMIT ${limit} OFFSET ?`, [table.after])
          : await source.query(`SELECT rowid AS __rowid, * FROM ${quote(table.name)} WHERE rowid > ?${where ? ` AND ${where}` : ''} ORDER BY rowid LIMIT ${limit}`, [table.after || Number.MIN_SAFE_INTEGER])
        // At least one row, then as many as fit in one request. The rest is read again.
        let fit = 0
        for (let bytes = 0; fit < rows.length; fit++) {
          bytes += weigh(rows[fit])
          if (fit && bytes > FLUSH_BYTES) break
        }
        const whole = fit === rows.length
        if (!whole) rows.length = fit
        if (rows.length) {
          const names = flat ? columns : ['rowid', ...columns]
          const args = rows.flatMap((r) => (flat ? columns.map((c) => arg(r[c])) : [arg(r.__rowid), ...columns.map((c) => arg(r[c]))]))
          const marks = `(${names.map(() => '?').join(',')})`
          pending.push({ sql: `INSERT OR REPLACE INTO ${quote(table.name)} (${names.map(quote).join(',')}) VALUES ${rows.map(() => marks).join(',')}`, args })
          size += args.reduce((n, a) => n + ('value' in a ? String(a.value).length : 'base64' in a ? a.base64.length : 4) + 20, 0)
          table.rows += rows.length
          table.after = flat ? table.after + rows.length : Number(rows.at(-1)!.__rowid)
        }
        if (whole && rows.length < limit) table.done = true
        limit = whole ? Math.min(most, limit * 2) : fit
        if (size >= FLUSH_BYTES || pending.length >= FLUSH_STATEMENTS) await flush()
      }
    }
    await flush()

    if (!state.rest) {
      // Indexes, views and triggers come after the rows, so that nothing fires while copying.
      const rest = await source.query("SELECT sql FROM sqlite_schema WHERE type IN ('index','view','trigger') AND sql IS NOT NULL AND name NOT LIKE '~_cf%' ESCAPE '~' ORDER BY CASE type WHEN 'index' THEN 0 WHEN 'view' THEN 1 ELSE 2 END, rowid")
      if (rest.length) await pipeline(reg, state.host, token, rest.map((r) => ({ sql: create(String(r.sql)) })))
      state.rest = true
      await save(reg, run, state)
    }

    const got = await inspect(reg, state.host, token, copy.map((t) => t.name))
    if (copy.some((t, i) => got.counts[i] !== t.rows)) throw new HttpError(502, 'backup_count_mismatch')
    await finish(reg, run, state, Number.isFinite(got.bytes) ? got.bytes : null)
    return false
  } catch (e) {
    const code = e instanceof HttpError ? e.message : 'backup_failed'
    if (!(e instanceof HttpError)) console.error('backup step failed', run.target, e)
    state.tries = (state.tries ?? 0) + 1
    // A refusal or a wrong copy does not get better by trying again.
    if (state.tries >= TRIES || /read_only|mismatch|source_gone|refused|no_group/.test(code)) {
      await fail(reg, run, code)
      return false
    }
    await save(reg, run, state)
    return true
  }
}

export const running = (reg: Registry) => reg.db.prepare("SELECT * FROM backup_runs WHERE status = 'running' ORDER BY updated_at LIMIT 1").first<Run>()

/** Is the newest good backup of each database still readable, with the counts it was made with? */
export async function recheck(reg: Registry, run: Run) {
  const state = JSON.parse(run.state) as State
  let ok = true
  if (!demoMode(reg.env)) {
    try {
      const token = await databaseToken(reg, run.target, 'read-only')
      const copy = state.copy ?? []
      const got = await inspect(reg, state.host!, token, copy.map((t) => t.name))
      ok = copy.every((t, i) => got.counts[i] === t.rows)
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('backup check failed', run.target, e)
      ok = false
    }
  }
  await reg.db.prepare('UPDATE backup_runs SET checked_at = ?, check_ok = ? WHERE id = ?').bind(reg.now(), ok ? 1 : 0, run.id).run()
}

export const latestGood = async (reg: Registry) =>
  (await reg.db.prepare("SELECT * FROM backup_runs WHERE id IN (SELECT MAX(id) FROM backup_runs WHERE status = 'ok' GROUP BY source)").all<Run>()).results

const stale = async (reg: Registry) => (await latestGood(reg)).find((r) => (r.checked_at ?? 0) <= reg.now() - 86400)

/** Sources whose midnight has come. A source seen for the first time waits for the next one. */
async function dueSources(reg: Registry) {
  const list = await sources(reg)
  const { results } = await reg.db.prepare('SELECT source, next_at FROM backup_plans').all<{ source: string; next_at: number }>()
  const plan = new Map(results.map((r) => [r.source, r.next_at]))
  const fresh = list.filter((s) => !plan.has(s.id))
  if (fresh.length) await reg.db.batch(fresh.map((s) => reg.db.prepare('INSERT OR IGNORE INTO backup_plans VALUES (?,?)').bind(s.id, nextMidnight(reg.now()))))
  return list.filter((s) => (plan.get(s.id) ?? Infinity) <= reg.now())
}

export const due = async (reg: Registry) => backupReady(reg.env) && (!!(await running(reg)) || (await dueSources(reg)).length > 0 || !!(await stale(reg)))

/** Wakes the object that copies. Without one (tests, old config) one step runs right here. */
export async function kick(reg: Registry) {
  if (reg.env.BACKUP) {
    await reg.env.BACKUP.get(reg.env.BACKUP.idFromName('backup')).fetch('https://backup/go', { method: 'POST' })
    return
  }
  const run = await running(reg)
  if (run) await step(reg, run)
}

/** Once a minute: starts what is due, makes sure a running copy is still being worked on, checks old ones. */
export async function tickBackups(reg: Registry) {
  for (const s of await dueSources(reg)) {
    await reg.db.prepare('UPDATE backup_plans SET next_at = ? WHERE source = ?').bind(nextMidnight(reg.now(), EVERY), s.id).run()
    await start(reg, s, 'schedule').catch((e) => { if (!(e instanceof HttpError)) throw e })
  }
  const run = await running(reg)
  if (run) {
    if (reg.now() - run.started_at > 6 * 3600) await fail(reg, run, 'backup_stalled')
    else await kick(reg)
    return
  }
  const old = await stale(reg)
  if (old) await recheck(reg, old)
}
