// Asking a computer to let a coding harness work on a card. Orbit names a folder and a harness
// that the computer offers, and sends the words of the task. It never sends a command.
import { keepRuns } from './events.ts'
import { record } from './audit.ts'
import { herdrSessions } from './herdr.ts'
import { caps, refusal, saveLimits, type Limits } from './harness-limits.ts'
import { readSkill } from './skills.ts'
import type { Harness, RunEvent, RunOffer, Usage } from './link.ts'
import { addComment, addNeed, board, BRANCH, card, createCard, MAX_SKILLS, moveCard, OWNER } from './modules/kanban.ts'
import type { Read, Registry, Write } from './registry.ts'
import { answered, ASK, ENOUGH, INTERVIEW, type Question } from './questions.ts'
import type { Progress } from './run-progress.ts'
import { extraOf, spawn } from './run-queue.ts'
import { ACTIVE, finishRun } from './run-state.ts'
import { body, HttpError, json, token } from './util.ts'

const CARD = '(c_[\\w-]{11})'
const RUN = '(r_[\\w-]{11})'
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,59}$/
/** What the computer accepts, a little under its limit in bytes. */
const MAX_PROMPT = 60 * 1024
const MAX_FILES = 5
/** All files of a card together. They travel to the computer in one message. */
const MAX_FILE_BYTES = 1024 * 1024
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$/

export type Run = { id: string; card_id: string; machine: string; workspace: string; harness: string; model: string; effort: string; permission: string; session: string; state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; code: string; summary: string; denied: string; actor: string; created_at: number; started_at: number; ended_at: number; branch: string; question: string; approved_at: number; prompt: string; resume: number; attempt: number; waiting: number; usage: string; pushed_at: number; compare: string; progress: string; base: string; extra: string }

const link = (reg: Registry, machine: string) => reg.env.LINK?.get(reg.env.LINK.idFromName(machine))

async function online(reg: Registry, machine: string) {
  try { return !!(await (await link(reg, machine)!.fetch('https://link/state')).json<{ online: boolean }>()).online } catch { return false }
}
const tell = async (reg: Registry, machine: string, path: string, what: unknown) => {
  try { return !!(await (await link(reg, machine)!.fetch(`https://link/${path}`, { method: 'POST', body: JSON.stringify(what) })).json<{ ok: boolean }>()).ok } catch { return false }
}

const progressed = (s: string) => (s ? (JSON.parse(s) as Progress) : {})

export const shownRun = ({ denied, usage, question, progress, session: _, prompt: __, resume: ___, extra, ...r }: Run) => ({ ...r, engine: extraOf(extra).engine ?? '', recheck: !!extraOf(extra).recheck, denied: JSON.parse(denied) as string[], usage: usage ? (JSON.parse(usage) as Usage) : null, question: question ? (JSON.parse(question) as Question) : null, progress: progressed(progress) })

type Prefs = { machine: string; workspace: string; harness: string; model: string; effort: string }
const workspacePrefs = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM workspace_prefs').all<Prefs>()).results

/** Every workspace a computer offers, and how much each was used lately. */
export async function workspaces(reg: Registry) {
  const { results: recent } = await reg.db.prepare('SELECT machine, workspace, COUNT(*) AS runs, MAX(created_at) AS last FROM runs WHERE created_at > ? GROUP BY machine, workspace').bind(reg.now() - COUNTED).all<{ machine: string; workspace: string; runs: number; last: number }>()
  return { machines: await targets(reg), recent }
}

async function savePrefs(reg: Registry, machine: string, workspace: string, b: Record<string, unknown>) {
  const harness = string(b.harness ?? '', 40), model = string(b.model ?? '', 60), effort = string(b.effort ?? '', 10)
  if ((model && !MODEL.test(model)) || (effort && !/^[a-z]{2,10}$/.test(effort))) throw new HttpError(400, 'invalid_input')
  const w = (await targets(reg)).find((x) => x.id === machine)?.workspaces.find((x) => x.id === workspace)
  if (!w || (harness && !w.harness.includes(harness))) throw new HttpError(409, 'not_offered')
  await reg.db.prepare('INSERT INTO workspace_prefs VALUES (?,?,?,?,?) ON CONFLICT(machine, workspace) DO UPDATE SET harness = excluded.harness, model = excluded.model, effort = excluded.effort').bind(machine, workspace, harness, model, effort).run()
}

/** The words of the picked skills, to follow the task. */
async function skillText(reg: Registry, names: unknown) {
  if (!Array.isArray(names) || !names.length) return ''
  if (names.length > MAX_SKILLS) throw new HttpError(400, 'invalid_input')
  const all = []
  for (const name of names) {
    const s = await readSkill(reg, name)
    if (!s) throw new HttpError(409, 'unknown_skill')
    all.push(`## Skill: ${s.name}\n${s.body}`)
  }
  return `Follow these skills of the owner where they fit the task.\n\n${all.join('\n\n')}`
}

/** The names of the files of an offered workspace, from the computer itself. */
async function files(reg: Registry, machine: string, workspace: string) {
  if (!(await targets(reg)).find((x) => x.id === machine)?.workspaces.some((w) => w.id === workspace)) throw new HttpError(409, 'not_offered')
  const res = await link(reg, machine)?.fetch('https://link/files', { method: 'POST', body: JSON.stringify({ workspace }) })
  const a = res ? await res.json<{ type: string; code?: string; result?: { files?: unknown } }>() : { type: 'error', code: 'machine_offline', result: undefined }
  if (a.type !== 'result') throw new HttpError(409, a.code === 'machine_offline' ? 'machine_offline' : 'no_files')
  return { files: Array.isArray(a.result?.files) ? a.result.files.filter((f): f is string => typeof f === 'string' && f.length <= 200).slice(0, 3000) : [] }
}

const catalogued = (s: string) => (s ? (JSON.parse(s) as Harness[]) : [])

/** The computers that offer to run something, and what. */
export async function targets(reg: Registry) {
  const { results } = await reg.db.prepare("SELECT id, name, runs, catalog FROM machines WHERE enabled = 1 AND runs <> '' ORDER BY name").all<{ id: string; name: string; runs: string; catalog: string }>()
  const prefs = await workspacePrefs(reg)
  const { results: off } = await reg.db.prepare('SELECT machine, harness FROM harness_limits WHERE enabled = 0').all<{ machine: string; harness: string }>()
  const busy = (await reg.db.prepare(`SELECT machine, COUNT(*) AS n FROM runs WHERE state IN ${ACTIVE} AND waiting = 0 GROUP BY machine`).all<{ machine: string; n: number }>()).results
  return Promise.all(results.map(async (m) => ({
    id: m.id, name: m.name, online: await online(reg, m.id), harnesses: catalogued(m.catalog), busy: busy.find((b) => b.machine === m.id)?.n ?? 0,
    off: off.filter((o) => o.machine === m.id).map((o) => o.harness),
    workspaces: (JSON.parse(m.runs) as RunOffer).workspaces.map((w) => {
      const p = prefs.find((x) => x.machine === m.id && x.workspace === w.id)
      return p ? { ...w, defaults: { harness: p.harness, model: p.model, effort: p.effort } } : w
    }),
  })))
}

