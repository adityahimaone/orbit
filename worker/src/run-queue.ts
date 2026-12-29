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
type Kept = { id: string; card_id: string; machine: string; workspace: string; harness: string; model: string; effort: string; permission: string; session: string; prompt: string; base: string; resume: number; attempt: number; created_at: number }

/** The global pause and the switch of the module hold here too. */
const halted = async (db: D1Database) =>
  !!(await db.prepare("SELECT 1 FROM meta WHERE key = 'paused' AND value > 0 UNION ALL SELECT 1 FROM modules WHERE id = 'tools' AND enabled = 0").first())

async function job(db: D1Database, r: Kept): Promise<Job> {
  const { results: files } = await db.prepare('SELECT name, data FROM card_files WHERE card_id = ? ORDER BY id').bind(r.card_id).all<{ name: string; data: string }>()
  return { id: r.id, card: r.card_id, workspace: r.workspace, harness: r.harness, prompt: r.prompt, session: r.session, resume: !!r.resume, from: r.base, model: r.model, effort: r.effort, ...(await caps(db, r.machine, r.harness)), files }
}

/** Sends what waited for this computer. */
export async function flush(db: D1Database, machine: string, send: Send, now: number) {
  const { results } = await db.prepare("SELECT * FROM runs WHERE machine = ? AND state = 'queued' AND waiting = 1 ORDER BY created_at").bind(machine).all<Kept>()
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

/** Starts a failed run of the owner again, if its card still waits for that. */
export async function retry(db: D1Database, id: string, send: Send, now: number) {
  const r = await db.prepare(`SELECT r.*, c.title FROM runs r JOIN cards c ON c.id = r.card_id JOIN boards b ON b.id = c.board_id
    WHERE r.id = ? AND r.state = 'failed' AND r.actor = 'owner' AND r.prompt <> '' AND r.attempt < ? AND c.status = 'todo' AND c.mode = 'managed' AND b.archived_at = 0`)
    .bind(id, RETRIES).first<Kept & { code: string; title: string }>()
  if (!r || !AGAIN.has(r.code) || (await halted(db)) || (await refusal(db, r.machine, r.harness, r.model, now))) return
  const next: Kept = { ...r, id: `r_${token(8)}`, session: r.resume ? r.session : r.harness === 'claude' ? crypto.randomUUID() : '', attempt: r.attempt + 1, created_at: Math.max(now, r.created_at + 1) }
  await record(db, now, 'orbit', 'kanban.run.retry', `${r.machine}/${r.workspace} ${r.harness} ${next.attempt}/${RETRIES}: ${r.title}`)
  const [made] = await db.batch([
    // Only while the card is still where the failed run left it. The newest run of a card is found
    // by its time, so a retry is never as old as the run it follows.
    db.prepare(`INSERT OR IGNORE INTO runs (id, card_id, machine, workspace, harness, model, effort, permission, session, state, actor, created_at, prompt, resume, attempt, base)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'owner', ?, ?, ?, ?, ? FROM cards WHERE id = ? AND status = 'todo'`)
      .bind(next.id, r.card_id, r.machine, r.workspace, r.harness, r.model, r.effort, r.permission, next.session, next.created_at, r.prompt, r.resume, next.attempt, r.base, r.card_id),
    db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) SELECT ?, 'orbit', 'run_retry', '{}', ? WHERE changes() > 0").bind(r.card_id, now),
    db.prepare("UPDATE cards SET status = 'in_progress', version = version + 1, updated_at = ? WHERE id = ? AND status = 'todo' AND EXISTS (SELECT 1 FROM runs WHERE id = ?)").bind(now, r.card_id, next.id),
    changed(db),
  ])
  if (made.meta.changes && !send(await job(db, next))) await db.prepare('UPDATE runs SET waiting = 1 WHERE id = ?').bind(next.id).run()
}
