// What the connection object of a computer does with runs by itself: it sends those that waited
// for the computer, and tries a failed one again. Neither widens what the owner approved with
// the passkey: the words, the folder and the harness stay as they were.
import { record } from './audit.ts'
import { caps, refusal } from './harness-limits.ts'
import type { Job } from './link.ts'
import { changed, finishRun } from './run-state.ts'
import { token } from './util.ts'

/** A failed run is tried this many more times. */
export const RETRIES = 2
/** A run that waited longer than this for its computer is not started behind the owner's back. */
export const KEEP = 86_400
/** A harness that was stopped, timed out or could not sign in would only do the same again. */
const AGAIN = new Set(['failed', 'no_result', 'interrupted', 'lost', 'stalled'])

type Send = (job: Job) => boolean
type Kept = { id: string; card_id: string; machine: string; workspace: string; harness: string; model: string; effort: string; permission: string; session: string; prompt: string; base: string; resume: number; attempt: number; created_at: number; extra: string; title: string }

/** These say that this harness can not do the work here, however often it is asked. */
const ELSEWHERE = new Set(['auth', 'not_installed'])
const HANDOFF = 'Another assistant started on this and could not finish. Its work is in this folder: look at it first, and go on from there.'

export const extraOf = (s: string) => (s ? (JSON.parse(s) as { engine?: string; branch?: string; parent?: string; update?: boolean; settle?: boolean; into?: string; recheck?: boolean; fallback?: string }) : {})

/** The global pause and the switch of the module hold here too. */
const halted = async (db: D1Database) =>
  !!(await db.prepare("SELECT 1 FROM meta WHERE key = 'paused' AND value > 0 UNION ALL SELECT 1 FROM modules WHERE id = 'tools' AND enabled = 0").first())

async function job(db: D1Database, r: Kept): Promise<Job> {
  const { results: files } = await db.prepare('SELECT name, data FROM card_files WHERE card_id = ? ORDER BY id').bind(r.card_id).all<{ name: string; data: string }>()
  const { fallback: _, ...extra } = extraOf(r.extra)
  return { id: r.id, card: r.card_id, title: r.title, ...extra, workspace: r.workspace, harness: r.harness, prompt: r.prompt, session: r.session, resume: !!r.resume, from: r.base, model: r.model, effort: r.effort, ...(await caps(db, r.machine, r.harness)), files }
}

/** Sends what waited for this computer. */
export async function flush(db: D1Database, machine: string, send: Send, now: number) {
  const { results } = await db.prepare("SELECT r.*, c.title FROM runs r JOIN cards c ON c.id = r.card_id WHERE r.machine = ? AND r.state = 'queued' AND r.waiting = 1 ORDER BY r.created_at").bind(machine).all<Kept>()
  for (const r of results) {
    const no = now - r.created_at > KEEP ? 'expired' : (await halted(db)) ? 'agents_paused' : await refusal(db, r.machine, r.harness, r.model, now, r.id)
    if (no) { await finishRun(db, r.id, { ok: false, code: no, summary: '', denied: [] }, now); continue }
    // Claimed first: a stop or a second connection in the meantime sends nothing twice.
    const mine = await db.prepare("UPDATE runs SET waiting = 0 WHERE id = ? AND waiting = 1 AND state = 'queued'").bind(r.id).run()
    if (!mine.meta.changes) continue
    if (!send(await job(db, r))) await db.prepare('UPDATE runs SET waiting = 1 WHERE id = ?').bind(r.id).run()
    // Open pages stop saying that it waits.
    else await changed(db).run()
  }
}

/** The harness a card falls back on, if this run says it is time and the folder offers it. */
async function second(db: D1Database, r: Kept & { code: string }) {
  // As it was when the owner started it: a later edit of the card changes nothing here.
  const [harness, ...model] = (extraOf(r.extra).fallback ?? '').split(':')
  if (!harness || harness === r.harness || !(ELSEWHERE.has(r.code) || (AGAIN.has(r.code) && r.attempt >= RETRIES))) return null
  const m = await db.prepare('SELECT runs FROM machines WHERE id = ? AND enabled = 1').bind(r.machine).first<{ runs: string }>()
  const offered = m?.runs && (JSON.parse(m.runs) as { workspaces: { id: string; harness: string[] }[] }).workspaces.some((w) => w.id === r.workspace && w.harness.includes(harness))
  return offered ? { harness, model: model.join(':') } : null
}

