// The owner's boards and cards. Nothing here runs anything: a card is a record, and the rules
// for moving it are shared with the browser in web/src/kanban.ts.
import { record } from '../audit.ts'
import type { Item, Module, Read, Registry, Write } from '../registry.ts'
import { body, HttpError, json, token } from '../util.ts'
import { busy, faces, forgetRuns, pruneRuns, staleRuns, type Run, runReads, runWrites, shownRun } from '../runs.ts'
import { studioWrites } from '../studio.ts'
import { canMove, type CardMode, type CardStatus, MAX_LABELS, modes, startable, statuses } from '../../../web/src/kanban.ts'
import { parse, today } from './renewal.ts'
import type { Piece } from '../topology.ts'

const MAX_BOARDS = 30
const MAX_CARDS = 2000
const MAX_TEXT = 20_000
/** Titles for the command palette. */
const MAX_FOUND = 500
/** A branch name that the computer takes: never an option or a range. */
export const BRANCH = /^(?!.*(?:\.\.|@\{|\/\/))[A-Za-z0-9][A-Za-z0-9._/+@-]{0,199}(?<!\/|\.lock)$/
export const OWNER = 'owner'

const BOARD = '(b_[\\w-]{11})'
const CARD = '(c_[\\w-]{11})'

type Row = { id: string; board_id: string; parent_id: string | null; pos: number; title: string; status: CardStatus; mode: CardMode; machine: string; workspace: string; harness: string; model: string; effort: string; base: string; priority: number; due: string; labels: string; skills: string; interview: number; engine: string; branch: string; fallback: string; version: number; created_at: number; updated_at: number }
type Full = Row & { prompt: string; acceptance: string }
export const MAX_SKILLS = 5
const COLUMNS = 'id, board_id, parent_id, pos, title, status, mode, machine, workspace, harness, model, effort, base, priority, due, labels, skills, interview, engine, branch, fallback, version, created_at, updated_at'

export type Actor = string // 'owner', or 'agent:<id>'

const invalid = () => new HttpError(400, 'invalid_input')
const bytes = 128 * 1024

function text(v: unknown, max: number, required = false): string {
  if (typeof v !== 'string') throw invalid()
  const s = v.trim()
  if (s.length > max || (required && !s)) throw invalid()
  return s
}
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T => {
  if (!all.includes(v as T)) throw invalid()
  return v as T
}
const versionOf = (v: unknown) => {
  if (!Number.isInteger(v)) throw invalid()
  return v as number
}

/** Each field of a card that can be edited, checked and in the form the database keeps. */
const fields: Record<string, (v: unknown) => string | number> = {
  title: (v) => text(v, 200, true),
  prompt: (v) => text(v, MAX_TEXT),
  acceptance: (v) => text(v, MAX_TEXT),
  mode: (v) => oneOf(v, modes),
  // Checked again against what the computer offers when a run starts.
  machine: (v) => text(v, 40),
  workspace: (v) => text(v, 40),
  harness: (v) => text(v, 40),
  model: (v) => text(v, 100),
  effort: (v) => text(v, 10),
  base: (v) => { const b = text(v, 200); if (b && !BRANCH.test(b)) throw invalid(); return b },
  engine: (v) => { const e = text(v, 10); if (e && e !== 'herdr') throw invalid(); return e },
  branch: (v) => { const b = text(v, 200); if (b && !BRANCH.test(b)) throw invalid(); return b },
  fallback: (v) => { const f = text(v, 101); if (f && !/^[a-z0-9-]{1,40}(:[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,59})?$/.test(f)) throw invalid(); return f },
  priority: (v) => { if (![0, 1, 2, 3].includes(v as number)) throw invalid(); return v as number },
  due: (v) => { const d = text(v, 10); if (d && parse(d) === null) throw invalid(); return d },
  skills: (v) => {
    if (!Array.isArray(v) || v.length > MAX_SKILLS || !v.every((s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(s))) throw invalid()
    return JSON.stringify([...new Set(v as string[])])
  },
  interview: (v) => { if (typeof v !== 'boolean') throw invalid(); return v ? 1 : 0 },
  labels: (v) => {
    if (!Array.isArray(v)) throw invalid()
    const all = [...new Set(v.map((l) => text(l, 30, true)))]
    if (all.length > MAX_LABELS) throw invalid()
    return JSON.stringify(all)
  },
}
/** An agent may say where a card should run: nothing starts until the owner says yes, and sees it
 *  then. The words that go along with the task stay the owner's. */
const TARGET = new Set(['skills', 'interview'])
const given = (b: Record<string, unknown>, actor: Actor) => Object.entries(fields).filter(([k]) => b[k] !== undefined && (actor === OWNER || !TARGET.has(k))).map(([k, check]) => [k, check(b[k])] as const)

export const board = async (reg: Registry, id: string) => {
  const b = await reg.db.prepare('SELECT id, name, emoji, agents, archived_at FROM boards WHERE id = ?').bind(id).first<{ id: string; name: string; emoji: string; agents: Access; archived_at: number }>()
  if (!b) throw new HttpError(404, 'not_found')
  return b
}
export const card = async (reg: Registry, id: string) => {
  const c = await reg.db.prepare(`SELECT ${COLUMNS}, prompt, acceptance FROM cards WHERE id = ?`).bind(id).first<Full>()
  if (!c) throw new HttpError(404, 'not_found')
  return c
}
export const shown = <T extends Row>({ pos: _, labels, skills, interview, ...c }: T) => ({ ...c, interview: !!interview, labels: JSON.parse(labels) as string[], skills: JSON.parse(skills) as string[] })

/** Runs right after an UPDATE in the same batch and writes nothing when that changed no row. */
const eventIfChanged = (reg: Registry, actor: Actor, id: string, kind: string, data: string, ...args: unknown[]) =>
  reg.db.prepare(`INSERT INTO card_events (card_id, actor, kind, data, at) SELECT ?, ?, ?, ${data}, ? WHERE changes() > 0`).bind(id, actor, kind, ...args, reg.now())

const OPEN_NEEDS = "EXISTS (SELECT 1 FROM card_deps d JOIN cards n ON n.id = d.needs_id WHERE d.card_id = cards.id AND n.status <> 'done')"
const HELD = `CASE WHEN ${OPEN_NEEDS} THEN 'blocked' ELSE 'todo' END`

/** Holds back or releases cards after something they need has changed. Only To do and Blocked follow their needs. */
const recheck = (reg: Registry, ids: string[]) => {
  const where = `id IN (SELECT value FROM json_each(?)) AND status IN ('todo', 'blocked') AND status <> ${HELD}`
  const list = JSON.stringify(ids)
  return [
    reg.db.prepare(`INSERT INTO card_events (card_id, actor, kind, data, at) SELECT id, 'orbit', 'moved', json_object('from', status, 'to', ${HELD}), ? FROM cards WHERE ${where}`).bind(reg.now(), list),
    reg.db.prepare(`UPDATE cards SET status = ${HELD}, version = version + 1, updated_at = ? WHERE ${where}`).bind(reg.now(), list),
  ]
}
const dependents = async (reg: Registry, id: string) =>
  (await reg.db.prepare('SELECT card_id AS id FROM card_deps WHERE needs_id = ?').bind(id).all<{ id: string }>()).results.map((r) => r.id)

/** The position in front of `before`, or at the end of the column. */
async function position(reg: Registry, c: Row, status: CardStatus, before: string | null, retry = true): Promise<number> {
  const at = before && (await reg.db.prepare('SELECT pos FROM cards WHERE id = ? AND board_id = ? AND status = ?').bind(before, c.board_id, status).first<{ pos: number }>())
  // A card that has left the column in the meantime is no place to put this one: it goes to the end.
  const { pos } = (await reg.db.prepare(`SELECT MAX(pos) AS pos FROM cards WHERE board_id = ? AND status = ? AND id <> ?${at ? ' AND pos < ?' : ''}`)
    .bind(c.board_id, status, c.id, ...(at ? [at.pos] : [])).first<{ pos: number | null }>())!
  if (!at) return (pos ?? 0) + 1
  const low = pos ?? at.pos - 2
  const middle = (low + at.pos) / 2
  if (at.pos - low > 1e-6 || !retry) return middle
  // Many moves to the same spot use up the space between two numbers, so the column is numbered again.
  await reg.db.prepare('UPDATE cards SET pos = o.n FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY pos, id) AS n FROM cards WHERE board_id = ?1 AND status = ?2) AS o WHERE cards.id = o.id').bind(c.board_id, status).run()
  return position(reg, c, status, before, false)
}

const reads: Read[] = [
  ...runReads,
  { path: new RegExp(`^boards/${BOARD}$`), run: async (reg, [id]) => {
    const b = await board(reg, id)
    const [cards, deps, comments, held] = await reg.db.batch([
      reg.db.prepare(`SELECT ${COLUMNS} FROM cards WHERE board_id = ? ORDER BY pos, id`).bind(id),
      reg.db.prepare('SELECT d.card_id, d.needs_id FROM card_deps d JOIN cards c ON c.id = d.card_id WHERE c.board_id = ?').bind(id),
      reg.db.prepare('SELECT m.card_id AS id, COUNT(*) AS n FROM card_comments m JOIN cards c ON c.id = m.card_id WHERE c.board_id = ? GROUP BY m.card_id').bind(id),
      reg.db.prepare("SELECT r.card_id AS id FROM runs r JOIN cards c ON c.id = r.card_id WHERE c.board_id = ? AND r.state = 'queued' AND r.waiting = 1").bind(id),
    ])
    const runs = await faces(reg, id)
    const waiting = new Set((held.results as { id: string }[]).map((r) => r.id))
    const needs = Map.groupBy(deps.results as { card_id: string; needs_id: string }[], (d) => d.card_id)
    const talk = new Map((comments.results as { id: string; n: number }[]).map((r) => [r.id, r.n]))
    return { board: b, cards: (cards.results as Row[]).map((c) => ({ ...shown(c), needs: (needs.get(c.id) ?? []).map((d) => d.needs_id), comments: talk.get(c.id) ?? 0, waiting: waiting.has(c.id), run: runs.get(c.id) ?? null })) }
  } },
  { path: new RegExp(`^cards/${CARD}$`), run: async (reg, [id]) => {
    const c = await card(reg, id)
    const [needs, comments, events] = await reg.db.batch([
      reg.db.prepare('SELECT needs_id FROM card_deps WHERE card_id = ?').bind(id),
      reg.db.prepare('SELECT id, author, body, at FROM (SELECT * FROM card_comments WHERE card_id = ? ORDER BY id DESC LIMIT 200) ORDER BY id').bind(id),
      reg.db.prepare('SELECT id, actor, kind, data, at FROM card_events WHERE card_id = ? ORDER BY id DESC LIMIT 100').bind(id),
    ])
    return {
      ...shown(c), needs: (needs.results as { needs_id: string }[]).map((d) => d.needs_id), comments: comments.results,
      files: (await reg.db.prepare('SELECT id, name, size FROM card_files WHERE card_id = ? ORDER BY id').bind(id).all()).results,
      runs: (await reg.db.prepare('SELECT * FROM runs WHERE card_id = ? ORDER BY created_at DESC, started_at DESC LIMIT 10').bind(id).all<Run>()).results.map(shownRun),
      events: (events.results as { data: string }[]).map((e) => ({ ...e, data: JSON.parse(e.data) })),
      flow: await reg.db.prepare('SELECT state FROM flows WHERE card_id = ?').bind(id).first<{ state: string }>(),
      parts: (await reg.db.prepare('SELECT c.id, c.title, c.status, t.joined FROM flow_tasks t JOIN cards c ON c.id = t.card_id WHERE t.flow = ? ORDER BY c.pos, c.id').bind(id).all()).results,
    }
  } },
  { path: /^find$/, run: async (reg) => ({
    cards: (await reg.db.prepare(`SELECT c.id, c.title, c.board_id, b.name AS board FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.archived_at = 0 AND c.status <> 'done' ORDER BY c.updated_at DESC LIMIT ${MAX_FOUND}`).all()).results,
  }) },
]

export const access = ['none', 'read', 'write'] as const
export type Access = (typeof access)[number]
const boardInput = (b: Record<string, unknown>) => ({ name: text(b.name, 60, true), emoji: text(b.emoji ?? '', 16) })
const id = (kind: 'b' | 'c') => `${kind}_${token(8)}`

// What the page and the tools of agents both do. `actor` goes into the history of a card.

export async function createBoard(reg: Registry, input: Record<string, unknown>) {
  const b = boardInput(input), key = id('b')
  const r = await reg.db.prepare('INSERT INTO boards (id, name, emoji, created_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM boards) < ?').bind(key, b.name, b.emoji, reg.now(), MAX_BOARDS).run()
  if (!r.meta.changes) throw new HttpError(409, 'too_many_boards')
  return key
}

export async function saveBoard(reg: Registry, key: string, input: Record<string, unknown>) {
  const old = await board(reg, key)
  const { name, emoji } = boardInput({ name: old.name, emoji: old.emoji, ...input })
  const archived = input.archived === undefined ? !!old.archived_at : input.archived
  if (typeof archived !== 'boolean') throw invalid()
  await reg.db.prepare('UPDATE boards SET name = ?, emoji = ?, archived_at = CASE WHEN ? THEN MAX(archived_at, ?) ELSE 0 END WHERE id = ?').bind(name, emoji, archived ? 1 : 0, reg.now(), key).run()
}

export async function createCard(reg: Registry, actor: Actor, key: string, b: Record<string, unknown>) {
  const status = oneOf(b.status, startable)
  const values = Object.fromEntries(given(b, actor))
  if (!values.title) throw invalid()
  if ((await board(reg, key)).archived_at) throw new HttpError(409, 'board_archived')
  const parent = b.parent === undefined ? null : text(b.parent, 20, true)
  if (parent && (await card(reg, parent)).board_id !== key) throw invalid()
  const c = id('c'), now = reg.now()
  const [r] = await reg.db.batch([
    reg.db.prepare(`INSERT INTO cards (id, board_id, parent_id, pos, title, prompt, acceptance, status, mode, priority, due, labels, created_at, updated_at, machine, workspace, harness, model, effort, skills, interview, base, engine, branch, fallback)
      SELECT ?1, ?2, ?3, (SELECT COALESCE(MAX(pos), 0) + 1 FROM cards WHERE board_id = ?2 AND status = ?4), ?5, ?6, ?7, ?4, ?8, ?9, ?10, ?11, ?12, ?12, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24
      WHERE (SELECT COUNT(*) FROM cards WHERE board_id = ?2) < ?13`)
      .bind(c, key, parent, status, values.title, values.prompt ?? '', values.acceptance ?? '', values.mode ?? 'tracker', values.priority ?? 0, values.due ?? '', values.labels ?? '[]', now, MAX_CARDS, values.machine ?? '', values.workspace ?? '', values.harness ?? '', values.model ?? '', values.effort ?? '', values.skills ?? '[]', values.interview ?? 0, values.base ?? '', values.engine ?? '', values.branch ?? '', values.fallback ?? ''),
    eventIfChanged(reg, actor, c, 'created', "json_object('to', ?)", status),
  ])
  if (!r.meta.changes) throw new HttpError(409, 'too_many_cards')
  return c
}

export async function editCard(reg: Registry, actor: Actor, key: string, b: Record<string, unknown>) {
  const version = versionOf(b.version)
  const before = await card(reg, key) as unknown as Record<string, unknown>
  const next = given(b, actor).filter(([k, v]) => before[k] !== v)
  if (!next.length) return
  const [r] = await reg.db.batch([
    reg.db.prepare(`UPDATE cards SET ${next.map(([k]) => `${k} = ?`).join(', ')}, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`).bind(...next.map(([, v]) => v), reg.now(), key, version),
    eventIfChanged(reg, actor, key, 'edited', "json_object('fields', json(?))", JSON.stringify(next.map(([k]) => k))),
  ])
  if (!r.meta.changes) throw new HttpError(409, 'card_changed')
}

/** Returns where the card ended up: one that still needs another is held in Blocked. */
export async function moveCard(reg: Registry, actor: Actor, key: string, b: Record<string, unknown>): Promise<CardStatus> {
  const to = oneOf(b.status, statuses), version = versionOf(b.version)
  const before = b.before === null || b.before === undefined ? null : text(b.before, 20, true)
  const c = await card(reg, key)
  if (!canMove(c.mode, c.status, to)) throw new HttpError(409, 'move_not_allowed')
  // While a harness works on it, the card stays where the run put it. Stopping comes first.
  if (to !== c.status && (await busy(reg, key))) throw new HttpError(409, 'card_running')
  if (before === key) return c.status
  const pos = await position(reg, c, to, before)
  // What a card needs is checked inside the write, so it cannot slip past a change made at the same time.
  const target = to === 'todo' || to === 'in_progress' ? `CASE WHEN ${OPEN_NEEDS} THEN 'blocked' ELSE ? END` : '?'
  const [r, , now] = await reg.db.batch<{ status: CardStatus }>([
    reg.db.prepare(`UPDATE cards SET status = ${target}, pos = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`).bind(to, pos, reg.now(), key, version),
    // A new place in the same column is no history.
    reg.db.prepare(`INSERT INTO card_events (card_id, actor, kind, data, at) SELECT id, ?, 'moved', json_object('from', ?, 'to', status), ? FROM cards WHERE id = ? AND status <> ? AND changes() > 0`)
      .bind(actor, c.status, reg.now(), key, c.status),
    reg.db.prepare('SELECT status FROM cards WHERE id = ?').bind(key),
    ...recheck(reg, await dependents(reg, key)),
  ])
  if (!r.meta.changes) throw new HttpError(409, 'card_changed')
  return now.results[0].status
}

export async function removeCard(reg: Registry, actor: Actor, key: string) {
  const c = await card(reg, key)
  const waiting = await dependents(reg, key)
  await record(reg.db, reg.now(), actor, 'kanban.card.delete', c.title)
  await forgetRuns(reg, 'r.card_id = ?', key)
  await reg.db.batch([reg.db.prepare('DELETE FROM cards WHERE id = ?').bind(key), ...recheck(reg, waiting)])
}

export async function addNeed(reg: Registry, actor: Actor, key: string, need: string) {
  const [c, n] = [await card(reg, key), await card(reg, need)]
  if (c.board_id !== n.board_id) throw invalid()
  if (await reg.db.prepare('SELECT 1 FROM card_deps WHERE card_id = ? AND needs_id = ?').bind(key, need).first()) return
  const [r] = await reg.db.batch([
    // Refused when `need` already waits for this card, directly or through others.
    reg.db.prepare(`WITH RECURSIVE up(id) AS (SELECT ?2 UNION SELECT d.needs_id FROM card_deps d JOIN up ON d.card_id = up.id)
      INSERT INTO card_deps SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM up WHERE id = ?1)`).bind(key, need),
    eventIfChanged(reg, actor, key, 'need_added', "json_object('title', ?)", n.title),
    ...recheck(reg, [key]),
  ])
  if (!r.meta.changes) throw new HttpError(409, 'card_cycle')
}

export async function removeNeed(reg: Registry, actor: Actor, key: string, need: string) {
  const n = await card(reg, need)
  const [r] = await reg.db.batch([
    reg.db.prepare('DELETE FROM card_deps WHERE card_id = ? AND needs_id = ?').bind(key, need),
    eventIfChanged(reg, actor, key, 'need_removed', "json_object('title', ?)", n.title),
    ...recheck(reg, [key]),
  ])
  if (!r.meta.changes) throw new HttpError(404, 'not_found')
}

export async function addComment(reg: Registry, actor: Actor, key: string, said: unknown) {
  const words = text(said, MAX_TEXT, true)
  await card(reg, key)
  await reg.db.prepare('INSERT INTO card_comments (card_id, author, body, at) VALUES (?,?,?,?)').bind(key, actor, words, reg.now()).run()
}

// `own`: there is nothing to fetch after a write.
const ok = () => json({ ok: true })
const writes: Write[] = [
  ...studioWrites,
  ...runWrites,
  { method: 'POST', path: /^boards$/, own: true, run: async (reg, _, req) => json({ id: await createBoard(reg, await body(req)) }) },
  { method: 'PUT', path: new RegExp(`^boards/${BOARD}$`), own: true, run: async (reg, [key], req) => {
    const b = await body(req)
    if (typeof b.archived !== 'boolean') throw invalid()
    // Only the owner, here, decides what agents may do with a board.
    const agents = b.agents === undefined ? null : oneOf(b.agents, access)
    await saveBoard(reg, key, b)
    if (agents) await reg.db.prepare('UPDATE boards SET agents = ? WHERE id = ?').bind(agents, key).run()
    return ok()
  } },
  // This takes every card along, so an open screen is not enough. Archiving is the way back.
  { method: 'DELETE', path: new RegExp(`^boards/${BOARD}$`), own: true, lock: 'kanban.board_delete', fresh: true, run: async (reg, [key]) => {
    const b = await board(reg, key)
    await record(reg.db, reg.now(), OWNER, 'kanban.board.delete', b.name)
    await forgetRuns(reg, 'r.card_id IN (SELECT id FROM cards WHERE board_id = ?)', key)
    await reg.db.prepare('DELETE FROM boards WHERE id = ?').bind(key).run()
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^boards/${BOARD}/cards$`), own: true, run: async (reg, [key], req) => json({ id: await createCard(reg, OWNER, key, await body(req, bytes)) }) },
  { method: 'PATCH', path: new RegExp(`^cards/${CARD}$`), own: true, run: async (reg, [key], req) => { await editCard(reg, OWNER, key, await body(req, bytes)); return ok() } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/move$`), own: true, run: async (reg, [key], req) => json({ ok: true, status: await moveCard(reg, OWNER, key, await body(req)) }) },
  { method: 'DELETE', path: new RegExp(`^cards/${CARD}$`), own: true, run: async (reg, [key]) => { await removeCard(reg, OWNER, key); return ok() } },
  { method: 'PUT', path: new RegExp(`^cards/${CARD}/needs/${CARD}$`), own: true, run: async (reg, [key, need]) => { await addNeed(reg, OWNER, key, need); return ok() } },
  { method: 'DELETE', path: new RegExp(`^cards/${CARD}/needs/${CARD}$`), own: true, run: async (reg, [key, need]) => { await removeNeed(reg, OWNER, key, need); return ok() } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/comments$`), own: true, run: async (reg, [key], req) => { await addComment(reg, OWNER, key, (await body(req, bytes)).body); return ok() } },
]

const DUE = "FROM cards c JOIN boards b ON b.id = c.board_id WHERE b.archived_at = 0 AND c.status <> 'done'"

/** Cards run on the computers with Orbit Link. */
async function topology(reg: Registry): Promise<Piece> {
  const { results } = await reg.db.prepare('SELECT DISTINCT r.machine FROM runs r JOIN machines m ON m.id = r.machine WHERE m.enabled = 1').all<{ machine: string }>()
  return { edges: results.map((r) => ({ from: 'module:kanban', to: `machine:${r.machine}`, kind: 'depends' })) }
}

export const kanban: Module = {
  topology,
  id: 'kanban',
  category: 'agents',
  // Dates come closer without anybody touching a card, so they are looked at once an hour.
  sources: () => [{
    name: 'kanban', interval: 3600, cost: 0, staleAfter: 3 * 3600, optional: true,
    due: async (reg) => !!(await reg.db.prepare(`SELECT 1 ${DUE} AND c.due <> '' LIMIT 1`).first()) || staleRuns(reg),
    fetch: async (reg) => {
      await pruneRuns(reg)
      return { payload: null, at: reg.now() }
    },
  }],
  read: async (reg) => ({
    boards: (await reg.db.prepare(`SELECT b.id, b.name, b.emoji, b.agents, b.archived_at, COUNT(c.id) AS cards, COUNT(CASE WHEN c.status <> 'done' THEN 1 END) AS open
      FROM boards b LEFT JOIN cards c ON c.board_id = b.id GROUP BY b.id ORDER BY b.archived_at > 0, b.created_at, b.id`).all()).results,
  }),
  reads,
  writes,
  // Boards live in Orbit, so an item leaves when the card is done, moved to another day or deleted.
  settled: async () => 'ok',
  attention: async (reg) => {
    const day = today(reg.now()), t = parse(day)!
    const { results } = await reg.db.prepare(`SELECT c.id, c.title, c.due ${DUE} AND c.due <> '' AND c.due <= ? ORDER BY c.due LIMIT 50`).bind(day).all<{ id: string; title: string; due: string }>()
    return results.map((c): Item => ({
      key: `kanban:${c.id}:${c.due}`, module: 'kanban', severity: 'warn', code: c.due < day ? 'kanban_overdue' : 'kanban_today',
      params: { name: c.title, count: Math.round((t - parse(c.due)!) / 86_400_000), due: c.due },
    }))
  },
}
