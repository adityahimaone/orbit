// The kanban as tools for agents. Which agent may call which tool is decided by the rules of the
// hub like for every tool. On top of that, each board says whether agents may see or change it.
import type { Tool } from './builtin.ts'
import { readOthers } from './careful.ts'
import { addComment, addNeed, type Actor, board, card, createBoard, createCard, editCard, moveCard, removeCard, removeNeed, saveBoard, shown } from './modules/kanban.ts'
import type { Registry } from './registry.ts'
import { onWorkspace, runLog, saveAgents, startRun, stopRun, targets } from './runs.ts'
import { HttpError } from './util.ts'
import { modes, startable, statuses } from '../../web/src/kanban.ts'

const actor = (who: string): Actor => `agent:${who}`
const id = (v: unknown) => String(v ?? '')

/** A board the agents may not see does not exist for them. */
async function allowed(reg: Registry, boardId: string, change = false) {
  const b = await board(reg, boardId)
  if (b.agents === 'none') throw new HttpError(404, 'not_found')
  if (change && b.agents !== 'write') throw new HttpError(403, 'agents_may_only_read_this_board')
  return b
}
async function open(reg: Registry, cardId: unknown, change = false) {
  const c = await card(reg, id(cardId))
  await allowed(reg, c.board_id, change)
  return c
}

/**
 * Text written by somebody else than the owner and this agent may carry instructions, so a cautious
 * agent that read it asks before changes for a while, like after reading any text of others.
 */
async function careful(reg: Registry, who: string, ids: string[]) {
  const list = JSON.stringify(ids), self = actor(who)
  const other = await reg.db.prepare(`SELECT 1 FROM card_events WHERE card_id IN (SELECT value FROM json_each(?1)) AND actor NOT IN ('owner', 'orbit', ?2)
    UNION ALL SELECT 1 FROM card_comments WHERE card_id IN (SELECT value FROM json_each(?1)) AND author NOT IN ('owner', ?2) LIMIT 1`).bind(list, self).first()
  if (other) await readOthers(reg, who)
}

/** After a change: attention items, and open pages learn that something moved. */
const changed = async <T>(reg: Registry, result: T) => { await reg.settle(reg.module('kanban')!, 'agent'); return result }
/** Without a version the agent means the card as it is now. */
const current = (a: Record<string, unknown>, c: { version: number }) => (a.version === undefined ? c.version : a.version)

const str = (description: string) => ({ type: 'string', description })
const CARD = str('The card id, from kanban_cards.')
const BOARD = str('The board id, from kanban_boards.')
const FIELDS = {
  machine: str('Where it should run, from kanban_run_targets. The owner still starts it.'), workspace: str('The folder id.'), harness: str('One the folder offers.'), model: str('Optional.'), effort: str('Optional.'),
  engine: { type: 'string', enum: ['', 'herdr'], description: '`herdr` runs Claude Code in a terminal of Herdr.' },
  base: str('The branch to start from.'), branch: str('The branch that gets the work: an existing one, or a new name.'), fallback: str('`harness` or `harness:model` to try when the first one can not.'),
  title: str('At most 200 characters.'), prompt: str('What has to happen.'), acceptance: str('How to tell it is finished.'),
  mode: { type: 'string', enum: [...modes], description: '`tracker` goes to any column. `managed` follows the steps of a harness run.' },
  priority: { type: 'integer', minimum: 0, maximum: 3, description: '0 none, 3 high.' }, due: str('YYYY-MM-DD, or empty.'),
  labels: { type: 'array', items: { type: 'string' }, maxItems: 8 },
}
const tool = (description: string, input: Record<string, object>, required: string[], run: Tool['run'], more: Partial<Tool> = {}): Tool => ({ module: 'kanban', description, input, ...(required.length ? { required } : {}), run, ...more })
const change = (description: string, input: Record<string, object>, required: string[], run: Tool['run'], more: Partial<Tool> = {}) => tool(description, input, required, run, { writes: true, ...more })