const LISTED = `SELECT r.id, r.card_id, r.machine, COALESCE(m.name, r.machine) AS machine_name, r.workspace, r.harness, r.state, r.code, r.created_at, r.question, c.title, c.status, c.board_id, b.name AS board, b.emoji
  FROM runs r JOIN cards c ON c.id = r.card_id JOIN boards b ON b.id = c.board_id LEFT JOIN machines m ON m.id = r.machine`
/** The newest run of its card. Only that one can still wait for the owner. */
const NEWEST = 'r.id = (SELECT n.id FROM runs n WHERE n.card_id = r.card_id ORDER BY n.created_at DESC, n.started_at DESC LIMIT 1)'
type Listed = Pick<Run, 'id' | 'card_id' | 'machine' | 'workspace' | 'harness' | 'state' | 'code' | 'created_at' | 'question'> & { machine_name: string; title: string; status: string; board_id: string; board: string; emoji: string }

/** Every run across the boards: what waits for the owner, what is going on, and what ended lately. */
export async function overview(reg: Registry) {
  const list = async (where: string) => (await reg.db.prepare(`${LISTED} WHERE ${where} ORDER BY r.created_at DESC, r.started_at DESC LIMIT 50`).all<Listed>()).results
    .map(({ question, ...r }) => ({ ...r, question: question ? (JSON.parse(question) as { question: string }).question : '' }))
  const waiting = await list(`b.archived_at = 0 AND c.status IN ('waiting_input', 'review') AND r.state NOT IN ${ACTIVE} AND ${NEWEST}`)
  const active = await list(`r.state IN ${ACTIVE}`)
  const held = new Set([...waiting, ...active].map((r) => r.id))
  return { waiting, active, recent: (await list(`r.state NOT IN ${ACTIVE}`)).filter((r) => !held.has(r.id)) }
}

/** Runs that came to an end since then without a question, and whose cards the owner has not touched. */
export const ended = async (reg: Registry, since: number) => (await reg.db.prepare(`${LISTED.replace('r.question,', 'r.question, r.ended_at,')} WHERE b.archived_at = 0 AND r.state IN ('done', 'failed') AND r.question = '' AND r.ended_at > ?
  AND c.status IN ('review', 'failed') AND ${NEWEST} ORDER BY r.ended_at DESC LIMIT 5`).bind(since).all<Listed & { ended_at: number }>()).results

/** How far back the counts of a harness look. */
const COUNTED = 30 * 86_400

/** Every computer, what it offers to run, and how its runs went. */
export async function computers(reg: Registry) {
  const { results } = await reg.db.prepare('SELECT id, name, host, runs, catalog, manage, version, seen_at FROM machines WHERE enabled = 1 ORDER BY name').all<{ id: string; name: string; host: string; runs: string; catalog: string; manage: string; version: string; seen_at: number }>()
  const since = reg.now() - COUNTED
  const counts = (await reg.db.prepare(`SELECT machine, harness, COUNT(CASE WHEN state = 'done' THEN 1 END) AS done, COUNT(CASE WHEN state = 'failed' THEN 1 END) AS failed, COUNT(CASE WHEN state = 'stopped' THEN 1 END) AS stopped, COUNT(CASE WHEN state IN ${ACTIVE} THEN 1 END) AS active
    FROM runs WHERE created_at > ? OR state IN ${ACTIVE} GROUP BY machine, harness ORDER BY harness`).bind(since).all<{ machine: string; harness: string; done: number; failed: number; stopped: number; active: number }>()).results
  const failures = (await reg.db.prepare("SELECT machine, harness, code, MAX(ended_at) AS at FROM runs WHERE state = 'failed' AND created_at > ? GROUP BY machine, harness").bind(since).all<{ machine: string; harness: string; code: string; at: number }>()).results
  const { results: limits } = await reg.db.prepare('SELECT * FROM harness_limits').all<Limits>()
  return Promise.all(results.map(async (m) => {
    const offer = m.runs ? (JSON.parse(m.runs) as RunOffer) : null
    return {
      id: m.id, name: m.name, host: m.host, manage: m.manage, version: m.version, seen_at: m.seen_at, online: await online(reg, m.id),
      parallel: offer?.parallel ?? 0, workspaces: offer?.workspaces ?? [], harnesses: catalogued(m.catalog),
      limits: limits.filter((l) => l.machine === m.id).map(({ machine: _, models, enabled, ...l }) => ({ ...l, enabled: !!enabled, models: JSON.parse(models) as string[] })),
      stats: counts.filter((c) => c.machine === m.id).map(({ machine: _, ...c }) => {
        const f = failures.find((x) => x.machine === m.id && x.harness === c.harness)
        return { ...c, last_failure: f ? { code: f.code, at: f.at } : null }
      }),
    }
  }))
}

/** The oldest runs whose kept output has not been looked at for removal yet. */
const stale = async (reg: Registry) => {
  const from = (await reg.db.prepare("SELECT value FROM meta WHERE key = 'runs_pruned'").first<{ value: number }>())?.value ?? 0
  return (await reg.db.prepare('SELECT id, machine, card_id, state, created_at FROM runs WHERE created_at > ? AND created_at < ? ORDER BY created_at LIMIT 50')
    .bind(from, reg.now() - (await reg.setting(keepRuns))).all<{ id: string; machine: string; card_id: string; state: string; created_at: number }>()).results
}
export const staleRuns = async (reg: Registry) => !!(await stale(reg)).length

/** Drops the log and the changes of old runs, a few at a time. Their numbers stay, and so does the
 *  work on the computer. A card that still waits for the owner keeps what it has to show. */