/** Starts a failed run of the owner again, with the same harness or the one the card falls back on. */
export async function retry(db: D1Database, id: string, send: Send, now: number) {
  const r = await db.prepare(`SELECT r.*, c.title FROM runs r JOIN cards c ON c.id = r.card_id JOIN boards b ON b.id = c.board_id
    WHERE r.id = ? AND r.state = 'failed' AND r.actor = 'owner' AND r.prompt <> '' AND c.status IN ('todo', 'failed') AND c.mode = 'managed' AND b.archived_at = 0`)
    .bind(id).first<Kept & { code: string }>()
  if (!r || (await halted(db))) return
  const other = await second(db, r)
  if (!other && !(AGAIN.has(r.code) && r.attempt < RETRIES)) return
  const harness = other?.harness ?? r.harness, model = other ? other.model : r.model
  if (await refusal(db, r.machine, harness, model, now)) return
  const extra = extraOf(r.extra)
  if (harness !== 'claude') delete extra.engine
  await record(db, now, 'orbit', 'kanban.run.retry', `${r.machine}/${r.workspace} ${harness} ${other ? 'fallback' : `${r.attempt + 1}/${RETRIES}`}: ${r.title}`)
  await spawn(db, send, {
    card: r.card_id, title: r.title, machine: r.machine, workspace: r.workspace, harness, model, effort: other ? '' : r.effort,
    permission: r.permission, base: r.base, extra,
    prompt: other ? `${HANDOFF}\n\n${r.prompt}` : r.prompt,
    session: !other && r.resume ? r.session : undefined, resume: !other && !!r.resume,
    // The second harness is tried once.
    attempt: other ? RETRIES : r.attempt + 1, after: r.created_at, kind: 'run_retry',
  }, now)
}

type Spawn = { card: string; title: string; machine: string; workspace: string; harness: string; model: string; effort: string; prompt: string; extra: object; permission?: string; base?: string; session?: string; resume?: boolean; attempt?: number; after?: number; kind?: string }

/** Makes a run that the owner approved before (a retry or a part of a flow) and sends it. */
export async function spawn(db: D1Database, send: Send, s: Spawn, now: number) {
  const m = await db.prepare('SELECT runs FROM machines WHERE id = ? AND enabled = 1').bind(s.machine).first<{ runs: string }>()
  const w = m?.runs ? (JSON.parse(m.runs) as { workspaces: { id: string; harness: string[]; permission: string }[] }).workspaces.find((x) => x.id === s.workspace) : undefined
  if (!w?.harness.includes(s.harness) || (await refusal(db, s.machine, s.harness, s.model, now))) return
  const c = await db.prepare('SELECT base, status FROM cards WHERE id = ?').bind(s.card).first<{ base: string; status: string }>()
  if (!c) return
  const next: Kept = {
    id: `r_${token(8)}`, card_id: s.card, title: s.title, machine: s.machine, workspace: s.workspace, harness: s.harness, model: s.model, effort: s.effort,
    permission: s.permission ?? w.permission, session: s.session ?? (s.harness === 'claude' ? crypto.randomUUID() : ''), prompt: s.prompt, base: s.base ?? c.base,
    resume: s.resume ? 1 : 0, attempt: s.attempt ?? 0, created_at: Math.max(now, (s.after ?? 0) + 1), extra: JSON.stringify(s.extra),
  }
  try {
    await db.batch([
      // The newest run of a card is found by its time, so a retry is never as old as the run it follows.
      db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, model, effort, permission, session, state, actor, created_at, prompt, resume, attempt, base, extra) VALUES (?,?,?,?,?,?,?,?,?,'queued','owner',?,?,?,?,?,?)")
        .bind(next.id, next.card_id, next.machine, next.workspace, next.harness, next.model, next.effort, next.permission, next.session, next.created_at, next.prompt, next.resume, next.attempt, next.base, next.extra),
      db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) VALUES (?, 'orbit', ?, ?, ?)")
        .bind(s.card, s.kind ?? 'moved', s.kind ? '{}' : JSON.stringify({ from: c.status, to: 'in_progress' }), now),
      db.prepare("UPDATE cards SET status = 'in_progress', version = version + 1, updated_at = ? WHERE id = ?").bind(now, s.card),
      changed(db),
    ])
  } catch (e) {
    // Another run of this card started in the meantime.
    if (await db.prepare("SELECT 1 FROM runs WHERE card_id = ? AND state IN ('queued', 'running')").bind(s.card).first()) return
    throw e
  }
  if (!send(await job(db, next))) await db.prepare('UPDATE runs SET waiting = 1 WHERE id = ?').bind(next.id).run()
}
