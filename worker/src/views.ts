// Saved views: a tool that only reads, the input for it, and its last result. They run on a
// schedule or when the owner asks, without an agent, and only while the rules allow the tool.
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json, token } from './util.ts'
import { seal, unseal } from './vault.ts'

export const MAX_VIEWS = 24
/** Seconds between two runs. 0 runs only when the owner asks. */
const EVERY = [0, 900, 3600, 21600, 86400]
const MAX_ARGS = 20_000
/** More than this is no longer something to look at on a page. */
const MAX_RESULT = 64 * 1024

type Row = { id: string; name: string; connection: string; tool: string; every: number; args: string; result: string | null; tried_at: number; ok_at: number; error: string }
export type Ran = { content: unknown[]; structuredContent?: unknown; isError?: boolean } | { error: string }
/** Runs a tool that only reads and may run without asking. Anything else gives an error code. */
export type RunReader = (reg: Registry, view: string, connection: string, tool: string, args: Record<string, unknown>) => Promise<Ran>

// Bound to the view and not to a server: these values are data, not credentials.
const HOME = 'orbit://view'
const close = async (reg: Registry, id: string, what: string, v: string) => JSON.stringify(await seal(reg.env, `${what}:${id}`, HOME, v))
const open = (reg: Registry, id: string, what: string, v: string) => unseal(reg.env, `${what}:${id}`, HOME, JSON.parse(v))

/** The part of a result a person can read. */
export function readable(r: { content: unknown[]; structuredContent?: unknown }) {
  const text = r.structuredContent !== undefined ? JSON.stringify(r.structuredContent)
    : r.content.map((c) => { const p = c as { type?: unknown; text?: unknown } | null; return p?.type === 'text' && typeof p.text === 'string' ? p.text : '' }).filter(Boolean).join('\n')
  return { text: text.slice(0, MAX_RESULT), cut: text.length > MAX_RESULT }
}

async function refresh(reg: Registry, v: Row, run: RunReader) {
  const now = reg.now()
  let error = '', result: string | null = null
  try {
    const r = await run(reg, v.id, v.connection, v.tool, JSON.parse(await open(reg, v.id, 'args', v.args)))
    if ('error' in r) error = r.error
    else if (r.isError) error = 'tool_error'
    else result = await close(reg, v.id, 'result', JSON.stringify(readable(r)))
  } catch (e) {
    error = e instanceof HttpError ? e.message : 'failed'
  }
  // A failed run keeps the last good result and its time. A view that was edited meanwhile keeps neither.
  await reg.db.prepare('UPDATE views SET tried_at = ?1, error = ?2, result = COALESCE(?3, result), ok_at = CASE WHEN ?3 IS NULL THEN ok_at ELSE ?1 END WHERE id = ?4 AND args = ?5').bind(now, error, result, v.id, v.args).run()
}

/** The one view that is most overdue. One a run, so that a cron tick stays small. */
const overdue = (reg: Registry) => reg.db.prepare(`SELECT v.* FROM views v JOIN connections c ON c.id = v.connection
    WHERE c.enabled = 1 AND v.every > 0 AND v.tried_at + v.every <= ?1 ORDER BY (?1 - v.tried_at) * 1.0 / v.every DESC LIMIT 1`).bind(reg.now()).first<Row>()

export const anyDue = async (reg: Registry) => !!(await overdue(reg))

export async function runDue(reg: Registry, run: RunReader) {
  const v = await overdue(reg)
  if (v) await refresh(reg, v, run)
}

async function one(reg: Registry, id: string) {
  const v = await reg.db.prepare('SELECT * FROM views WHERE id = ?').bind(id).first<Row>()
  if (!v) throw new HttpError(404, 'not_found')
  return v
}

async function input(req: Request) {
  const b = await body(req, 64 * 1024)
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  const args = JSON.stringify(b.args)
  if (!name || name.length > 60 || typeof b.args !== 'object' || b.args === null || Array.isArray(b.args) || args.length > MAX_ARGS || !EVERY.includes(b.every as number)) throw new HttpError(400, 'invalid_input')
  return { b, name, args, every: b.every as number }
}

const ID = '([A-Za-z0-9_-]{12})'

export const viewReads: Read[] = [
  { path: /^views$/, run: async (reg) => {
    const { results } = await reg.db.prepare('SELECT id, name, connection, tool, every, tried_at, ok_at, error FROM views ORDER BY name').all<Omit<Row, 'args' | 'result'>>()
    // One missed run is normal when several are due, so old means more than two.
    return { max: MAX_VIEWS, views: results.map((v) => ({ ...v, stale: !!v.ok_at && (!!v.error || (v.every > 0 && reg.now() - v.ok_at > v.every * 2 + 600)) })) }
  } },
  { path: new RegExp(`^views/${ID}$`), run: async (reg, [id]) => {
    const v = await one(reg, id)
    return { args: JSON.parse(await open(reg, id, 'args', v.args)), result: v.result && JSON.parse(await open(reg, id, 'result', v.result)) }
  } },
]

export const viewWrites = (run: RunReader): Write[] => [
  { method: 'POST', path: /^views$/, own: true, run: async (reg, _, req) => {
    const { b, name, args, every } = await input(req)
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM views').first<{ n: number }>()
    if (n!.n >= MAX_VIEWS) throw new HttpError(409, 'too_many_views')
    const t = await reg.db.prepare('SELECT connection, name FROM tools WHERE connection = ? AND name = ?').bind(String(b.connection), String(b.tool)).first<{ connection: string; name: string }>()
    if (!t) throw new HttpError(404, 'not_found')
    const id = token(9)
    const sealed = await close(reg, id, 'args', args)
    await record(reg.db, reg.now(), 'owner', 'tools.view_saved', `${name}: ${t.connection}/${t.name}, every ${every} s`)
    await reg.db.prepare('INSERT INTO views (id, name, connection, tool, every, args, created_at) VALUES (?,?,?,?,?,?,?)').bind(id, name, t.connection, t.name, every, sealed, reg.now()).run()
    await refresh(reg, await one(reg, id), run)
    return json({ ok: true, id })
  } },
  { method: 'PUT', path: new RegExp(`^views/${ID}$`), own: true, run: async (reg, [id], req) => {
    const { name, args, every } = await input(req)
    const v = await one(reg, id)
    const same = await open(reg, id, 'args', v.args).then((old) => old === args, () => false)
    const sealed = same ? v.args : await close(reg, id, 'args', args)
    await record(reg.db, reg.now(), 'owner', 'tools.view_saved', `${name}: ${v.connection}/${v.tool}, every ${every} s`)
    // The old result answered another question.
    await reg.db.prepare(`UPDATE views SET name = ?, every = ?, args = ?${same ? '' : ", result = NULL, ok_at = 0, error = ''"} WHERE id = ?`).bind(name, every, sealed, id).run()
    if (!same) await refresh(reg, await one(reg, id), run)
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^views/${ID}/run$`), own: true, run: async (reg, [id]) => {
    await refresh(reg, await one(reg, id), run)
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^views/${ID}$`), own: true, run: async (reg, [id]) => {
    const v = await one(reg, id)
    await record(reg.db, reg.now(), 'owner', 'tools.view_removed', `${v.name}: ${v.connection}/${v.tool}`)
    await reg.db.prepare('DELETE FROM views WHERE id = ?').bind(id).run()
    return json({ ok: true })
  } },
]