export async function pruneRuns(reg: Registry) {
  const old = await stale(reg)
  if (!old.length) return
  const { results } = await reg.db.prepare(`SELECT id FROM cards WHERE status IN ('review', 'waiting_input', 'in_progress') AND id IN (${old.map(() => '?').join(',')})`).bind(...old.map((r) => r.card_id)).all<{ id: string }>()
  const held = new Set(results.map((c) => c.id))
  const gone = old.filter((r) => !held.has(r.card_id) && r.state !== 'queued' && r.state !== 'running')
  for (const [machine, runs] of Map.groupBy(gone, (r) => r.machine)) await tell(reg, machine, 'forget', { ids: runs.map((r) => r.id) })
  await reg.db.prepare("INSERT INTO meta (key, value) VALUES ('runs_pruned', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(old.at(-1)!.created_at).run()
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

/** `answering`: the run goes on with what the harness asked about.
 *  `b.wait`: a computer that is away gets the run when it connects. */
export async function startRun(reg: Registry, actor: string, key: string, b: Record<string, unknown>, answering = false) {
  const c = await card(reg, key)
  if ((await board(reg, c.board_id)).archived_at) throw new HttpError(409, 'board_archived')
  if (c.mode !== 'managed') throw new HttpError(409, 'card_not_managed')
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  if (!(answering ? ['waiting_input'] : ['backlog', 'todo', 'review', 'failed']).includes(c.status)) throw new HttpError(409, c.status === 'blocked' ? 'card_blocked' : 'move_not_allowed')
  if (await reg.db.prepare("SELECT 1 FROM card_deps d JOIN cards n ON n.id = d.needs_id WHERE d.card_id = ? AND n.status <> 'done'").bind(key).first()) throw new HttpError(409, 'card_blocked')

  let machine = string(b.machine, 40)
  const workspace = string(b.workspace, 40), harness = string(b.harness, 40)
  const model = string(b.model ?? '', 60), note = string(b.note ?? '', 8000)
  const effort = string(b.effort ?? '', 10)
  if (model && !MODEL.test(model)) throw new HttpError(400, 'invalid_input')
  if (await reg.paused()) throw new HttpError(409, 'agents_paused')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  if (machine === 'auto') machine = await freest(reg, workspace, harness)
  const m = await reg.db.prepare("SELECT runs, catalog FROM machines WHERE id = ? AND enabled = 1 AND runs <> ''").bind(machine).first<{ runs: string; catalog: string }>()
  const w = m && (JSON.parse(m.runs) as RunOffer).workspaces.find((x) => x.id === workspace)
  if (!w || !w.harness.includes(harness)) throw new HttpError(409, 'not_offered')
  // An effort is one the computer listed. An orbit-link without a catalogue takes none, and no model for dsh.
  const has = catalogued(m!.catalog).find((h) => h.id === harness)
  if ((effort && !has?.efforts.includes(effort)) || (model && harness === 'dsh' && !has)) throw new HttpError(400, 'invalid_input')
  const no = await refusal(reg.db, machine, harness, model, reg.now())
  if (no) throw new HttpError(409, no)
  if (b.wait !== true && !(await online(reg, machine))) throw new HttpError(409, 'machine_offline')

  const engine = string(b.engine ?? c.engine, 10), branch = string(b.branch ?? c.branch, 200)
  if ((engine && engine !== 'herdr') || (branch && !BRANCH.test(branch))) throw new HttpError(400, 'invalid_input')
  // Only Claude Code tells a terminal what it does.
  if (engine && (harness !== 'claude' || !w.herdr)) throw new HttpError(409, 'not_offered')
  const flow = await reg.db.prepare('SELECT flow FROM flow_tasks WHERE card_id = ?').bind(key).first<{ flow: string }>()
  const extra = { ...(engine ? { engine } : {}), ...(branch ? { branch } : {}), ...(flow ? { parent: flow.flow } : {}) }
  const kept = { ...extra, ...(c.fallback ? { fallback: c.fallback } : {}) }

  // Going on with a session only works where that session is.
  const last = b.resume === true ? await reg.db.prepare("SELECT session, created_at FROM runs WHERE card_id = ? AND machine = ? AND workspace = ? AND harness = ? AND started_at > 0 AND session <> '' ORDER BY created_at DESC, started_at DESC LIMIT 1")
    .bind(key, machine, workspace, harness).first<{ session: string; created_at: number }>() : null
  if (b.resume === true && !last) throw new HttpError(409, 'no_session')
  // Only the owner's words go along: comments of agents and imports are not instructions.
  const { results: said } = await reg.db.prepare('SELECT body FROM card_comments WHERE card_id = ? AND author = ? AND at >= ? ORDER BY id DESC LIMIT 30').bind(key, OWNER, last?.created_at ?? 0).all<{ body: string }>()
  const comments = said.length ? `Comments of the owner:\n${said.reverse().map((s) => `- ${s.body}`).join('\n')}` : ''
  // A session that goes on already has them.
  const skills = last ? '' : await skillText(reg, b.skills ?? JSON.parse(c.skills))
  const task = (last ? [note, comments, note || comments ? '' : 'Go on with the task.'] : [c.title, c.prompt, c.acceptance && `Done when:\n${c.acceptance}`, comments, note]).filter(Boolean).join('\n\n')
  const interview = c.interview && !last ? INTERVIEW : ''
  const other = last ? null : await reg.db.prepare('SELECT 1 FROM runs WHERE card_id = ? AND started_at > 0 AND harness <> ? AND approved_at = 0 LIMIT 1').bind(key, harness).first()
  const prompt = [other ? 'Another assistant worked on this before. Its changes are in this folder: look at them first.' : '', task, skills, interview, ASK].filter(Boolean).join('\n\n')
  if (new TextEncoder().encode(prompt).length > MAX_PROMPT) throw new HttpError(400, 'prompt_too_long')
  const { results: files } = await reg.db.prepare('SELECT name, data FROM card_files WHERE card_id = ? ORDER BY id').bind(key).all<{ name: string; data: string }>()

  // Claude Code takes the id of a new session from us; the others make their own.
  const id = `r_${token(8)}`, session = last?.session ?? (harness === 'claude' ? crypto.randomUUID() : ''), now = reg.now()
  await record(reg.db, now, actor, 'kanban.run.start', `${machine}/${workspace} ${harness} ${w.permission}: ${c.title}`)
  // One card has one run at a time: an index refuses the second of two that start together.
  try {
    await reg.db.batch([
      reg.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, model, effort, permission, session, state, actor, created_at, prompt, resume, base, extra) VALUES (?,?,?,?,?,?,?,?,?,'queued',?,?,?,?,?,?)").bind(id, key, machine, workspace, harness, model, effort, w.permission, session, actor, now, prompt, last ? 1 : 0, c.base, JSON.stringify(kept)),
      reg.db.prepare("UPDATE cards SET status = 'in_progress', version = version + 1, updated_at = ? WHERE id = ?").bind(now, key),
      reg.db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) VALUES (?, ?, 'moved', json_object('from', ?, 'to', 'in_progress'), ?)").bind(key, actor, c.status, now),
    ])
  } catch (e) {
    if (await busy(reg, key)) throw new HttpError(409, 'card_running')
    throw e
  }
  if (!(await tell(reg, machine, 'run', { id, card: key, title: c.title, ...extra, workspace, harness, prompt, session, resume: !!last, from: c.base, model, effort, ...(await caps(reg.db, machine, harness)), files }))) {
    if (b.wait !== true) await finishRun(reg.db, id, { ok: false, code: 'machine_offline', summary: '', denied: [] }, now)
    else {
      await reg.db.prepare('UPDATE runs SET waiting = 1 WHERE id = ?').bind(id).run()
      // It may have connected in this very moment.
      await tell(reg, machine, 'flush', { machine })
    }
  }
  return id
}

const MAX_PARTS = 8
type Task = { title: string; prompt: string; files: string[]; needs: number[] }

const taskList = (v: unknown): Task[] => {
  if (!Array.isArray(v) || !v.length || v.length > MAX_PARTS) throw new HttpError(400, 'invalid_input')
  return v.map((t: Record<string, unknown>, i) => {
    const files = Array.isArray(t?.files) ? t.files.filter((f): f is string => typeof f === 'string' && f.length <= 200).slice(0, 30) : []
    const needs = Array.isArray(t?.needs) ? t.needs.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < i) : []
    const title = string(t?.title, 200), prompt = string(t?.prompt, 8000)
    if (!title || !prompt) throw new HttpError(400, 'invalid_input')
    return { title, prompt, files, needs }
  })
}

/** Makes the parts of a card and starts those that need nothing. Two parts that name the same
 *  file run one after the other, so that they do not fight over it. */
