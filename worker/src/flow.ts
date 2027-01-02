// A card that was split into parts. The owner approved the parts once, with the passkey; this
// starts each part when what it needs is done, joins its work into the card's own worktree on
// the computer, and gives the whole to the owner for one review. In Herdr each part is a tab.
import type { Answer, Job } from './link.ts'
import { noticeStmt } from './notices.ts'
import { changed } from './run-state.ts'
import { spawn } from './run-queue.ts'

export type Computer = { send: (job: Job) => boolean; join: (what: Record<string, unknown>) => Promise<Answer> }
export type Flow = { card_id: string; machine: string; workspace: string; harness: string; model: string; effort: string; engine: string; state: string }
type Part = { card_id: string; prompt: string; tries: number; joined: number; status: string; title: string; active: number; started: number; open: number }

/** A part that conflicts with another is done again this many times, on top of the other's work. */
const REDO = 1

/** The flow a card belongs to, as a part of it or as the whole. */
export const flowOf = (db: D1Database, card: string) =>
  db.prepare('SELECT * FROM flows WHERE card_id = (SELECT flow FROM flow_tasks WHERE card_id = ?1) OR card_id = ?1').bind(card).first<Flow>()

const parts = async (db: D1Database, flow: string) => (await db.prepare(`SELECT t.card_id, t.prompt, t.tries, t.joined, c.status, c.title,
    EXISTS (SELECT 1 FROM runs r WHERE r.card_id = t.card_id AND r.state IN ('queued', 'running')) AS active,
    EXISTS (SELECT 1 FROM runs r WHERE r.card_id = t.card_id) AS started,
    EXISTS (SELECT 1 FROM card_deps d JOIN cards n ON n.id = d.needs_id WHERE d.card_id = t.card_id AND n.status <> 'done') AS open
  FROM flow_tasks t JOIN cards c ON c.id = t.card_id WHERE t.flow = ? ORDER BY c.pos, c.id`).bind(flow).all<Part>()).results

const move = (db: D1Database, card: string, from: string, to: string, now: number) => [
  db.prepare('UPDATE cards SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND status = ?').bind(to, now, card, from),
  db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) SELECT ?, 'orbit', 'moved', json_object('from', ?, 'to', ?), ? WHERE changes() > 0").bind(card, from, to, now),
  changed(db),
]

async function stuck(db: D1Database, f: Flow, title: string, now: number) {
  const r = await db.prepare("UPDATE flows SET state = 'stuck' WHERE card_id = ? AND state = 'going'").bind(f.card_id).run()
  if (r.meta.changes) await db.batch([noticeStmt(db, now, { category: 'agents', module: 'kanban', level: 'warn', code: 'run_failed', params: { title }, key: `flow:${f.card_id}`, href: '/kanban/runs' }), changed(db)])
}

/** Takes a flow as far as it can go now. Calling it again does no harm. */
export async function advance(db: D1Database, card: string, on: Computer, now: number) {
  const f = await flowOf(db, card)
  if (!f || f.state === 'stopped' || f.state === 'done') return
  const halted = await db.prepare("SELECT 1 FROM meta WHERE key = 'paused' AND value > 0 UNION ALL SELECT 1 FROM modules WHERE id = 'tools' AND enabled = 0").first()
  if (halted) return
  const to = { machine: f.machine, workspace: f.workspace, harness: f.harness, model: f.model, effort: f.effort }
  const engine = f.engine ? { engine: f.engine } : {}

  // First what is finished is joined, so that the next part starts on top of it.
  for (const p of await parts(db, f.card_id)) {
    if (p.joined || p.active || p.status !== 'review') continue
    const a = await on.join({ type: 'review', action: 'join', workspace: f.workspace, card: p.card_id, parent: f.card_id, title: p.title })
    if (a.type === 'result') {
      await db.batch([db.prepare('UPDATE flow_tasks SET joined = 1 WHERE card_id = ?').bind(p.card_id), ...move(db, p.card_id, 'review', 'done', now)])
    } else if ((a.code === 'merge_conflict' || a.code === 'conflict_marks') && p.tries <= REDO) {
      await db.prepare('UPDATE flow_tasks SET tries = tries + 1 WHERE card_id = ?').bind(p.card_id).run()
      await spawn(db, on.send, { ...to, card: p.card_id, title: p.title, extra: { ...engine, parent: f.card_id, update: true },
        prompt: `${p.prompt}\n\nOther parts were finished while you worked, and their changes are now in this folder. Where git left conflict marks, settle them so that both pieces of work stay.` }, now)
    } else if (a.code === 'merge_conflict' || a.code === 'conflict_marks') return void await stuck(db, f, p.title, now)
    // Anything else, such as a computer that is away, is tried again at the next step.
  }

  const all = await parts(db, f.card_id)
  for (const p of all) {
    if (p.joined || p.active) continue
    if (!p.started && !p.open && (p.status === 'todo' || p.status === 'blocked')) {
      await db.prepare('UPDATE flow_tasks SET tries = 1 WHERE card_id = ?').bind(p.card_id).run()
      await spawn(db, on.send, { ...to, card: p.card_id, title: p.title, prompt: p.prompt, extra: { ...engine, parent: f.card_id } }, now)
    // A run of this part ended and left it where it was: every retry is used up, or it was stopped.
    } else if (p.started && (p.status === 'todo' || p.status === 'failed')) await stuck(db, f, p.title, now)
  }
  if (!all.length || !all.every((p) => p.joined)) return
  // The whole is checked once more, with everything in it, and then waits for the owner.
  const c = await db.prepare('SELECT title, branch FROM cards WHERE id = ?').bind(f.card_id).first<{ title: string; branch: string }>()
  const mine = await db.prepare("UPDATE flows SET state = 'done' WHERE card_id = ? AND state IN ('going', 'stuck')").bind(f.card_id).run()
  if (!mine.meta.changes || !c) return
  await spawn(db, on.send, { ...to, card: f.card_id, title: c.title, prompt: '', extra: { recheck: true, ...(c.branch ? { branch: c.branch } : {}) } }, now)
}
