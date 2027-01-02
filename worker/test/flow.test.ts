import { runOffer } from '../src/link.ts'
import { body } from '../src/util.ts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advance, type Computer } from '../src/flow.ts'
import type { Job } from '../src/link.ts'
import { retry } from '../src/run-queue.ts'
import { finishRun } from '../src/run-state.ts'
import { harness } from './harness.ts'

const K = '/api/m/kanban'
let h: Awaited<ReturnType<typeof harness>>
let board: string
let sent: Job[]
let joins: string[]
let conflicts: Set<string>
const now = 1_800_000_000

const computer: Computer = {
  send: (job) => { sent.push(job); return true },
  join: async (what) => {
    const card = String(what.card)
    joins.push(card)
    return conflicts.delete(card) ? { type: 'error', code: 'merge_conflict' } : { type: 'result', result: {} }
  },
}
const card = async (over: object = {}) => (await h.call('POST', `${K}/boards/${board}/cards`, { title: 'whole', status: 'todo', mode: 'managed', ...over })).data.id as string
const status = async (id: string) => h.db.prepare('SELECT status FROM cards WHERE id = ?').bind(id).first<string>('status')
const end = async (job: Job, ok = true, code = '') => finishRun(h.db, job.id, { ok, code, summary: 'x', denied: [] }, now)

beforeEach(async () => {
  h = await harness()
  await h.signIn()
  board = (await h.call('POST', `${K}/boards`, { name: 'Work' })).data.id
  sent = []; joins = []; conflicts = new Set()
  const offer = { parallel: 3, workspaces: [{ id: 'app', harness: ['claude', 'dsh'], permission: 'accept-edits', herdr: true, flow: true }] }
  await h.db.prepare("INSERT INTO machines (id, name, public_key, runs, created_at) VALUES ('mac', 'Mac', 'k', ?, 1)").bind(JSON.stringify(offer)).run()
})
afterEach(async () => { await h.close() })

/** A flow of three parts: the second needs the first, the third stands alone. */
async function flow() {
  const whole = await card()
  await h.db.prepare("INSERT INTO flows (card_id, machine, workspace, harness, engine, state, created_at) VALUES (?, 'mac', 'app', 'claude', 'herdr', 'going', 1)").bind(whole).run()
  const parts = [await card({ title: 'a', parent: whole }), await card({ title: 'b', parent: whole }), await card({ title: 'c', parent: whole })]
  for (const p of parts) await h.db.prepare('INSERT INTO flow_tasks (card_id, flow, prompt) VALUES (?, ?, ?)').bind(p, whole, 'do it').run()
  await h.call('PUT', `${K}/cards/${parts[1]}/needs/${parts[0]}`)
  return { whole, parts }
}

describe('a card that was split', () => {
  it('runs what is free, joins what is done, and gives the whole to the owner', async () => {
    const { whole, parts: [a, b, c] } = await flow()
    await advance(h.db, whole, computer, now)
    expect(sent.map((j) => j.card)).toEqual([a, c])
    expect(sent[0]).toMatchObject({ parent: whole, engine: 'herdr', prompt: 'do it' })
    await advance(h.db, whole, computer, now)
    expect(sent).toHaveLength(2)

    await end(sent[0])
    conflicts.add(c)
    await end(sent[1])
    await advance(h.db, a, computer, now)
    // The third conflicts and is done again on top of the others; the second starts.
    expect(joins).toEqual([a, c])
    expect(sent.slice(2).map((j) => [j.card, !!j.update])).toEqual([[c, true], [b, false]])
    expect(await status(a)).toBe('done')

    await end(sent[2]); await end(sent[3])
    await advance(h.db, whole, computer, now)
    expect(sent.at(-1)).toMatchObject({ card: whole, recheck: true })
    await end(sent.at(-1)!)
    expect(await status(whole)).toBe('review')
  })

  it('stops for the owner when a part keeps conflicting or fails', async () => {
    const { whole, parts: [a] } = await flow()
    await advance(h.db, whole, computer, now)
    await end(sent[0], false, 'timeout')
    await advance(h.db, a, computer, now)
    expect(await h.db.prepare('SELECT state FROM flows').first('state')).toBe('stuck')
  })
})

describe('the fallback of a card', () => {
  it('is the one it had when the run started, and is tried once', async () => {
    const id = await card({ fallback: 'dsh' })
    await h.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, permission, session, state, actor, created_at, prompt, extra) VALUES ('r_aaaaaaaaaaa', ?, 'mac', 'app', 'claude', 'accept-edits', 's', 'running', 'owner', ?, 'task', ?)").bind(id, now, JSON.stringify({ fallback: 'dsh', engine: 'herdr' })).run()
    await h.db.prepare("UPDATE cards SET status = 'in_progress', fallback = 'cmd' WHERE id = ?").bind(id).run()
    await finishRun(h.db, 'r_aaaaaaaaaaa', { ok: false, code: 'auth', summary: '', denied: [] }, now)
    await retry(h.db, 'r_aaaaaaaaaaa', computer.send, now)
    expect(sent[0]).toMatchObject({ harness: 'dsh', resume: false })
    expect(sent[0]).not.toHaveProperty('engine')
    expect(sent[0].prompt).toContain('Another assistant')
    await finishRun(h.db, sent[0].id, { ok: false, code: 'auth', summary: '', denied: [] }, now)
    await retry(h.db, sent[0].id, computer.send, now)
    expect(sent).toHaveLength(1)
  })
})

describe('a finished card that no longer fits', () => {
  it('only settles after a merge was refused, on a computer that knows how', async () => {
    const id = await card()
    await h.db.prepare("UPDATE cards SET status = 'done' WHERE id = ?").bind(id).run()
    await h.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, permission, session, state, actor, created_at, started_at, approved_at, branch, progress) VALUES ('r_1', ?, 'mac', 'app', 'claude', 'accept-edits', '', 'done', 'owner', 1, 1, 1, 'sy/x', '')").bind(id).run()
    expect((await h.call('POST', `${K}/cards/${id}/settle`, {})).data.error).toBe('move_not_allowed')
    await h.db.prepare("UPDATE runs SET progress = '{\"conflict\":\"develop\"}' WHERE id = 'r_1'").run()
    expect((await h.call('POST', `${K}/cards/${id}/settle`, {})).data.error).toBe('link_outdated')
  })
})

describe('what a computer and a browser send', () => {
  it('keeps that the computer can settle', () => {
    expect(runOffer({ parallel: 1, workspaces: [{ id: 'app', harness: ['claude'], permission: 'accept-edits', settle: true }] })?.workspaces[0].settle).toBe(true)
  })
  it('takes an empty body where one is optional', async () => {
    const empty = () => new Request('https://x', { method: 'POST', body: '' })
    expect(await body(empty(), 64, true)).toEqual({})
    await expect(body(empty(), 64)).rejects.toThrow('bad_request')
  })
})