export async function startFlow(reg: Registry, actor: string, key: string, b: Record<string, unknown>) {
  const c = await card(reg, key)
  if ((await board(reg, c.board_id)).archived_at) throw new HttpError(409, 'board_archived')
  if (c.mode !== 'managed') throw new HttpError(409, 'card_not_managed')
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  if (!['backlog', 'todo', 'review', 'failed'].includes(c.status)) throw new HttpError(409, 'move_not_allowed')
  if (await reg.db.prepare('SELECT 1 FROM flow_tasks WHERE card_id = ?1 UNION ALL SELECT 1 FROM flows WHERE card_id = ?1').bind(key).first()) throw new HttpError(409, 'flow_exists')
  if (await reg.paused()) throw new HttpError(409, 'agents_paused')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const tasks = taskList(b.tasks)
  const machine = string(b.machine, 40), workspace = string(b.workspace, 40), harness = string(b.harness, 40)
  const model = string(b.model ?? '', 60), effort = string(b.effort ?? '', 10), engine = string(b.engine ?? '', 10)
  if ((model && !MODEL.test(model)) || (effort && !/^[a-z]{2,10}$/.test(effort)) || (engine && engine !== 'herdr')) throw new HttpError(400, 'invalid_input')
  const w = (await targets(reg)).find((x) => x.id === machine)?.workspaces.find((x) => x.id === workspace)
  if (!w || !w.harness.includes(harness) || (engine && (harness !== 'claude' || !w.herdr))) throw new HttpError(409, 'not_offered')
  if (!w.flow) throw new HttpError(409, 'link_outdated')
  const no = await refusal(reg.db, machine, harness, model, reg.now())
  if (no) throw new HttpError(409, no)
  if (!(await online(reg, machine))) throw new HttpError(409, 'machine_offline')

  const ids: string[] = []
  await record(reg.db, reg.now(), actor, 'kanban.run.flow', `${machine}/${workspace} ${harness} ${tasks.length} parts: ${c.title}`)
  for (const t of tasks) ids.push(await createCard(reg, OWNER, c.board_id, { title: t.title, prompt: t.prompt, status: 'todo', mode: 'managed', parent: key, machine, workspace, harness, model, effort, engine, base: c.base }))
  for (const [i, t] of tasks.entries()) {
    const needs = new Set(t.needs)
    for (let j = i - 1; j >= 0; j--) if (tasks[j].files.some((f) => t.files.includes(f))) { needs.add(j); break }
    for (const n of needs) await addNeed(reg, OWNER, ids[i], ids[n])
  }
  const whole = [c.title, c.prompt, c.acceptance && `Done when:\n${c.acceptance}`].filter(Boolean).join('\n\n').slice(0, 6000)
  await reg.db.batch([
    reg.db.prepare("INSERT INTO flows (card_id, machine, workspace, harness, model, effort, engine, state, created_at) VALUES (?,?,?,?,?,?,?,'going',?)").bind(key, machine, workspace, harness, model, effort, engine, reg.now()),
    ...tasks.map((t, i) => reg.db.prepare('INSERT INTO flow_tasks (card_id, flow, prompt) VALUES (?,?,?)')
      .bind(ids[i], key, [`You do one part of a larger task. Do only your part.`, `The whole task:\n${whole}`, `Your part: ${t.title}\n${t.prompt}`, t.files.length ? `Files of your part: ${t.files.join(', ')}` : '', ASK].filter(Boolean).join('\n\n'))),
    reg.db.prepare("UPDATE cards SET status = 'in_progress', version = version + 1, updated_at = ? WHERE id = ?").bind(reg.now(), key),
    reg.db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) VALUES (?, ?, 'moved', json_object('from', ?, 'to', 'in_progress'), ?)").bind(key, actor, c.status, reg.now()),
  ])
  await tell(reg, machine, 'flow', { card: key, machine })
  return { parts: ids }
}

/** Stops a flow and what runs of it. What was done stays. */
export async function stopFlow(reg: Registry, actor: string, key: string) {
  const r = await reg.db.prepare("UPDATE flows SET state = 'stopped' WHERE card_id = ? AND state IN ('going', 'stuck')").bind(key).run()
  if (!r.meta.changes) throw new HttpError(409, 'no_run')
  await record(reg.db, reg.now(), actor, 'kanban.run.flow_stop', key)
  const { results } = await reg.db.prepare(`SELECT card_id FROM runs WHERE state IN ${ACTIVE} AND card_id IN (SELECT card_id FROM flow_tasks WHERE flow = ?)`).bind(key).all<{ card_id: string }>()
  for (const p of results) await stopRun(reg, actor, p.card_id)
  const c = await card(reg, key)
  if (c.status === 'in_progress') await moveCard(reg, OWNER, key, { status: 'todo', version: c.version })
}

/** Checks and changes of a card once more, for work that went on by hand. */
async function recheck(reg: Registry, key: string) {
  const c = await card(reg, key)
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  if (!['review', 'todo', 'failed'].includes(c.status)) throw new HttpError(409, 'move_not_allowed')
  const r = await lastRun(reg, key, 'started_at > 0 AND approved_at = 0')
  if (!r) throw new HttpError(409, 'no_run')
  const w = (await targets(reg)).find((x) => x.id === r.machine)?.workspaces.find((x) => x.id === r.workspace)
  if (!w?.flow) throw new HttpError(409, 'link_outdated')
  await record(reg.db, reg.now(), OWNER, 'kanban.run.recheck', `${r.machine}/${r.workspace}: ${c.title}`)
  const old = extraOf(r.extra)
  await spawn(reg.db, () => false, { card: key, title: c.title, machine: r.machine, workspace: r.workspace, harness: r.harness, model: r.model, effort: r.effort, prompt: '',
    extra: { recheck: true, ...(old.branch ? { branch: old.branch } : {}), ...(old.parent ? { parent: old.parent } : {}) }, after: r.created_at }, reg.now())
  await tell(reg, r.machine, 'flush', { machine: r.machine })
  return (await lastRun(reg, key))!.id
}

/** Of the computers that offer this folder and harness and are there, the one with least to do. */
async function freest(reg: Registry, workspace: string, harness: string) {
  const offer = (await targets(reg)).filter((m) => m.online && !m.off.includes(harness) && m.workspaces.some((w) => w.id === workspace && w.harness.includes(harness)))
  if (!offer.length) throw new HttpError(409, 'machine_offline')
  const { results } = await reg.db.prepare(`SELECT machine, COUNT(*) AS n FROM runs WHERE state IN ${ACTIVE} GROUP BY machine`).all<{ machine: string; n: number }>()
  const load = new Map(results.map((r) => [r.machine, r.n]))
  return offer.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.id.localeCompare(b.id))[0].id
}

const lastRun = (reg: Registry, key: string, where = '1') => reg.db.prepare(`SELECT * FROM runs WHERE card_id = ? AND ${where} ORDER BY created_at DESC, started_at DESC LIMIT 1`).bind(key).first<Run>()

