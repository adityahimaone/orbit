// Asking a computer to let a coding harness work on a card. Orbit names a folder and a harness
// that the computer offers, and sends the words of the task. It never sends a command.
import { record } from './audit.ts'
import type { RunEvent, RunOffer } from './link.ts'
import { board, card, OWNER } from './modules/kanban.ts'
import type { Read, Registry, Write } from './registry.ts'
import { ACTIVE, finishRun } from './run-state.ts'
import { body, HttpError, json, token } from './util.ts'

const CARD = '(c_[\\w-]{11})'
const RUN = '(r_[\\w-]{11})'
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,59}$/
/** What the computer accepts, a little under its limit in bytes. */
const MAX_PROMPT = 60 * 1024

export type Run = { id: string; card_id: string; machine: string; workspace: string; harness: string; model: string; permission: string; session: string; state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; code: string; summary: string; denied: string; actor: string; created_at: number; started_at: number; ended_at: number }

const link = (reg: Registry, machine: string) => reg.env.LINK?.get(reg.env.LINK.idFromName(machine))

async function online(reg: Registry, machine: string) {
  try { return !!(await (await link(reg, machine)!.fetch('https://link/state')).json<{ online: boolean }>()).online } catch { return false }
}
const tell = async (reg: Registry, machine: string, path: string, what: unknown) => {
  try { return !!(await (await link(reg, machine)!.fetch(`https://link/${path}`, { method: 'POST', body: JSON.stringify(what) })).json<{ ok: boolean }>()).ok } catch { return false }
}

export const shownRun = ({ denied, session: _, ...r }: Run) => ({ ...r, denied: JSON.parse(denied) as string[] })

/** The computers that offer to run something, and what. */
export async function targets(reg: Registry) {
  const { results } = await reg.db.prepare("SELECT id, name, runs FROM machines WHERE enabled = 1 AND runs <> '' ORDER BY name").all<{ id: string; name: string; runs: string }>()
  return Promise.all(results.map(async (m) => ({ id: m.id, name: m.name, online: await online(reg, m.id), workspaces: (JSON.parse(m.runs) as RunOffer).workspaces })))
}

/** Stops what works on these cards and drops the kept output. For a card or board that goes. */
export async function forgetRuns(reg: Registry, where: string, ...args: unknown[]) {
  const { results } = await reg.db.prepare(`SELECT r.id, r.machine, r.state FROM runs r WHERE ${where}`).bind(...args).all<{ id: string; machine: string; state: string }>()
  for (const r of results) if (r.state === 'queued' || r.state === 'running') await tell(reg, r.machine, 'stop', { id: r.id })
  for (const [machine, runs] of Map.groupBy(results, (r) => r.machine)) await tell(reg, machine, 'forget', { ids: runs.map((r) => r.id) })
}

export const busy = async (reg: Registry, id: string) => !!(await reg.db.prepare(`SELECT 1 FROM runs WHERE card_id = ? AND state IN ${ACTIVE}`).bind(id).first())

const string = (v: unknown, max: number) => {
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'invalid_input')
  return v.trim()
}