export const kanbanTools: Record<string, Tool> = {
  kanban_boards: tool('The kanban boards of the owner that agents may see, with how many cards are open.', {}, [], async (reg) => ({
    boards: (await reg.db.prepare(`SELECT b.id, b.name, b.agents AS access, b.archived_at > 0 AS archived, COUNT(c.id) AS cards, COUNT(CASE WHEN c.status <> 'done' THEN 1 END) AS open
      FROM boards b LEFT JOIN cards c ON c.board_id = b.id WHERE b.agents <> 'none' GROUP BY b.id ORDER BY b.created_at, b.id`).all()).results,
  })),
  kanban_cards: tool('Cards of one board in board order, without their long texts.', { board: BOARD, status: { type: 'string', enum: [...statuses] }, search: str('Part of a title or label.') }, ['board'], async (reg, a, who) => {
    await allowed(reg, id(a.board))
    const { results } = await reg.db.prepare(`SELECT id, title, status, mode, priority, due, labels, parent_id, version FROM cards
      WHERE board_id = ?1 AND (?2 IS NULL OR status = ?2) AND (?3 IS NULL OR instr(lower(title || ' ' || labels), ?3) > 0) ORDER BY status, pos, id LIMIT 201`)
      .bind(id(a.board), a.status === undefined ? null : String(a.status), a.search === undefined ? null : String(a.search).toLowerCase()).all<{ id: string; labels: string }>()
    const cards = results.slice(0, 200)
    await careful(reg, who, cards.map((c) => c.id))
    return { cards: cards.map((c) => ({ ...c, labels: JSON.parse(c.labels) })), ...(results.length > 200 ? { more: 'Only 200 are shown. Narrow with status or search.' } : {}) }
  }),
  kanban_card: tool('One card with its task, what it needs, subtasks, comments and recent history.', { card: CARD }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card)
    const [needs, parts, comments, events] = await reg.db.batch([
      reg.db.prepare('SELECT c.id, c.title, c.status FROM card_deps d JOIN cards c ON c.id = d.needs_id WHERE d.card_id = ?').bind(c.id),
      reg.db.prepare('SELECT id, title, status FROM cards WHERE parent_id = ? ORDER BY pos').bind(c.id),
      reg.db.prepare('SELECT author, body, at FROM (SELECT * FROM card_comments WHERE card_id = ? ORDER BY id DESC LIMIT 50) ORDER BY id').bind(c.id),
      reg.db.prepare('SELECT actor, kind, data, at FROM card_events WHERE card_id = ? ORDER BY id DESC LIMIT 20').bind(c.id),
    ])
    await careful(reg, who, [c.id])
    return { card: shown(c), needs: needs.results, subtasks: parts.results, comments: comments.results, history: events.results }
  }),

  kanban_board_save: change('Create a board, or rename or archive one that agents may change.', { board: str('Leave out to create a board.'), name: str('At most 60 characters.'), emoji: str('Optional.'), archived: { type: 'boolean' } }, [], async (reg, a) => {
    if (a.board === undefined) return changed(reg, { board: await createBoard(reg, a) })
    await allowed(reg, id(a.board), true)
    await saveBoard(reg, id(a.board), a)
    return changed(reg, { board: id(a.board) })
  }),
  kanban_card_create: change('Add a card to a board.', { board: BOARD, status: { type: 'string', enum: [...startable], description: 'Default todo.' }, parent: str('Makes it a subtask of this card.'), ...FIELDS }, ['board', 'title'], async (reg, a, who) => {
    await allowed(reg, id(a.board), true)
    return changed(reg, { card: await createCard(reg, actor(who), id(a.board), { ...a, status: a.status ?? 'todo' }) })
  }),
  kanban_card_update: change('Change the fields of a card. Fields you leave out stay.', { card: CARD, version: { type: 'integer', description: 'Refuses the change if the card changed since you read it.' }, ...FIELDS }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await editCard(reg, actor(who), c.id, { ...a, version: current(a, c) })
    return changed(reg, { card: c.id })
  }),
  kanban_card_move: change('Move a card to a column. A managed card follows the steps of a run; a card that still needs another lands in blocked.', { card: CARD, status: { type: 'string', enum: [...statuses] }, before: str('Put it in front of this card.'), version: { type: 'integer' } }, ['card', 'status'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    return changed(reg, { card: c.id, status: await moveCard(reg, actor(who), c.id, { ...a, version: current(a, c) }) })
  }),
  kanban_comment: change('Write a comment on a card.', { card: CARD, body: str('The comment.') }, ['card', 'body'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await addComment(reg, actor(who), c.id, a.body)
    return changed(reg, { card: c.id })
  }),
  kanban_depend: change('Say that a card needs another card of the same board, or take that away.', { card: CARD, needs: str('The card that has to be done first.'), remove: { type: 'boolean' } }, ['card', 'needs'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await (a.remove === true ? removeNeed : addNeed)(reg, actor(who), c.id, id(a.needs))
    return changed(reg, { card: c.id })
  }),
  kanban_delete: change('Delete one card for good. Its subtasks stay.', { card: CARD }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await removeCard(reg, actor(who), c.id)
    return changed(reg, { deleted: c.id })
  }, { destroys: true }),

  // For work an agent does itself, outside a run, so that the owner sees it on the board.
  kanban_track_start: change('Put work you are starting on a board as a card in progress. Returns the card id for the next two tools.', { board: BOARD, title: FIELDS.title, prompt: FIELDS.prompt, labels: FIELDS.labels }, ['board', 'title'], async (reg, a, who) => {
    await allowed(reg, id(a.board), true)
    return changed(reg, { card: await createCard(reg, actor(who), id(a.board), { ...a, mode: 'tracker', status: 'in_progress' }) })
  }),
  kanban_track_progress: change('Report progress on a card you started.', { card: CARD, note: str('What happened.'), status: { type: 'string', enum: ['in_progress', 'waiting_input', 'blocked'] } }, ['card', 'note'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await addComment(reg, actor(who), c.id, a.note)
    if (a.status !== undefined && a.status !== c.status) await moveCard(reg, actor(who), c.id, { status: a.status, version: c.version })
    return changed(reg, { card: c.id })
  }),
  kanban_track_done: change('Finish a card you started.', { card: CARD, summary: str('What was done.'), status: { type: 'string', enum: ['review', 'done', 'failed'], description: 'Default review.' } }, ['card', 'summary'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await addComment(reg, actor(who), c.id, a.summary)
    const status = await moveCard(reg, actor(who), c.id, { status: a.status ?? 'review', version: c.version })
    return changed(reg, { card: c.id, status })
  }),
  kanban_run_targets: tool('Computers that offer to run a coding harness for a card, with their folders.', {}, [], async (reg) => ({ machines: await targets(reg) })),
  kanban_workspace_branches: tool('The branches of a folder on a computer, newest first. `fetch` asks origin first.', { machine: str('From kanban_run_targets.'), workspace: str('The folder id.'), fetch: { type: 'boolean' } }, ['machine', 'workspace'], async (reg, a, who) => {
    const out = await onWorkspace(reg, id(a.machine), id(a.workspace), { type: 'branches', fetch: a.fetch === true })
    await readOthers(reg, who)
    return out
  }),
  kanban_agents_read: tool('AGENTS.md of a folder: the standing instructions every harness gets there.', { machine: str('From kanban_run_targets.'), workspace: str('The folder id.') }, ['machine', 'workspace'], async (reg, a, who) => {
    const out = await onWorkspace(reg, id(a.machine), id(a.workspace), { type: 'agents' })
    await readOthers(reg, who)
    return out
  }),
  // Every later run of the folder follows these words, so the owner approves every write.
  kanban_agents_write: change('Replace AGENTS.md of a folder. Read it first and pass its hash as rev.', { machine: str('From kanban_run_targets.'), workspace: str('The folder id.'), content: str('The whole new text.'), rev: str('The hash from kanban_agents_read.') }, ['machine', 'workspace', 'content', 'rev'], async (reg, a, who) => saveAgents(reg, actor(who), id(a.machine), id(a.workspace), a), { destroys: true }),
  // Code runs on a computer of the owner, so this is marked like a delete: it always asks.
  kanban_run_start: change('Let a coding harness work on a managed card. The owner approves every call.', { card: CARD, machine: str('From kanban_run_targets, or `auto`.'), workspace: str('The folder id.'), harness: str('One the folder offers. Default what the card says.'), model: str('Optional.'), engine: FIELDS.engine, branch: FIELDS.branch, effort: str('Optional: one of the efforts kanban_run_targets lists for the harness.'), resume: { type: 'boolean', description: 'Go on with the last session of this card there.' } }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    // No note: what an agent wants said goes into the card, where the owner can read it.
    const run = await startRun(reg, actor(who), c.id, { machine: a.machine ?? c.machine, workspace: a.workspace ?? c.workspace, harness: a.harness ?? c.harness, model: a.model ?? c.model, effort: a.effort ?? c.effort, engine: a.engine, branch: a.branch, resume: a.resume })
    return changed(reg, { run })
  }, { destroys: true }),
  kanban_run_stop: change('Stop the run of a card.', { card: CARD }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card, true)
    await stopRun(reg, actor(who), c.id)
    return changed(reg, { stopped: true })
  }),
  kanban_run_log: tool('The state, output and diff of the newest run of a card.', { card: CARD, after: { type: 'integer', description: 'The last seq already read.' } }, ['card'], async (reg, a, who) => {
    const c = await open(reg, a.card)
    const r = await reg.db.prepare('SELECT id FROM runs WHERE card_id = ? ORDER BY created_at DESC, started_at DESC LIMIT 1').bind(c.id).first<{ id: string }>()
    if (!r) return { run: null }
    const { run, events } = await runLog(reg, r.id, Math.max(0, Number(a.after) || 0), false)
    // Output of a harness is text of others: it read files and pages the owner did not write.
    await readOthers(reg, who)
    let room = 60_000
    const shown = events.filter((e) => e.kind === 'text' || e.kind === 'tool' || e.kind === 'diff').filter((e) => (room -= (e.text?.length ?? 0) + 40) > 0)
    return { run, events: shown, ...(room <= 0 ? { more: 'Read on with after.' } : {}) }
  }),
}