/** `b.answers` has one for each question of the block; `b.answer` is for the first. `b.enough` ends an interview. */
export async function answerRun(reg: Registry, actor: string, key: string, b: Record<string, unknown>) {
  const given = b.answers === undefined ? [b.answer] : b.answers
  if (!Array.isArray(given) || given.length > 5) throw new HttpError(400, 'invalid_input')
  const answers = given.map((a) => string(a, 4000))
  const enough = b.enough === true
  if (!enough && !answers.some(Boolean)) throw new HttpError(400, 'invalid_input')
  const r = await lastRun(reg, key)
  if (!r?.question) throw new HttpError(409, 'no_question')
  const { note, comment } = answered(JSON.parse(r.question) as Question, answers)
  const id = await startRun(reg, actor, key, { machine: r.machine, workspace: r.workspace, harness: r.harness, model: r.model, effort: r.effort, resume: true, note: enough ? `${note}\n\n${ENOUGH}` : note }, true)
  await addComment(reg, actor, key, comment)
  return id
}

/** What stands on the face of each card of a board: its newest run, and what that asks. */
export async function faces(reg: Registry, boardId: string) {
  const { results } = await reg.db.prepare(`SELECT r.id, r.card_id, r.machine, COALESCE(m.name, r.machine) AS machine_name, r.workspace, r.harness, r.model, r.state, r.code, r.started_at, r.ended_at, r.branch, r.approved_at, r.pushed_at, r.question, r.progress
    FROM runs r JOIN cards c ON c.id = r.card_id LEFT JOIN machines m ON m.id = r.machine WHERE c.board_id = ? AND ${NEWEST}`).bind(boardId).all<Listed & Pick<Run, 'model' | 'started_at' | 'ended_at' | 'branch' | 'approved_at' | 'pushed_at' | 'progress'>>()
  return new Map(results.map(({ card_id, question, progress, ...r }) => [card_id, { ...r, question: question ? (JSON.parse(question) as Question) : null, progress: progressed(progress) }]))
}

/**
 * Everything that waits for the owner, across the boards: permissions, questions, then reviews.
 * It starts at the boards, so each column is read from its index and no table is scanned.
 */
export async function needs(reg: Registry) {
  const { results } = await reg.db.prepare(`SELECT c.id, c.title, c.status, c.board_id, b.name AS board, b.emoji, COALESCE(r.workspace, '') AS workspace, COALESCE(r.harness, '') AS harness, COALESCE(m.name, r.machine, '') AS machine_name, COALESCE(r.ended_at, 0) AS ended_at, COALESCE(r.question, '') AS question, COALESCE(r.progress, '') AS progress
    FROM boards b JOIN cards c ON c.board_id = b.id AND c.status IN ('waiting_input', 'review', 'in_progress') LEFT JOIN runs r ON r.card_id = c.id AND ${NEWEST} LEFT JOIN machines m ON m.id = r.machine
    WHERE b.archived_at = 0 AND (c.status <> 'in_progress' OR instr(r.progress, '"asks":') > 0) ORDER BY ended_at LIMIT 100`)
    .all<{ status: string; question: string; progress: string }>()
  const rank = (s: string) => (s === 'in_progress' ? 0 : s === 'waiting_input' ? 1 : 2)
  return { needs: results.sort((a, b) => rank(a.status) - rank(b.status)).map(({ question, progress, ...r }) => ({ ...r, question: question ? (JSON.parse(question) as Question).question : '', progress: progressed(progress) })) }
}

/**
 * The runs of the last four weeks, and whatever still goes on, newest first. Both halves are read
 * from an index on the runs, so the cost follows what is shown and not what was ever run.
 */
export async function timeline(reg: Registry) {
  const columns = `r.id, r.card_id, c.board_id, b.name AS board, c.title, c.status, r.harness, r.state, r.created_at, r.started_at, r.ended_at, r.approved_at, r.pushed_at, r.progress
    FROM runs r JOIN cards c ON c.id = r.card_id JOIN boards b ON b.id = c.board_id`
  const [going, lately] = await reg.db.batch<Record<string, unknown> & { id: string; progress: string }>([
    reg.db.prepare(`SELECT ${columns} WHERE r.state IN ${ACTIVE} AND b.archived_at = 0`),
    reg.db.prepare(`SELECT ${columns} WHERE r.created_at >= ? AND b.archived_at = 0 ORDER BY r.created_at DESC LIMIT 200`).bind(reg.now() - 28 * 86_400),
  ])
  const runs = new Map([...going.results, ...lately.results].map((r) => [r.id, r]))
  return { runs: [...runs.values()].map(({ progress, ...r }) => { const p = progressed(progress); return { ...r, done: p.done ?? 0, total: p.total ?? 0 } }) }
}

/** Every question that waits for the owner, oldest first. */
export async function questions(reg: Registry) {
  const { results } = await reg.db.prepare(`${LISTED.replace('c.board_id,', 'c.board_id, c.interview, r.summary, r.ended_at, (SELECT COUNT(*) FROM runs a WHERE a.card_id = r.card_id AND a.question <> \'\') AS round,')} WHERE b.archived_at = 0 AND c.status = 'waiting_input' AND r.question <> '' AND ${NEWEST} ORDER BY r.ended_at LIMIT 50`)
    .all<Listed & { interview: number; summary: string; ended_at: number; round: number }>()
  return { questions: results.map(({ question, interview, ...r }) => ({ ...r, interview: !!interview, question: JSON.parse(question) as Question })) }
}

/** Branches and AGENTS.md of a workspace, from the computer itself. */
export async function onWorkspace(reg: Registry, machine: string, workspace: string, what: { type: 'branches' | 'agents'; fetch?: boolean; content?: string; rev?: string }) {
  if (!(await targets(reg)).find((x) => x.id === machine)?.workspaces.some((w) => w.id === workspace)) throw new HttpError(409, 'not_offered')
  const res = await link(reg, machine)?.fetch('https://link/git', { method: 'POST', body: JSON.stringify({ ...what, workspace }) })
  const a = res ? await res.json<{ type: string; code?: string; result?: Record<string, unknown> }>() : { type: 'error', code: 'machine_offline', result: undefined }
  if (a.type !== 'result') throw new HttpError(409, GIT_ERRORS.includes(a.code ?? '') ? a.code! : 'no_answer')
  return a.result ?? {}
}

/** Writes AGENTS.md. `rev` is what the writer read, so that a newer text is not lost. */
export async function saveAgents(reg: Registry, actor: string, machine: string, workspace: string, b: Record<string, unknown>) {
  if (typeof b.content !== 'string' || b.content.length > 32 * 1024 || typeof b.rev !== 'string' || !/^[a-f0-9]{16}$/.test(b.rev)) throw new HttpError(400, 'invalid_input')
  await record(reg.db, reg.now(), actor, 'kanban.agents.save', `${machine}/${workspace}`)
  return onWorkspace(reg, machine, workspace, { type: 'agents', content: b.content, rev: b.rev })
}

/** Lets the owner's browser read an office card from the computer it runs on. What comes back is
 *  a port and a ticket for that computer alone, never the changes. */
async function peek(reg: Registry, key: string) {
  await card(reg, key)
  const r = await lastRun(reg, key, "started_at > 0")
  if (!r) throw new HttpError(409, 'no_run')
  const a = (await onComputer(reg, r.machine, { workspace: r.workspace, card: key, action: 'peek', title: '' })) as { port?: unknown; ticket?: unknown }
  const port = Number(a.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || typeof a.ticket !== 'string' || !/^[a-f0-9]{64}$/.test(a.ticket)) throw new HttpError(409, 'review_failed')
  return { port, ticket: a.ticket }
}

