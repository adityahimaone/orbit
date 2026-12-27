// What a run does to its card. Both the pages and the computer's connection object use this,
// so it needs nothing but the database.
import { noticeStmt } from './notices.ts'
import { questionOf } from './questions.ts'

export const ACTIVE = "('queued', 'running')"
/** A card that failed this many times in a row is moved to Failed, to be looked at. */
export const MAX_FAILS = 3

export type End = { ok: boolean; code: string; summary: string; denied: string[]; usage?: object; session?: string; question?: { question: string; options: string[] } | null }

/** Tells open pages to read again, as Registry.changed does. */
export const changed = (db: D1Database) => db.prepare("INSERT INTO meta VALUES ('rev', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1")

/** Ends a run once. A second end of the same run changes nothing. */
export async function finishRun(db: D1Database, id: string, end: End, now: number) {
  const state = end.ok ? 'done' : end.code === 'stopped' ? 'stopped' : 'failed'
  const asks = end.ok && end.question ? JSON.stringify(questionOf(end.summary, end.question)) : ''
  // Claude Code takes the session id it is given; the other harnesses say theirs at the end.
  const r = await db.prepare(`UPDATE runs SET state = ?, code = ?, summary = ?, denied = ?, usage = ?, question = ?, session = CASE WHEN ? <> '' THEN ? ELSE session END, ended_at = ? WHERE id = ? AND state IN ${ACTIVE}`)
    .bind(state, end.ok ? '' : end.code, asks ? end.summary.replace(/```question[ \t]*\n[\s\S]*?\n[ \t]*```/g, '').trim() : end.summary, JSON.stringify(end.denied), end.usage ? JSON.stringify(end.usage) : '', asks, end.session ?? '', end.session ?? '', now, id).run()
  if (!r.meta.changes) return
  const run = (await db.prepare('SELECT r.card_id, c.title FROM runs r JOIN cards c ON c.id = r.card_id WHERE r.id = ?').bind(id).first<{ card_id: string; title: string }>())!
  const { results } = await db.prepare('SELECT state FROM runs WHERE card_id = ? ORDER BY created_at DESC, started_at DESC LIMIT ?').bind(run.card_id, MAX_FAILS).all<{ state: string }>()
  const fails = results.length === MAX_FAILS && results.every((x) => x.state === 'failed')
  const open = "EXISTS (SELECT 1 FROM card_deps d JOIN cards n ON n.id = d.needs_id WHERE d.card_id = cards.id AND n.status <> 'done')"
  const to = asks ? "'waiting_input'" : state === 'done' ? "'review'" : fails ? "'failed'" : `CASE WHEN ${open} THEN 'blocked' ELSE 'todo' END`
  await db.batch([
    // Only a card that still shows the run as going on is moved: the owner's own move stands.
    db.prepare(`UPDATE cards SET status = ${to}, version = version + 1, updated_at = ? WHERE id = ? AND status = 'in_progress'`).bind(now, run.card_id),
    db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) SELECT id, 'orbit', 'moved', json_object('from', 'in_progress', 'to', status), ? FROM cards WHERE id = ? AND changes() > 0").bind(now, run.card_id),
    db.prepare("INSERT INTO card_events (card_id, actor, kind, data, at) VALUES (?, 'orbit', ?, '{}', ?)").bind(run.card_id, `run_${state}`, now),
    // A stop is somebody's own action, so only an end nobody chose is news.
    ...(state === 'stopped' ? [] : [noticeStmt(db, now, { category: 'agents', module: 'kanban', level: state === 'failed' ? 'warn' : 'info', code: asks ? 'run_asks' : `run_${state}`, params: { title: run.title }, key: `run:${run.card_id}`, href: '/kanban/runs' })]),
    changed(db),
  ])
}
