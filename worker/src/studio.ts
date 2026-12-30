// A one-way copy of boards from Switchyard Studio through its own API. The address and the token
// come with every request and are never stored. Running it again adds what is missing and leaves
// what is already here, so nothing done in Orbit is overwritten. Office work is left out.
import { record } from './audit.ts'
import { publicUrl } from './modules/apps.ts'
import type { Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'
import { statuses } from '../../web/src/kanban.ts'

/** Office work stays out of Orbit: whatever names the company or its products is not copied. */
const OFFICE = /fast-?8|gadjian|hadirr|baktiku/i
const office = (...parts: unknown[]) => parts.some((p) => OFFICE.test(typeof p === 'string' ? p : JSON.stringify(p ?? '')))
const MAX_ANSWER = 4 * 1024 * 1024
/** A Worker may only make a limited number of requests at once, so comments come in steps. */
const STEP = 20

type Board = { id: string; name: string; emoji?: string }
type Task = { id: string; parent_id?: string; title: string; prompt?: string; acceptance?: string; status: string; execution_mode?: string; executor?: string; model?: string; workspace?: string; paths?: string[]; blocked_by?: string[]; created_at?: number; updated_at?: number }
type Comment = { author?: string; body?: string; created_at?: number }

/** The same id of Studio always gives the same id here. */
const mine = (kind: 'b' | 'c', id: string) => `${kind}_${Buffer.from(sha256(`studio:${id}`), 'hex').toString('base64url').slice(0, 11)}`
const cut = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const list = <T>(v: unknown) => {
  if (!Array.isArray(v)) throw new HttpError(502, 'studio_unclear')
  return v.filter((x): x is T => !!x && typeof x === 'object')
}

async function source(req: Request) {
  const b = await body(req)
  const url = publicUrl(cut(b.url, 300))
  const token = cut(b.token, 300)
  if (!url || !/^[\x21-\x7e]{8,300}$/.test(token)) throw new HttpError(400, 'invalid_input')
  return { b, url: url.replace(/\/(mcp|api(\/v1)?)?\/?$/, ''), token }
}

async function get(reg: Registry, s: { url: string; token: string }, path: string): Promise<unknown> {
  let res: Response
  try {
    // No redirect is followed: the token goes to the address the owner typed and nowhere else.
    res = await reg.deps.fetch(`${s.url}/api/v1/${path}`, { headers: { Authorization: `Bearer ${s.token}`, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(10_000) })
  } catch {
    throw new HttpError(502, 'studio_unreachable')
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(502, 'studio_token')
  if (res.status !== 200) throw new HttpError(502, 'studio_unreachable')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const c of res.body ?? []) {
    if ((size += (c as Uint8Array).byteLength) > MAX_ANSWER) throw new HttpError(502, 'studio_too_large')
    chunks.push(c as Uint8Array)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(502, 'studio_unclear')
  }
}

const boardsOf = async (reg: Registry, s: { url: string; token: string }) => list<Board>(await get(reg, s, 'boards')).slice(0, 30)
const tasksOf = async (reg: Registry, s: { url: string; token: string }, id: string) =>
  list<Task>(await get(reg, s, `boards/${encodeURIComponent(id)}/tasks`)).filter((t) => typeof t.id === 'string' && cut(t.title, 200))
const personal = (t: Task) => !office(t.title, t.prompt, t.acceptance, t.workspace, t.paths)

async function chosen(reg: Registry, s: { url: string; token: string }, id: unknown) {
  const board = (await boardsOf(reg, s)).find((b) => b.id === id)
  if (!board || office(board.name)) throw new HttpError(404, 'not_found')
  return { board, tasks: (await tasksOf(reg, s, board.id)).filter(personal) }
}

export const studioWrites: Write[] = [
  { method: 'POST', path: /^studio\/preview$/, own: true, lock: 'tools.studio', fresh: true, run: async (reg, _, req) => {
    const s = await source(req)
    const all = await boardsOf(reg, s)
    const boards = []
    for (const b of all.filter((x) => !office(x.name))) {
      const tasks = await tasksOf(reg, s, b.id)
      const own = tasks.filter(personal)
      const here = (await reg.db.prepare('SELECT COUNT(*) AS n FROM cards WHERE board_id = ?').bind(mine('b', b.id)).first<{ n: number }>())!.n
      boards.push({ id: b.id, name: cut(b.name, 60), cards: own.length, left_out: tasks.length - own.length, here })
    }
    return json({ boards, office: all.length - boards.length })
  } },
  { method: 'POST', path: /^studio\/import$/, own: true, lock: 'tools.studio', fresh: true, run: async (reg, _, req) => {
    const s = await source(req)
    const { board, tasks: found } = await chosen(reg, s, s.b.board)
    const tasks = found.sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(0, 2000)
    const key = mine('b', board.id), now = reg.now()
    const name = cut(board.name, 60) || 'Studio'
    await record(reg.db, now, 'owner', 'kanban.import', name)
    await reg.db.prepare('INSERT INTO boards (id, name, emoji, created_at) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(key, name, cut(board.emoji, 16), now).run()
    const known = new Set(tasks.map((t) => t.id))
    const at = (n: number | undefined) => (Number.isInteger(n) && n! > 0 ? n! : now)
    const rows = tasks.map((t, i) => {
      const mode = t.execution_mode === 'tracker' ? 'tracker' : 'managed'
      let status = (statuses as readonly string[]).includes(t.status) ? t.status : 'backlog'
      // Nothing runs it here, so a card that was running waits to be started again.
      if (mode === 'managed' && status === 'in_progress') status = 'todo'
      return { id: mine('c', t.id), pos: i + 1, title: cut(t.title, 200), prompt: cut(t.prompt, 20_000), acceptance: cut(t.acceptance, 20_000), status, mode, harness: cut(t.executor, 40), model: cut(t.model, 100), created: at(t.created_at), updated: at(t.updated_at) }
    })
    const parts = <T>(all: T[]) => Array.from({ length: Math.ceil(all.length / 100) }, (_, i) => JSON.stringify(all.slice(i * 100, i * 100 + 100)))
    const col = (k: string) => `json_extract(value, '$.${k}')`
    let added = 0
    for (const part of parts(rows)) {
      const r = await reg.db.prepare(`INSERT INTO cards (id, board_id, pos, title, prompt, acceptance, status, mode, harness, model, created_at, updated_at)
        SELECT ${col('id')}, ?1, ${col('pos')}, ${col('title')}, ${col('prompt')}, ${col('acceptance')}, ${col('status')}, ${col('mode')}, ${col('harness')}, ${col('model')}, ${col('created')}, ${col('updated')} FROM json_each(?2) WHERE true ON CONFLICT(id) DO NOTHING`).bind(key, part).run()
      added += r.meta.changes
      await reg.db.prepare(`INSERT INTO card_events (card_id, actor, kind, data, at) SELECT c.id, 'import', 'created', json_object('to', c.status), ?1 FROM json_each(?2) j JOIN cards c ON c.id = json_extract(j.value, '$.id')
        WHERE NOT EXISTS (SELECT 1 FROM card_events e WHERE e.card_id = c.id)`).bind(now, part).run()
    }
    const parents = tasks.filter((t) => t.parent_id && known.has(t.parent_id) && t.parent_id !== t.id).map((t) => ({ card: mine('c', t.id), parent: mine('c', t.parent_id!) }))
    const needs = tasks.flatMap((t) => (Array.isArray(t.blocked_by) ? t.blocked_by : []).filter((n) => known.has(n) && n !== t.id).map((n) => ({ card: mine('c', t.id), needs: mine('c', n) })))
    for (const part of parts(parents)) await reg.db.prepare("UPDATE cards SET parent_id = j.value ->> 'parent' FROM json_each(?) AS j WHERE cards.id = j.value ->> 'card' AND cards.parent_id IS NULL").bind(part).run()
    for (const part of parts(needs)) await reg.db.prepare("INSERT OR IGNORE INTO card_deps SELECT value ->> 'card', value ->> 'needs' FROM json_each(?) WHERE value ->> 'card' IN (SELECT id FROM cards) AND value ->> 'needs' IN (SELECT id FROM cards)").bind(part).run()
    return json({ board: key, added, total: tasks.length, needs: needs.length })
  } },
  // `from` counts tasks. The answer says where to go on, until it says null.
  { method: 'POST', path: /^studio\/comments$/, own: true, lock: 'tools.studio', fresh: true, run: async (reg, _, req) => {
    const s = await source(req)
    const from = Number.isInteger(s.b.from) && (s.b.from as number) >= 0 ? (s.b.from as number) : 0
    const { tasks: found } = await chosen(reg, s, s.b.board)
    const tasks = found.sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0)).slice(0, 2000)
    let added = 0
    for (const t of tasks.slice(from, from + STEP)) {
      const said = list<Comment>((await get(reg, s, `tasks/${encodeURIComponent(t.id)}/comments`)) ?? []).filter((c) => cut(c.body, 20_000) && !office(c.body)).slice(-200)
      if (!said.length) continue
      const r = await reg.db.prepare(`INSERT INTO card_comments (card_id, author, body, at) SELECT ?1, value ->> 'author', value ->> 'body', value ->> 'at' FROM json_each(?2) j
        WHERE EXISTS (SELECT 1 FROM cards WHERE id = ?1) AND NOT EXISTS (SELECT 1 FROM card_comments m WHERE m.card_id = ?1 AND m.author = j.value ->> 'author' AND m.body = j.value ->> 'body' AND m.at = j.value ->> 'at')`)
        .bind(mine('c', t.id), JSON.stringify(said.map((c) => ({ author: `studio:${cut(c.author, 40) || 'unknown'}`, body: cut(c.body, 20_000), at: Number.isInteger(c.created_at) ? c.created_at : 0 })))).run()
      added += r.meta.changes
    }
    return json({ added, next: from + STEP < tasks.length ? from + STEP : null, total: tasks.length })
  } },
]