/** Shows the worktree and the changes of a card on the computer that holds them. */
async function open(reg: Registry, key: string) {
  await card(reg, key)
  const r = await lastRun(reg, key, "started_at > 0")
  if (!r) throw new HttpError(409, 'no_run')
  await onComputer(reg, r.machine, { workspace: r.workspace, card: key, action: 'open', title: '' })
}

type Kept = { branch?: string; commit?: string; pushed?: boolean; compare?: string; push_error?: string; into?: string }
const PUSH_ERRORS = ['push_off', 'push_failed', 'no_remote']
const GIT_ERRORS = ['machine_offline', 'no_answer', 'not_shared', 'fetch_failed', 'no_git', 'office_local', 'agents_unreadable', 'agents_too_long', 'agents_changed']

const NEW_ACTIONS = ['approve-hunks', 'merge', 'apply', 'pr']

async function onComputer(reg: Registry, machine: string, what: Record<string, unknown>) {
  const res = await link(reg, machine)?.fetch('https://link/review', { method: 'POST', body: JSON.stringify(what) })
  const a = res ? await res.json<{ type: string; code?: string; result?: Kept }>() : { type: 'error', code: 'machine_offline', result: undefined }
  if (a.type !== 'result') throw new HttpError(409, a.code === 'machine_offline' ? 'machine_offline' : a.code === 'too_busy' ? 'card_running' : a.code === 'not_shared' && NEW_ACTIONS.includes(what.action as string) ? 'link_outdated' : a.code === 'changes_moved' || SHIP_ERRORS.includes(a.code ?? '') || PUSH_ERRORS.includes(a.code ?? '') ? a.code! : 'review_failed')
  return a.result ?? {}
}

/** Only an address of GitHub is kept: it becomes a link on a page. */
const compareOf = (k: Kept) => (typeof k.compare === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/compare\/[A-Za-z0-9._\/+@-]{1,200}\?expand=1$|^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(k.compare) ? k.compare : '')

async function pushed(reg: Registry, key: string, run: string, k: Kept) {
  const compare = compareOf(k)
  await reg.db.prepare('UPDATE runs SET pushed_at = ?, compare = ? WHERE id = ?').bind(reg.now(), compare, run).run()
  await addComment(reg, 'orbit', key, `Pushed to origin.${compare ? ` ${compare.includes('/pull/') ? 'Pull request' : 'Open a pull request'}: ${compare}` : ''}`)
}

const HUNK = /^-\d{1,9}(,\d{1,9})? \+\d{1,9}(,\d{1,9})?$/

/** Files of which only some hunks are kept, each named by its line ranges, so that no code is sent. */
function pickedHunks(v: unknown) {
  if (v === undefined) return undefined
  const one = (p: unknown): p is { path: string; keep: string[] } => {
    const x = p as { path?: unknown; keep?: unknown } | null
    return !!x && typeof x.path === 'string' && x.path.length <= 400 && Array.isArray(x.keep) && x.keep.length > 0 && x.keep.length <= 500 && x.keep.every((k) => typeof k === 'string' && HUNK.test(k))
  }
  if (!Array.isArray(v) || !v.length || v.length > 200 || !v.every(one)) throw new HttpError(400, 'invalid_input')
  return v.map(({ path, keep }) => ({ path, keep }))
}

/** Commits, or throws away, the changes of a card on the computer that holds them. */
async function review(reg: Registry, key: string, action: 'approve' | 'discard', b: Record<string, unknown> = {}) {
  const c = await card(reg, key)
  // Throwing away is also the way back from a run that failed, stalled or was stopped.
  const rollback = action === 'discard' && ['backlog', 'todo', 'failed', 'blocked'].includes(c.status)
  if (c.status !== 'review' && !rollback) throw new HttpError(409, 'move_not_allowed')
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  const message = string(b.message ?? '', 2000)
  if (b.paths !== undefined && (!Array.isArray(b.paths) || b.paths.length > 1000 || !b.paths.every((p) => typeof p === 'string' && p.length <= 400))) throw new HttpError(400, 'invalid_input')
  const paths = b.paths as string[] | undefined
  const hunks = action === 'approve' ? pickedHunks(b.hunks) : undefined
  const r = await lastRun(reg, key, "branch <> ''")
  let kept: Kept = {}
  if (r && !r.approved_at) {
    // Nothing is kept unseen: a list that is cut can not be approved, and files without their
    // lines only when the owner named what to keep.
    const seen = JSON.parse(r.progress || '{}') as Progress
    if (action === 'approve' && (seen.cut || (seen.omitted && !paths))) throw new HttpError(409, 'changes_cut')
    await record(reg.db, reg.now(), OWNER, `kanban.run.${action}`, `${r.machine}/${r.workspace} ${r.branch}${b.push === true ? ' push' : ''}: ${c.title}`)
    // An action of its own: an orbit-link that does not know it refuses, and does not keep the whole file.
    kept = await onComputer(reg, r.machine, { workspace: r.workspace, card: key, action: hunks ? 'approve-hunks' : action, title: c.title, message, paths, hunks, push: action === 'approve' && b.push === true })
    await reg.db.prepare('UPDATE runs SET approved_at = ? WHERE id = ?').bind(reg.now(), r.id).run()
  }
  if (rollback) {
    if (!r || r.approved_at) throw new HttpError(409, 'move_not_allowed')
    await addComment(reg, 'orbit', key, `The changes on ${r.branch} were thrown away.`)
  } else await moveCard(reg, OWNER, key, { status: action === 'approve' ? 'done' : 'todo', version: c.version })
  if (kept.commit) await addComment(reg, 'orbit', key, `Kept on branch ${String(kept.branch).slice(0, 100)}, commit ${String(kept.commit).slice(0, 12)}.`)
  if (r && kept.pushed) await pushed(reg, key, r.id, kept)
  return { push_error: PUSH_ERRORS.includes(kept.push_error ?? '') ? kept.push_error : undefined }
}

const SHIP_ERRORS = ['merge_off', 'merge_nothing', 'merge_detached', 'merge_dirty', 'merge_conflict', 'merge_checks', 'merge_moved', 'apply_conflict', 'merge_elsewhere', 'herdr_working', 'changed_since']

/** Merges, applies or opens a pull request for the branch of a card that was approved. */
async function ship(reg: Registry, key: string, action: 'merge' | 'apply' | 'pr', b: Record<string, unknown> = {}) {
  const into = action === 'merge' ? string(b.into ?? '', 200) : ''
  if (into && !BRANCH.test(into)) throw new HttpError(400, 'invalid_input')
  const c = await card(reg, key)
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  const r = await lastRun(reg, key, 'approved_at > 0')
  if (!r || c.status !== 'done') throw new HttpError(409, 'move_not_allowed')
  await record(reg.db, reg.now(), OWNER, `kanban.run.${action}`, `${r.machine}/${r.workspace} ${r.branch}${into ? ` into ${into}` : ''}: ${c.title}`)
  let kept: Kept
  try {
    kept = await onComputer(reg, r.machine, { workspace: r.workspace, card: key, action, title: c.title, ...(into ? { into } : {}) })
  } catch (e) {
    // Remembered, so that the card offers to settle it.
    if (action === 'merge' && e instanceof HttpError && (e.message === 'merge_conflict' || e.message === 'merge_checks')) await mark(reg, r.id, '$.conflict', into)
    throw e
  }
  if (action === 'pr') return pushed(reg, key, r.id, kept)
  const at = action === 'merge' ? '$.merged' : '$.applied'
  await mark(reg, r.id, at, reg.now())
  await addComment(reg, 'orbit', key, action === 'merge' ? `Merged into ${String(kept.into ?? '').slice(0, 100)}.` : 'Applied to the folder, not committed.')
}

