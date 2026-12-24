// Read-only view over the audit chain and the events table, with one set of filters.
import { HttpError } from './util.ts'

// Both tables in one shape. `n` breaks ties inside the same second.
const BASE = `WITH a AS (
  SELECT *, substr(target, instr(target, '/api/m/') + 7) AS rest FROM audit
), log AS (
  SELECT 'a:' || seq AS id, seq AS n, at, 'audit' AS log,
    CASE WHEN action IN ('module.enable', 'module.disable') THEN target
         WHEN action = 'module.write' THEN substr(rest, 1, instr(rest, '/') - 1)
         WHEN action LIKE 'tools.%' THEN 'tools'
         WHEN action = 'source.refresh' THEN CASE target WHEN 'connections' THEN 'tools' WHEN 'probes' THEN 'apps' WHEN 'uptime' THEN 'cloudflare' WHEN 'tailscale' THEN 'devices' WHEN 'tailmon' THEN 'devices' ELSE target END
         ELSE '' END AS module,
    CASE WHEN action = 'source.refresh' THEN target ELSE '' END AS source,
    CASE WHEN actor LIKE 'agent:%' THEN 'agent' ELSE 'user' END AS actor, action,
    CASE WHEN action LIKE '%.denied' OR action = 'pin.locked_out' THEN 'warn' ELSE 'info' END AS level,
    CASE WHEN action LIKE '%.denied' OR action = 'pin.locked_out' THEN 'error' ELSE 'ok' END AS status,
    target, '{}' AS params, actor AS via, hash, prev_hash FROM a
  UNION ALL
  SELECT 'e:' || id, id, at, kind, module, source, actor, action, level, status, target, params, '', '', '' FROM events
)`

const EXACT = ['log', 'module', 'source', 'level', 'actor', 'action', 'status'] as const

export type Entry = { id: string; at: number; log: string; module: string; source: string; actor: string; action: string; level: string; status: string; target: string; params: Record<string, unknown>; via: string; hash: string; prev_hash: string }

function filters(q: URLSearchParams) {
  const where: string[] = []
  const args: (string | number)[] = []
  for (const key of EXACT) {
    const v = q.get(key)
    if (v) { where.push(`${key} = ?`); args.push(v.slice(0, 100)) }
  }
  for (const [key, op] of [['from', '>='], ['to', '<=']] as const) {
    const v = q.get(key)
    if (!v) continue
    const n = Number(v)
    if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'bad_request')
    where.push(`at ${op} ?`)
    args.push(n)
  }
  const text = q.get('q')?.trim()
  if (text) {
    where.push(`(action || ' ' || target || ' ' || source || ' ' || module || ' ' || params) LIKE ? ESCAPE '\\'`)
    args.push(`%${text.slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`)
  }
  const dir = q.get('order') === 'asc' ? 'ASC' : 'DESC'
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', args, order: `ORDER BY at ${dir}, n ${dir}` }
}

async function rows(db: D1Database, q: URLSearchParams, limit: number, offset: number): Promise<Entry[]> {
  const f = filters(q)
  const { results } = await db.prepare(`${BASE} SELECT id, at, log, module, source, actor, action, level, status, target, params, via, hash, prev_hash FROM log ${f.where} ${f.order} LIMIT ? OFFSET ?`)
    .bind(...f.args, limit, offset).all<Omit<Entry, 'params'> & { params: string }>()
  return results.map((r) => ({ ...r, params: JSON.parse(r.params) }))
}

export async function search(db: D1Database, q: URLSearchParams) {
  const size = Math.min(100, Math.max(1, Math.trunc(Number(q.get('size')) || 50)))
  const page = Math.max(1, Math.trunc(Number(q.get('page')) || 1))
  const f = filters(q)
  const total = (await db.prepare(`${BASE} SELECT COUNT(*) AS n FROM log ${f.where}`).bind(...f.args).first<{ n: number }>())!.n
  return { entries: await rows(db, q, size, (page - 1) * size), total, page, size }
}

export async function facets(db: D1Database) {
  const column = async (name: 'action' | 'source' | 'module') =>
    (await db.prepare(`${BASE} SELECT DISTINCT ${name} AS v FROM log WHERE ${name} <> '' ORDER BY 1`).all<{ v: string }>()).results.map((r) => r.v)
  return { actions: await column('action'), sources: await column('source'), modules: await column('module') }
}

// Formatting rows costs CPU and the Free plan allows 10 ms a request, so an export comes in
// chunks that the browser joins.
export const EXPORT_CHUNK = 1000
export const EXPORT_CHUNKS = 5
const COLUMNS = ['id', 'at', 'log', 'module', 'source', 'actor', 'action', 'level', 'status', 'target', 'params', 'hash', 'prev_hash'] as const

/** A spreadsheet must not run a cell as a formula. */
function cell(v: unknown) {
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return `"${s.replaceAll('"', '""')}"`
}

export async function exportLog(db: D1Database, q: URLSearchParams) {
  const chunk = Math.min(EXPORT_CHUNKS, Math.max(1, Math.trunc(Number(q.get('chunk')) || 1)))
  // One row beyond the chunk tells whether another one follows.
  const found = await rows(db, q, EXPORT_CHUNK + 1, (chunk - 1) * EXPORT_CHUNK)
  const entries = found.slice(0, EXPORT_CHUNK)
  const more = found.length > EXPORT_CHUNK && chunk < EXPORT_CHUNKS
  const csv = q.get('format') === 'csv'
  const lines = () => entries.map((e) => COLUMNS.map((c) => cell(c === 'at' ? new Date(e.at * 1000).toISOString() : e[c])).join(',') + '\r\n').join('')
  const data = csv ? (chunk === 1 ? `${COLUMNS.join(',')}\r\n` : '') + lines() : JSON.stringify(entries)
  return new Response(data, { headers: { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json', 'Content-Disposition': `attachment; filename="orbit-log.${csv ? 'csv' : 'json'}"`, ...(more ? { 'X-Next-Chunk': String(chunk + 1) } : {}) } })
}