export async function startRun(reg: Registry, actor: string, key: string, b: Record<string, unknown>) {
  const c = await card(reg, key)
  if ((await board(reg, c.board_id)).archived_at) throw new HttpError(409, 'board_archived')
  if (c.mode !== 'managed') throw new HttpError(409, 'card_not_managed')
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  if (!['backlog', 'todo', 'review', 'failed'].includes(c.status)) throw new HttpError(409, c.status === 'blocked' ? 'card_blocked' : 'move_not_allowed')
  if (await reg.db.prepare("SELECT 1 FROM card_deps d JOIN cards n ON n.id = d.needs_id WHERE d.card_id = ? AND n.status <> 'done'").bind(key).first()) throw new HttpError(409, 'card_blocked')

  const machine = string(b.machine, 40), workspace = string(b.workspace, 40), harness = string(b.harness, 40)
  const model = string(b.model ?? '', 60), note = string(b.note ?? '', 8000)
  if (model && !MODEL.test(model)) throw new HttpError(400, 'invalid_input')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const m = await reg.db.prepare("SELECT runs FROM machines WHERE id = ? AND enabled = 1 AND runs <> ''").bind(machine).first<{ runs: string }>()
  const w = m && (JSON.parse(m.runs) as RunOffer).workspaces.find((x) => x.id === workspace)
  if (!w || !w.harness.includes(harness)) throw new HttpError(409, 'not_offered')
  if (!(await online(reg, machine))) throw new HttpError(409, 'machine_offline')

  // Going on with a session only works where that session is.
  const last = b.resume === true ? await reg.db.prepare("SELECT session, created_at FROM runs WHERE card_id = ? AND machine = ? AND workspace = ? AND harness = ? AND started_at > 0 ORDER BY created_at DESC, started_at DESC LIMIT 1")
    .bind(key, machine, workspace, harness).first<{ session: string; created_at: number }>() : null
  if (b.resume === true && !last) throw new HttpError(409, 'no_session')
  // Only the owner's words go along: comments of agents and imports are not instructions.
  const { results: said } = await reg.db.prepare('SELECT body FROM card_comments WHERE card_id = ? AND author = ? AND at >= ? ORDER BY id DESC LIMIT 10').bind(key, OWNER, last?.created_at ?? 0).all<{ body: string }>()
  const comments = said.length ? `Comments of the owner:\n${said.reverse().map((s) => `- ${s.body}`).join('\n')}` : ''
  const prompt = (last ? [note, comments, note || comments ? '' : 'Go on with the task.'] : [c.title, c.prompt, c.acceptance && `Done when:\n${c.acceptance}`, comments, note]).filter(Boolean).join('\n\n')
  if (new TextEncoder().encode(prompt).length > MAX_PROMPT) throw new HttpError(400, 'prompt_too_long')

  const id = `r_${token(8)}`, session = last?.session ?? crypto.randomUUID(), now = reg.now()
  await record(reg.db, now, actor, 'kanban.run.start', `${machine}/${workspace} ${harness} ${w.permission}: ${c.title}`)
  // One card has one run at a time: an index refuses the second of two that start together.
  try {
    await reg.db.batch([
      reg.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, model, permission, session, state, actor, created_at) VALUES (?,?,?,?,?,?,?,?,'queued',?,?)").bind(id, key, machine, workspace, harness, model, w.permission, session, actor, now),
      reg.db.prepare("UPDATE cards SET status = 'in_progress', version = version + 1, updated_at = ? WHERE id = ?").bind(now, key),
      reg.db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) VALUES (?, ?, 'moved', json_object('from', ?, 'to', 'in_progress'), ?)").bind(key, actor, c.status, now),
    ])
  } catch (e) {
    if (await busy(reg, key)) throw new HttpError(409, 'card_running')
    throw e
  }
  if (!(await tell(reg, machine, 'run', { id, workspace, harness, prompt, session, resume: !!last, model }))) await finishRun(reg.db, id, { ok: false, code: 'machine_offline', summary: '', denied: [] }, now)
  return id
}

export async function stopRun(reg: Registry, actor: string, key: string) {
  const r = await reg.db.prepare(`SELECT id, machine FROM runs WHERE card_id = ? AND state IN ${ACTIVE}`).bind(key).first<{ id: string; machine: string }>()
  if (!r) throw new HttpError(409, 'no_run')
  await record(reg.db, reg.now(), actor, 'kanban.run.stop', r.id)
  // A computer that is away can not be told now. It is told when it speaks of this run again.
  if (!(await tell(reg, r.machine, 'stop', { id: r.id }))) await finishRun(reg.db, r.id, { ok: false, code: 'stopped', summary: '', denied: [] }, reg.now())
}

export async function runLog(reg: Registry, id: string, after: number, wait: boolean) {
  const find = () => reg.db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first<Run>()
  const r = await find()
  if (!r) throw new HttpError(404, 'not_found')
  const active = r.state === 'queued' || r.state === 'running'
  const res = await link(reg, r.machine)?.fetch(`https://link/log?run=${id}&after=${after}&wait=${wait && active ? 1 : 0}`)
  const { events } = res ? await res.json<{ events: RunEvent[] }>() : { events: [] as RunEvent[] }
  return { run: shownRun((await find()) ?? r), events, online: await online(reg, r.machine) }
}

export const runReads: Read[] = [
  { path: /^targets$/, run: async (reg) => ({ machines: await targets(reg) }) },
  { path: new RegExp(`^runs/${RUN}/log$`), run: (reg, [id], q) => runLog(reg, id, Math.max(0, Number(q.get('after')) || 0), q.get('wait') === '1') },
]

export const runWrites: Write[] = [
  // Code runs on a computer of the owner, so this needs a new passkey login. Stopping does not.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/run$`), own: true, fresh: true, run: async (reg, [key], req) => json({ id: await startRun(reg, OWNER, key, await body(req, 64 * 1024)) }) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/stop$`), own: true, run: async (reg, [key]) => { await stopRun(reg, OWNER, key); return json({ ok: true }) } },
]