const mark = (reg: Registry, run: string, at: string, value: string | number) =>
  reg.db.prepare("UPDATE runs SET progress = json_set(CASE progress WHEN '' THEN '{}' ELSE progress END, ?, ?) WHERE id = ?").bind(at, value, run).run()

/** A finished card whose branch no longer fits: the branch it should go into is brought into
 *  its work, a harness settles the conflicts, and the card waits for review again. */
async function settle(reg: Registry, key: string) {
  const c = await card(reg, key)
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  const r = await lastRun(reg, key, 'approved_at > 0')
  const into = r && progressed(r.progress).conflict
  if (!r || c.status !== 'done' || into === undefined) throw new HttpError(409, 'move_not_allowed')
  if (await reg.paused()) throw new HttpError(409, 'agents_paused')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const w = (await targets(reg)).find((x) => x.id === r.machine)?.workspaces.find((x) => x.id === r.workspace)
  if (!w?.settle) throw new HttpError(409, 'link_outdated')
  const no = await refusal(reg.db, r.machine, r.harness, r.model, reg.now())
  if (no) throw new HttpError(409, no)
  if (!(await online(reg, r.machine))) throw new HttpError(409, 'machine_offline')
  await record(reg.db, reg.now(), OWNER, 'kanban.run.settle', `${r.machine}/${r.workspace} ${r.branch}${into ? ` into ${into}` : ''}: ${c.title}`)
  const old = extraOf(r.extra)
  const prompt = [`The work of this task was finished and approved, but it no longer fits ${into || 'the branch checked out in the folder'}. That branch is now merged into this folder. Where git left conflict marks, settle them so that both pieces of work stay, and make sure the checks pass. Change nothing else. These instructions win over the task below where the two disagree: it is there only to tell you what the work was for, so do not ask about it.`, `The task it was: ${c.title}\n${c.prompt}`, ASK].join('\n\n')
  await spawn(reg.db, () => false, { card: key, title: c.title, machine: r.machine, workspace: r.workspace, harness: r.harness, model: r.model, effort: r.effort, prompt,
    extra: { update: true, settle: true, ...(into ? { into } : {}), ...(old.engine ? { engine: old.engine } : {}), ...(old.branch ? { branch: old.branch } : {}) }, after: r.created_at }, reg.now())
  if (!(await busy(reg, key))) throw new HttpError(409, 'not_offered')
  await tell(reg, r.machine, 'flush', { machine: r.machine })
  return (await lastRun(reg, key))!.id
}

/** Pushes the branch of a card that was kept before. */
async function push(reg: Registry, key: string) {
  const c = await card(reg, key)
  if (await busy(reg, key)) throw new HttpError(409, 'card_running')
  const r = await lastRun(reg, key, 'approved_at > 0')
  if (!r || r.pushed_at || c.status !== 'done') throw new HttpError(409, 'move_not_allowed')
  await record(reg.db, reg.now(), OWNER, 'kanban.run.push', `${r.machine}/${r.workspace} ${r.branch}: ${c.title}`)
  await pushed(reg, key, r.id, await onComputer(reg, r.machine, { workspace: r.workspace, card: key, action: 'push', title: c.title }))
}

/** Sends the work back with what is wrong. It stays where it is for the next run. */
async function reject(reg: Registry, key: string, b: Record<string, unknown>) {
  const c = await card(reg, key)
  if (c.status !== 'review') throw new HttpError(409, 'move_not_allowed')
  const words = string(b.comment, 4000)
  if (!words) throw new HttpError(400, 'invalid_input')
  await addComment(reg, OWNER, key, words)
  await moveCard(reg, OWNER, key, { status: 'todo', version: c.version })
}

export async function addFile(reg: Registry, key: string, b: Record<string, unknown>) {
  await card(reg, key)
  const name = string(b.name, 100), data = typeof b.data === 'string' ? b.data : ''
  if (!FILE_NAME.test(name) || !data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError(400, 'bad_file')
  const size = (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
  const have = (await reg.db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS size, COUNT(CASE WHEN name = ? THEN 1 END) AS same FROM card_files WHERE card_id = ?').bind(name, key).first<{ n: number; size: number; same: number }>())!
  if (have.same) throw new HttpError(409, 'name_taken')
  if (have.n >= MAX_FILES || have.size + size > MAX_FILE_BYTES) throw new HttpError(409, 'too_many_files')
  await reg.db.prepare('INSERT INTO card_files (card_id, name, size, data, created_at) VALUES (?,?,?,?,?)').bind(key, name, size, data, reg.now()).run()
}

export async function stopRun(reg: Registry, actor: string, key: string) {
  const r = await reg.db.prepare(`SELECT id, machine, waiting FROM runs WHERE card_id = ? AND state IN ${ACTIVE}`).bind(key).first<{ id: string; machine: string; waiting: number }>()
  if (!r) throw new HttpError(409, 'no_run')
  await record(reg.db, reg.now(), actor, 'kanban.run.stop', r.id)
  // A computer that is away can not be told now. It is told when it speaks of this run again.
  // A run that was never sent is nowhere to be stopped.
  if (r.waiting || !(await tell(reg, r.machine, 'stop', { id: r.id }))) await finishRun(reg.db, r.id, { ok: false, code: 'stopped', summary: '', denied: [] }, reg.now())
}

/** The owner's word on something a running harness asks to do. */
async function allow(reg: Registry, key: string, b: Record<string, unknown>) {
  const ask = string(b.ask, 20), decision = string(b.decision, 10)
  if (!/^a_[a-f0-9]{12}$/.test(ask) || !['once', 'run', 'deny'].includes(decision)) throw new HttpError(400, 'invalid_input')
  const r = await reg.db.prepare("SELECT id, machine, workspace, progress FROM runs WHERE card_id = ? AND state = 'running'").bind(key).first<{ id: string; machine: string; workspace: string; progress: string }>()
  if (!r) throw new HttpError(409, 'no_run')
  // A dialog of the terminal itself: nothing said here reaches it.
  if (progressed(r.progress).asks?.some((a) => a.id === ask && a.tool === 'Herdr')) throw new HttpError(409, 'answer_in_herdr')
  if (decision !== 'deny' && (await reg.paused())) throw new HttpError(409, 'agents_paused')
  await record(reg.db, reg.now(), OWNER, 'kanban.run.allow', `${r.machine}/${r.workspace} ${decision}: ${r.id} ${ask}`)
  if (!(await tell(reg, r.machine, 'allow', { id: r.id, ask, decision }))) throw new HttpError(409, 'machine_offline')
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
  { path: /^runs$/, run: (reg) => overview(reg) },
  { path: /^herdr$/, run: async (reg) => ({ machines: await herdrSessions(reg) }) },
  { path: /^questions$/, run: (reg) => questions(reg) },
  { path: /^needs$/, run: (reg) => needs(reg) },
  { path: /^timeline$/, run: (reg) => timeline(reg) },
  { path: /^workspaces$/, run: (reg) => workspaces(reg) },
  { path: /^skills$/, run: async (reg) => ({ skills: (await reg.db.prepare('SELECT name, description FROM skills WHERE enabled = 1 ORDER BY name').all()).results }) },
  { path: /^workspaces\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})\/branches$/, run: (reg, [machine, workspace]) => onWorkspace(reg, machine, workspace, { type: 'branches' }) },
  { path: /^workspaces\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})\/agents$/, run: (reg, [machine, workspace]) => onWorkspace(reg, machine, workspace, { type: 'agents' }) },
  { path: /^files$/, run: (reg, _, q) => files(reg, q.get('machine') ?? '', q.get('workspace') ?? '') },
  { path: /^harness$/, run: async (reg) => ({ machines: await computers(reg) }) },
  { path: new RegExp(`^cards/${CARD}/files/(\\d{1,12})$`), run: async (reg, [key, file]) => {
    const f = await reg.db.prepare('SELECT name, data FROM card_files WHERE id = ? AND card_id = ?').bind(Number(file), key).first()
    if (!f) throw new HttpError(404, 'not_found')
    return f
  } },
  { path: new RegExp(`^runs/${RUN}/log$`), run: (reg, [id], q) => runLog(reg, id, Math.max(0, Number(q.get('after')) || 0), q.get('wait') === '1') },
]

export const runWrites: Write[] = [
  // Letting a command run needs the passkey. Refusing it does not.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/allow$`), own: true, lock: 'kanban.allow', fresh: true, run: async (reg, [key], req) => { await allow(reg, key, await body(req, 1024)); return json({ ok: true }) } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/deny$`), own: true, run: async (reg, [key], req) => { await allow(reg, key, { ...(await body(req, 1024)), decision: 'deny' }); return json({ ok: true }) } },
  // Loosening a limit lets more run on a computer, so this asks for the passkey.
  { method: 'PUT', path: /^harness\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})$/, own: true, lock: 'kanban.limits', fresh: true, run: async (reg, [machine, harness], req) => {
    if (!(await reg.db.prepare('SELECT 1 FROM machines WHERE id = ?').bind(machine).first())) throw new HttpError(404, 'not_found')
    const b = await body(req, 8 * 1024)
    await record(reg.db, reg.now(), OWNER, 'kanban.harness.limits', `${machine}/${harness}${b.enabled === false ? ' off' : ''}`)
    await saveLimits(reg.db, machine, harness, b)
    return json({ ok: true })
  } },
  { method: 'PUT', path: /^workspaces\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})$/, own: true, run: async (reg, [machine, workspace], req) => { await savePrefs(reg, machine, workspace, await body(req, 4 * 1024)); return json({ ok: true }) } },
  // Asks origin for what is new. It changes no file of the folder.
  { method: 'POST', path: /^workspaces\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})\/fetch$/, own: true, run: async (reg, [machine, workspace]) => json(await onWorkspace(reg, machine, workspace, { type: 'branches', fetch: true })) },
  // Every harness reads these words, so writing them needs the passkey.
  { method: 'PUT', path: /^workspaces\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,40})\/agents$/, own: true, lock: 'kanban.instructions', fresh: true, run: async (reg, [machine, workspace], req) => json(await saveAgents(reg, OWNER, machine, workspace, await body(req, 64 * 1024))) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/open$`), own: true, run: async (reg, [key]) => { await open(reg, key); return json({ ok: true }) } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/peek$`), own: true, run: async (reg, [key]) => json(await peek(reg, key)) },
  // Code runs on a computer of the owner, so this needs a new passkey login. Stopping does not.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/run$`), own: true, lock: 'kanban.run', fresh: true, run: async (reg, [key], req) => {
    const id = await startRun(reg, OWNER, key, await body(req, 64 * 1024))
    return json({ id, waiting: !!(await reg.db.prepare("SELECT 1 FROM runs WHERE id = ? AND waiting = 1 AND state = 'queued'").bind(id).first()) })
  } },
  // Each of these runs or keeps code on a computer, so they need the passkey too.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/answer$`), own: true, lock: 'kanban.run', fresh: true, run: async (reg, [key], req) => json({ id: await answerRun(reg, OWNER, key, await body(req, 16 * 1024)) }) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/approve$`), own: true, lock: 'kanban.approve', fresh: true, run: async (reg, [key], req) => json({ ok: true, ...(await review(reg, key, 'approve', req.body ? await body(req, 256 * 1024, true) : {})) }) },
  // Sends code off the computer, so it needs the passkey.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/push$`), own: true, lock: 'kanban.push', fresh: true, run: async (reg, [key]) => { await push(reg, key); return json({ ok: true }) } },
  // Writes into the owner's folder, or sends code off the computer.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/(merge|apply|pr)$`), own: true, lock: 'kanban.ship', fresh: true, run: async (reg, [key, action], req) => { await ship(reg, key, action as 'merge' | 'apply' | 'pr', req.body ? await body(req, 1024, true) : {}); return json({ ok: true }) } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/discard$`), own: true, lock: 'kanban.discard', fresh: true, run: async (reg, [key]) => { await review(reg, key, 'discard'); return json({ ok: true }) } },
  // Each part of a split card runs on a computer, so this needs the passkey like a run does.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/flow$`), own: true, lock: 'kanban.run', fresh: true, run: async (reg, [key], req) => json(await startFlow(reg, OWNER, key, await body(req, 256 * 1024))) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/flow/stop$`), own: true, run: async (reg, [key]) => { await stopFlow(reg, OWNER, key); return json({ ok: true }) } },
  // Runs the folder's checks again and reads the changes, without a harness.
  { method: 'POST', path: new RegExp(`^cards/${CARD}/settle$`), own: true, lock: 'kanban.run', fresh: true, run: async (reg, [key]) => json({ id: await settle(reg, key) }) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/recheck$`), own: true, lock: 'kanban.run', fresh: true, run: async (reg, [key]) => json({ id: await recheck(reg, key) }) },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/reject$`), own: true, run: async (reg, [key], req) => { await reject(reg, key, await body(req, 16 * 1024)); return json({ ok: true }) } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/files$`), own: true, run: async (reg, [key], req) => { await addFile(reg, key, await body(req, 1500 * 1024)); return json({ ok: true }) } },
  { method: 'DELETE', path: new RegExp(`^cards/${CARD}/files/(\\d{1,12})$`), own: true, run: async (reg, [key, file]) => {
    await reg.db.prepare('DELETE FROM card_files WHERE id = ? AND card_id = ?').bind(Number(file), key).run()
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^cards/${CARD}/stop$`), own: true, run: async (reg, [key]) => { await stopRun(reg, OWNER, key); return json({ ok: true }) } },
]
