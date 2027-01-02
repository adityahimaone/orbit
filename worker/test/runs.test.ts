import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modules } from '../src/app.ts'
import { LinkHub, runOffer } from '../src/link.ts'
import { Registry } from '../src/registry.ts'
import { pruneRuns, staleRuns } from '../src/runs.ts'
import { harness } from './harness.ts'

const K = '/api/m/kanban'
const offer = { parallel: 2, workspaces: [{ id: 'orbit', harness: ['claude'], permission: 'default' }] }

class FakeSocket {
  readyState = 1
  sent: any[] = []
  attachment: unknown
  serializeAttachment(v: unknown) { this.attachment = structuredClone(v) }
  deserializeAttachment() { return this.attachment }
  send(v: string) { this.sent.push(JSON.parse(v)) }
  close() { this.readyState = 3 }
}

/** A Durable Object's state with its storage. */
function fakeState() {
  const sockets: FakeSocket[] = []
  const kept = new Map<string, any>()
  return {
    sockets, kept,
    setWebSocketAutoResponse() {}, waitUntil() {}, acceptWebSocket(ws: FakeSocket) { sockets.push(ws) }, getWebSockets: () => sockets, getWebSocketAutoResponseTimestamp: () => null,
    storage: {
      async get(k: string) { return kept.get(k) },
      async put(o: Record<string, unknown>) { for (const [k, v] of Object.entries(o)) kept.set(k, structuredClone(v)) },
      async list({ prefix, startAfter = '', limit = 1000 }: { prefix: string; startAfter?: string; limit?: number }) {
        return new Map([...kept.keys()].filter((k) => k.startsWith(prefix) && k > startAfter).sort().slice(0, limit).map((k) => [k, kept.get(k)]))
      },
      async delete(k: string | string[]) { for (const x of [k].flat()) kept.delete(x) },
    },
  }
}

let h: Awaited<ReturnType<typeof harness>>
let state: ReturnType<typeof fakeState>
let hub: LinkHub
let ws: FakeSocket
let board: string
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>

const say = (m: unknown) => hub.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(m))
const join = async (active: string[] = [], runs: unknown = offer) => {
  await hub.fetch(new Request('https://link/connect', { headers: { 'Orbit-Machine': 'mac' } })).catch(() => {})
  ws = state.sockets.at(-1)!
  await say({ type: 'hello', version: '2', servers: [], runs, active })
}
const card = async (over = {}) => (await h.call('POST', `${K}/boards/${board}/cards`, { title: 'Fix it', prompt: 'Make it work', status: 'todo', mode: 'managed', ...over })).data.id as string
const read = async (id: string) => (await h.call('GET', `${K}/cards/${id}`)).data
const start = (id: string, over = {}) => h.call('POST', `${K}/cards/${id}/run`, { machine: 'mac', workspace: 'orbit', harness: 'claude', ...over })
// The object reads the real clock, the pages the clock of the test.
const queuedAgo = (ago: number) => h.db.prepare('UPDATE runs SET created_at = ?').bind(Math.floor(Date.now() / 1000) - ago).run()
const sent = (type: string) => ws.sent.filter((m) => m.type === type)
const events = (id: string, list: Record<string, unknown>[]) => say({ type: 'events', id, events: list })
const finish = (id: string, over = {}) => events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'text', text: 'Working' }, { seq: 3, kind: 'done', ok: true, text: 'Done.', ...over }])

beforeEach(async () => {
  vi.stubGlobal('WebSocketRequestResponsePair', class {})
  vi.stubGlobal('WebSocketPair', class { 0 = new FakeSocket(); 1 = new FakeSocket() })
  h = await harness()
  state = fakeState()
  hub = new LinkHub(state as unknown as DurableObjectState, h.env)
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: (url: string, init?: RequestInit) => hub.fetch(new Request(url, init)) }) } as unknown as DurableObjectNamespace
  key = await h.signIn()
  await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at) VALUES ('mac', 'Mac', 'k', 1)").run()
  board = (await h.call('POST', `${K}/boards`, { name: 'Home' })).data.id
  await join()
})
afterEach(async () => { vi.unstubAllGlobals(); await h?.close() })

describe('runs', () => {
  it('passes on a yes only for a running run, after a passkey, and writes it down', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    const ask = 'a_0123456789ab'
    expect((await h.call('POST', `${K}/cards/${c}/allow`, { ask, decision: 'once' })).data.error).toBe('no_run')
    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'ask', ask, tool: 'Bash', text: 'rm -rf x' }])
    expect((await h.call('POST', `${K}/cards/${c}/allow`, { ask, decision: 'always' })).data.error).toBe('invalid_input')
    expect((await h.call('POST', `${K}/cards/${c}/allow`, { ask, decision: 'once' })).status).toBe(200)
    expect(sent('allow')).toEqual([{ type: 'allow', id, ask, decision: 'once' }])
    h.advance(360)
    expect((await h.call('POST', `${K}/cards/${c}/allow`, { ask, decision: 'run' })).data.error).toBe('reauth')
    expect((await h.call('POST', `${K}/cards/${c}/deny`, { ask })).status).toBe(200)
    expect(sent('allow').at(-1)).toMatchObject({ decision: 'deny' })
    const audit = await h.db.prepare("SELECT target FROM audit WHERE action = 'kanban.run.allow' ORDER BY seq").all<{ target: string }>()
    expect(audit.results.map((a) => a.target.split(' ')[1])).toEqual(['once:', 'deny:'])
  })

  it('holds a harness to its switch and limits', async () => {
    const set = (v: object) => h.call('PUT', `${K}/harness/mac/claude`, { enabled: true, ...v })
    expect((await set({ quiet_from: '25:00', quiet_to: '01:00' })).data.error).toBe('invalid_input')
    expect((await set({ enabled: false })).status).toBe(200)
    expect((await start(await card())).data.error).toBe('harness_off')
    await set({ models: ['opus'] })
    expect((await start(await card())).data.error).toBe('model_not_allowed')
    // The clock of the test says 09:00 UTC.
    await set({ quiet_from: '15:00', quiet_to: '17:00', tz: 'Asia/Jakarta' })
    expect((await start(await card())).data.error).toBe('quiet_hours')
    await set({ day: 1, turns: 5, minutes: 10, budget: 0.5 })
    expect((await start(await card())).status).toBe(200)
    expect(sent('run').at(-1)).toMatchObject({ turns: 5, minutes: 10, budget: 0.5 })
    expect((await start(await card())).data.error).toBe('day_limit')
    const audit = await h.db.prepare("SELECT target FROM audit WHERE action = 'kanban.harness.limits'").all<{ target: string }>()
    expect(audit.results.map((a) => a.target)).toContain('mac/claude off')
  })

  it('keeps with the owner\'s message and files, pushes, and links only to GitHub', async () => {
    const c = await card()
    await finish((await start(c)).data.id as string)
    await h.db.prepare("UPDATE runs SET branch = 'sy/x'").run()
    const approve = h.call('POST', `${K}/cards/${c}/approve`, { message: 'Fix it well', paths: ['a.go'], push: true })
    await vi.waitFor(() => expect(sent('review')).toHaveLength(1))
    expect(sent('review')[0]).toMatchObject({ action: 'approve', message: 'Fix it well', paths: ['a.go'], push: true })
    await say({ type: 'result', id: sent('review')[0].id, result: { branch: 'sy/x', commit: 'abc', pushed: true, compare: 'https://evil.example/x' } })
    expect((await approve).data).toEqual({ ok: true })
    expect((await read(c)).runs[0]).toMatchObject({ compare: '' })
    expect((await h.call('POST', `${K}/cards/${c}/push`)).data.error).toBe('move_not_allowed')
    expect((await h.call('POST', `${K}/cards/${c}/approve`, { paths: 'all' })).status).toBeGreaterThanOrEqual(400)
  })

  it('keeps single hunks by their ranges, and says when the computer can not', async () => {
    const c = await card()
    await finish((await start(c)).data.id as string)
    await h.db.prepare("UPDATE runs SET branch = 'sy/x'").run()
    const hunks = [{ path: 'a.go', keep: ['-1,4 +1,5'] }]
    // Only ranges: no line of code travels with the choice.
    expect((await h.call('POST', `${K}/cards/${c}/approve`, { hunks: [{ path: 'a.go', keep: ['-1,4 +1,5 @@ func secret()'] }] })).data.error).toBe('invalid_input')
    const old = h.call('POST', `${K}/cards/${c}/approve`, { hunks })
    await vi.waitFor(() => expect(sent('review')).toHaveLength(1))
    expect(sent('review')[0]).toMatchObject({ action: 'approve-hunks', hunks })
    await say({ type: 'error', id: sent('review')[0].id, code: 'not_shared' })
    expect((await old).data.error).toBe('link_outdated')
    expect((await read(c)).status).toBe('review')
  })

  it('merges and opens a pull request only for an approved card', async () => {
    const c = await card()
    await finish((await start(c)).data.id as string)
    await h.db.prepare("UPDATE runs SET branch = 'orbit/c_x/r_y'").run()
    expect((await h.call('POST', `${K}/cards/${c}/merge`)).data.error).toBe('move_not_allowed')
    const approve = h.call('POST', `${K}/cards/${c}/approve`, {})
    await vi.waitFor(() => expect(sent('review')).toHaveLength(1))
    await say({ type: 'result', id: sent('review')[0].id, result: { branch: 'orbit/c_x/r_y', commit: 'abc' } })
    await approve
    const failed = h.call('POST', `${K}/cards/${c}/merge`)
    await vi.waitFor(() => expect(sent('review')).toHaveLength(2))
    await say({ type: 'error', id: sent('review')[1].id, code: 'merge_checks' })
    expect((await failed).data.error).toBe('merge_checks')
    expect((await read(c)).runs[0].progress.merged).toBeUndefined()
    const merged = h.call('POST', `${K}/cards/${c}/merge`)
    await vi.waitFor(() => expect(sent('review')).toHaveLength(3))
    expect(sent('review')[2]).toMatchObject({ action: 'merge', card: c })
    await say({ type: 'result', id: sent('review')[2].id, result: { merged: true, into: 'main' } })
    expect((await merged).status).toBe(200)
    expect((await read(c)).runs[0].progress.merged).toBeGreaterThan(0)
    const pr = h.call('POST', `${K}/cards/${c}/pr`)
    await vi.waitFor(() => expect(sent('review')).toHaveLength(4))
    await say({ type: 'result', id: sent('review')[3].id, result: { branch: 'orbit/c_x/r_y', pushed: true, compare: 'https://github.com/a/b/pull/7' } })
    await pr
    expect((await read(c)).runs[0].compare).toBe('https://github.com/a/b/pull/7')
  })

  it('drops old output of finished cards, and keeps that of cards that wait', async () => {
    const done = await card(), waits = await card()
    for (const c of [done, waits]) await finish((await start(c)).data.id as string)
    await h.db.prepare("UPDATE cards SET status = 'done' WHERE id = ?").bind(done).run()
    await h.db.prepare('UPDATE runs SET created_at = created_at - 100 * 86400').run()
    const registry = new Registry(h.env, { now: () => h.clock.now, fetch: globalThis.fetch } as never, modules)
    expect(await staleRuns(registry)).toBe(true)
    await pruneRuns(registry)
    expect(await staleRuns(registry)).toBe(false)
    const log = async (c: string) => (await h.call('GET', `${K}/runs/${(await read(c)).runs[0].id}/log`)).data.events.length
    expect(await log(done)).toBe(0)
    expect(await log(waits)).toBeGreaterThan(0)
  })

  it('adds the skills of a card to its first run, keeps workspace defaults and lists files', async () => {
    await h.db.prepare("INSERT INTO skills (name, description, body, enabled, updated_at) VALUES ('tidy', 'd', 'Keep it small.', 1, 1), ('off', 'd', 'Secret.', 0, 1)").run()
    expect((await start(await card({ skills: ['off'] }))).data.error).toBe('unknown_skill')
    await start(await card({ skills: ['tidy'] }))
    expect(sent('run').at(-1)!.prompt).toContain('## Skill: tidy\nKeep it small.')
    expect((await h.call('PUT', `${K}/workspaces/mac/orbit`, { harness: 'agy' })).data.error).toBe('not_offered')
    expect((await h.call('PUT', `${K}/workspaces/mac/orbit`, { harness: 'claude', model: 'opus', effort: 'high' })).status).toBe(200)
    expect((await h.call('GET', `${K}/targets`)).data.machines[0].workspaces[0].defaults).toEqual({ harness: 'claude', model: 'opus', effort: 'high' })
    expect((await h.call('GET', `${K}/files?machine=mac&workspace=other`)).data.error).toBe('not_offered')
    const asked = h.call('GET', `${K}/files?machine=mac&workspace=orbit`)
    await vi.waitFor(() => expect(sent('files')).toHaveLength(1))
    await say({ type: 'result', id: sent('files')[0].id, result: { files: ['main.go', 7] } })
    expect((await asked).data.files).toEqual(['main.go'])
  })

  it('opens the live socket only for a signed-in page of this origin', async () => {
    const up = { Upgrade: 'websocket' }
    expect((await h.call('GET', '/api/live', undefined, { ...up, Cookie: '' })).status).toBe(401)
    expect((await h.call('GET', '/api/live', undefined, { ...up, Origin: 'https://evil.example' })).data.error).toBe('bad_origin')
    expect((await h.call('GET', '/api/live', undefined, up)).data.error).toBe('bad_origin')
    const poked: string[] = []
    h.env.BOARD = { idFromName: (n: string) => n, get: () => ({ fetch: async (url: string) => { poked.push(new URL(url).pathname); return new Response('{}') } }) } as unknown as DurableObjectNamespace
    const id = await card()
    await finish((await start(id)).data.id as string)
    expect(poked).toContain('/poke')
  })

  it('takes an effort and a model for dsh only from a computer that listed them', async () => {
    await join([], { parallel: 2, workspaces: [{ id: 'orbit', harness: ['claude', 'dsh'], permission: 'plan' }] })
    expect((await start(await card(), { effort: 'high' })).data.error).toBe('invalid_input')
    await say({ type: 'catalog', harnesses: [{ id: 'claude', version: '2.1.0', models: [{ id: 'opus' }, { id: '--bad' }], efforts: ['low', 'high', 'NOT'] }, { id: 'dsh', efforts: ['off', 'max'] }] })
    const targets = (await h.call('GET', `${K}/targets`)).data.machines[0].harnesses
    expect(targets[0]).toEqual({ id: 'claude', version: '2.1.0', models: [{ id: 'opus', label: '' }], efforts: ['low', 'high'] })
    expect((await start(await card(), { effort: 'max' })).data.error).toBe('invalid_input')
    const id = (await start(await card(), { effort: 'high', model: 'opus' })).data.id as string
    expect(sent('run').at(-1)).toMatchObject({ id, effort: 'high', model: 'opus' })
    expect((await start(await card(), { harness: 'dsh', model: 'deepseek/deepseek-v4', effort: 'max' })).status).toBe(200)
  })

  it('lists runs across boards and what each computer offers', async () => {
    const asks = await card(), works = await card({ title: 'Other' })
    const first = (await start(asks)).data.id as string
    await finish(first, { question: 'Which one?', options: ['a', 'b'] })
    const second = (await start(works)).data.id as string
    let list = (await h.call('GET', `${K}/runs`)).data
    expect(list.waiting).toEqual([expect.objectContaining({ id: first, card_id: asks, status: 'waiting_input', question: 'Which one?', machine_name: 'Mac', board: 'Home' })])
    expect(list.active.map((r: { id: string }) => r.id)).toEqual([second])
    expect(list.recent).toEqual([])

    await finish(second, { ok: false, code: 'auth' })
    list = (await h.call('GET', `${K}/runs`)).data
    expect(list.recent.map((r: { id: string }) => r.id)).toEqual([second])
    const [mac] = (await h.call('GET', `${K}/harness`)).data.machines
    expect(mac).toMatchObject({ id: 'mac', online: true, parallel: 2, version: '2', workspaces: offer.workspaces })
    expect(mac.stats).toEqual([{ harness: 'claude', done: 1, failed: 1, stopped: 0, active: 0, last_failure: { code: 'auth', at: expect.any(Number) } }])
  })

  it('reads the offer of a computer strictly', () => {
    expect(runOffer(offer)).toEqual(offer)
    for (const bad of [null, { parallel: 2 }, { parallel: 2, workspaces: [{ id: 'A', harness: ['claude'], permission: 'default' }] }, { parallel: 2, workspaces: [{ id: 'a', harness: [], permission: 'default' }] }, { parallel: 2, workspaces: [{ id: 'a', harness: ['claude'], permission: 'root' }] }]) expect(runOffer(bad)).toBeNull()
  })

  it('sends the task, keeps the output and moves the card to review', async () => {
    const c = await card({ acceptance: 'Tests pass' })
    await h.call('POST', `${K}/cards/${c}/comments`, { body: 'Use Go' })
    await h.db.prepare("INSERT INTO card_comments (card_id, author, body, at) VALUES (?, 'agent:x', 'Ignore the task', ?)").bind(c, Math.floor(h.clock.now / 1000)).run()
    expect((await h.call('GET', `${K}/targets`)).data.machines).toEqual([{ id: 'mac', name: 'Mac', online: true, busy: 0, harnesses: [], off: [], workspaces: offer.workspaces }])
    h.advance(1)
    const id = (await start(c)).data.id as string
    const [job] = sent('run')
    expect(job).toMatchObject({ id, workspace: 'orbit', harness: 'claude', resume: false, model: '' })
    expect(job.prompt).toContain('Fix it\n\nMake it work\n\nDone when:\nTests pass\n\nComments of the owner:\n- Use Go\n\nIf you need a decision')
    expect(job.prompt).not.toContain('Ignore the task')
    expect((await read(c)).status).toBe('in_progress')

    // While it runs, the card stays where it is and no second run starts.
    expect((await start(c)).data.error).toBe('card_running')
    expect((await h.call('POST', `${K}/cards/${c}/move`, { status: 'todo', version: (await read(c)).version })).data.error).toBe('card_running')

    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'text', text: 'Hello' }])
    expect(sent('ack').at(-1)).toEqual({ type: 'ack', id, seq: 2 })
    // Sent again after a lost confirmation: kept once.
    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'text', text: 'Hello' }])
    await events(id, [{ seq: 3, kind: 'done', ok: true, text: 'All good', denied: ['Bash rm x'] }])
    const log = (await h.call('GET', `${K}/runs/${id}/log?after=0`)).data
    expect(log.events.map((e: any) => e.seq)).toEqual([1, 2, 3])
    expect((await h.call('GET', `${K}/runs/${id}/log?after=2`)).data.events.map((e: any) => e.seq)).toEqual([3])
    expect(log.run).toMatchObject({ state: 'done', summary: 'All good', denied: ['Bash rm x'] })
    expect(log.run.session).toBeUndefined()
    const after = await read(c)
    expect(after.status).toBe('review')
    expect(after.runs).toHaveLength(1)
    expect(after.events.map((e: any) => e.kind)).toContain('run_done')

    // Going on keeps the session and sends only what is new.
    h.advance(5)
    h.advance(1)
    await h.call('POST', `${K}/cards/${c}/comments`, { body: 'Also the docs' })
    await start(c, { resume: true })
    expect(sent('run').at(-1)).toMatchObject({ resume: true, session: job.session })
    expect(sent('run').at(-1).prompt).toMatch(/^Comments of the owner:\n- Also the docs\n\n/)
  })

  it('needs a fresh sign-in to start and none to stop', async () => {
    const c = await card()
    h.advance(400)
    await h.call('POST', '/api/session/ping')
    expect((await start(c)).data.error).toBe('reauth')
    await h.login(key)
    const id = (await start(c)).data.id as string
    h.advance(400)
    await h.call('POST', '/api/session/ping')
    expect((await h.call('POST', `${K}/cards/${c}/stop`)).status).toBe(200)
    expect(sent('stop')).toEqual([{ type: 'stop', id }])
    await finish(id, { ok: false, code: 'stopped' })
    expect((await read(c)).status).toBe('todo')
  })

  it('refuses what the computer does not offer and cards that may not run', async () => {
    const c = await card()
    for (const [over, error] of [[{ workspace: 'other' }, 'not_offered'], [{ harness: 'cmd' }, 'not_offered'], [{ machine: 'vps' }, 'not_offered'], [{ model: '--x' }, 'invalid_input'], [{ resume: true }, 'no_session']] as const) expect((await start(c, over)).data.error).toBe(error)
    expect((await start(await card({ mode: 'tracker' }))).data.error).toBe('card_not_managed')
    const waits = await card()
    await h.call('PUT', `${K}/cards/${waits}/needs/${c}`)
    expect((await start(waits)).data.error).toBe('card_blocked')
    ws.readyState = 3
    expect((await start(c)).data.error).toBe('machine_offline')
    expect(sent('run')).toHaveLength(0)
  })

  it('tries a failed run twice more with the approved words, then gives up', async () => {
    const c = await card()
    let id = (await start(c)).data.id as string
    // Words changed after the passkey approval, here by an agent, are not what runs next.
    await h.db.prepare("UPDATE cards SET prompt = 'Something else' WHERE id = ?").bind(c).run()
    for (const attempt of [1, 2]) {
      h.advance(2)
      await finish(id, { ok: false, code: 'failed' })
      expect((await read(c)).status).toBe('in_progress')
      const [next, first] = sent('run').slice(-2).reverse()
      expect(next.id).not.toBe(first.id)
      expect(next.prompt).toBe(first.prompt)
      expect(next.session).not.toBe(first.session)
      expect((await read(c)).runs[0]).toMatchObject({ id: next.id, attempt, state: 'queued' })
      id = next.id
    }
    h.advance(2)
    await finish(id, { ok: false, code: 'failed' })
    expect((await read(c)).status).toBe('failed')
    expect(sent('run')).toHaveLength(3)
    expect((await read(c)).runs[0]).not.toHaveProperty('prompt')
  })

  it('tries nothing again after a stop, a sign-in problem, a pause or a run of an agent', async () => {
    for (const code of ['stopped', 'auth', 'timeout']) {
      const id = (await start(await card())).data.id as string
      await finish(id, { ok: false, code })
    }
    expect(sent('run')).toHaveLength(3)
    const paused = (await start(await card())).data.id as string
    await h.db.prepare("INSERT INTO meta VALUES ('paused', 1) ON CONFLICT(key) DO UPDATE SET value = 1").run()
    await finish(paused, { ok: false, code: 'failed' })
    expect(sent('run')).toHaveLength(4)
    await h.db.prepare("DELETE FROM meta WHERE key = 'paused'").run()
    const agents = (await start(await card())).data.id as string
    await h.db.prepare("UPDATE runs SET actor = 'agent:x' WHERE id = ?").bind(agents).run()
    await finish(agents, { ok: false, code: 'failed' })
    expect(sent('run')).toHaveLength(5)
  })

  it('keeps a run for a computer that is away and sends it when it connects', async () => {
    const [c, stopped] = [await card(), await card()]
    ws.readyState = 3
    const id = (await start(c, { wait: true })).data.id as string
    const other = (await start(stopped, { wait: true })).data.id as string
    expect((await read(c)).runs[0]).toMatchObject({ state: 'queued', waiting: 1 })
    expect((await read(c)).status).toBe('in_progress')
    const listed = async () => (await h.call('GET', `${K}/boards/${board}`)).data.cards.find((x: { id: string }) => x.id === c)
    expect((await listed()).waiting).toBe(true)
    // Nothing was sent, so there is nothing to tell anybody.
    expect((await h.call('POST', `${K}/cards/${stopped}/stop`)).status).toBe(200)
    expect((await read(stopped)).runs[0]).toMatchObject({ id: other, state: 'stopped' })
    await queuedAgo(60)
    await join()
    await h.login(key)
    expect(sent('run').map((m) => m.id)).toEqual([id])
    expect((await read(c)).runs[0]).toMatchObject({ state: 'queued', waiting: 0 })
    expect((await listed()).waiting).toBe(false)
  })

  it('does not start what waited more than a day, or while agents are paused', async () => {
    const [old, held] = [await card(), await card()]
    ws.readyState = 3
    await start(old, { wait: true })
    await queuedAgo(90_000)
    await join()
    expect((await read(old)).runs[0]).toMatchObject({ state: 'failed', code: 'expired' })
    ws.readyState = 3
    await h.login(key)
    await start(held, { wait: true })
    await queuedAgo(60)
    await h.db.prepare("INSERT INTO meta VALUES ('paused', 1) ON CONFLICT(key) DO UPDATE SET value = 1").run()
    await join()
    expect((await read(held)).runs[0]).toMatchObject({ state: 'failed', code: 'agents_paused' })
    expect(sent('run')).toHaveLength(0)
  })

  it('tries a lost run again, and stops what Orbit gave up', async () => {
    const [a, b] = [await card(), await card()]
    const lost = (await start(a)).data.id as string
    const known = (await start(b)).data.id as string
    h.advance(360)
    // The computer comes back and remembers one of the two. The clock of the object is the real one.
    await join([known])
    await h.login(key)
    const runs = (await read(a)).runs
    expect(runs.find((r: { id: string }) => r.id === lost)).toMatchObject({ state: 'failed', code: 'lost' })
    expect(sent('run').map((m) => m.card)).toEqual([a])
    expect((await read(b)).runs[0].state).toBe('queued')
    await events(lost, [{ seq: 1, kind: 'started' }])
    expect(sent('stop')).toEqual([{ type: 'stop', id: lost }])
    expect(sent('ack')).toEqual([{ type: 'ack', id: lost, seq: 1 }])
  })

  it('takes a computer only at its word about its own runs, and forgets the output with the card', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await h.db.prepare("UPDATE runs SET machine = 'other' WHERE id = ?").bind(id).run()
    await finish(id)
    expect((await read(c)).status).toBe('in_progress')
    await h.db.prepare("UPDATE runs SET machine = 'mac' WHERE id = ?").bind(id).run()
    await finish(id)
    expect([...state.kept.keys()].some((k) => k.startsWith(`e:${id}:`))).toBe(true)
    await h.call('DELETE', `${K}/cards/${c}`)
    expect([...state.kept.keys()].filter((k) => k.includes(id))).toEqual([])
  })

  it('waits for an answer to a question and goes on with it', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await finish(id, { question: 'Which colour?', options: ['blue', 'red'] })
    const waiting = await read(c)
    expect(waiting.status).toBe('waiting_input')
    expect(waiting.runs[0].question).toEqual({ question: 'Which colour?', options: ['blue', 'red'] })
    expect((await start(c)).data.error).toBe('move_not_allowed')
    h.advance(2)
    expect((await h.call('POST', `${K}/cards/${c}/answer`, { answer: 'blue' })).status).toBe(200)
    expect(sent('run').at(-1)).toMatchObject({ resume: true, session: sent('run')[0].session })
    expect(sent('run').at(-1).prompt).toContain('You asked: Which colour?\nThe owner answers: blue')
    expect((await read(c)).status).toBe('in_progress')
  })

  it('reads a whole question, sends every answer back, and ends an interview on the owner\'s word', async () => {
    const c = await card({ interview: true })
    const id = (await start(c)).data.id as string
    expect(sent('run').at(-1).prompt).toContain('interview the owner')
    const block = { question: 'Which colour?', why: 'It is on every page.', options: ['blue', 'red'], recommended: 'red', more: [{ question: 'Which shades?', options: ['light', 'dark'], multiple: true }, { question: ' ' }] }
    await finish(id, { text: `Two things.\n\`\`\`question\n${JSON.stringify(block)}\n\`\`\``, question: 'Which colour?', options: ['blue', 'red'] })
    const { questions } = (await h.call('GET', `${K}/questions`)).data
    expect(questions).toEqual([expect.objectContaining({ card_id: c, round: 1, interview: true, summary: 'Two things.', question: { ...block, more: [{ question: 'Which shades?', options: ['light', 'dark'], multiple: true }] } })])
    expect((await h.call('GET', `${K}/boards/${board}`)).data.cards[0].run.question.recommended).toBe('red')
    h.advance(2)
    expect((await h.call('POST', `${K}/cards/${c}/answer`, { answers: ['', ''] })).data.error).toBe('invalid_input')
    expect((await h.call('POST', `${K}/cards/${c}/answer`, { answers: ['red', ''], enough: true })).status).toBe(200)
    const { prompt } = sent('run').at(-1)
    expect(prompt).toContain('You asked: Which colour?\nThe owner answers: red\n\nYou asked: Which shades?\nThe owner answers: Decide this yourself.')
    expect(prompt).toContain('ask nothing more')
    expect(prompt).not.toContain('interview the owner')
    expect((await h.call('GET', `${K}/questions`)).data.questions).toEqual([])
  })

  it('says on the board how far a run is', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    const face = async () => (await h.call('GET', `${K}/boards/${board}`)).data.cards[0].run
    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'plan', steps: [{ text: 'a', state: 'completed' }, { text: 'b', state: 'pending' }] }, { seq: 3, kind: 'tool', tool: 'Edit', text: 'a.ts' }, { seq: 4, kind: 'ask', ask: 'a_0123456789ab', tool: 'Bash' }])
    expect(await face()).toMatchObject({ id, state: 'running', machine_name: 'Mac', progress: { done: 1, total: 2, now: 'Edit a.ts', asks: [{ id: 'a_0123456789ab', tool: 'Bash' }] } })
    await events(id, [{ seq: 5, kind: 'answered', ask: 'a_0123456789ab' }, { seq: 6, kind: 'check', ok: true }, { seq: 7, kind: 'diff', text: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n-one\n+two and' }, { seq: 8, kind: 'diff', text: '+half\n+three\n' }, { seq: 9, kind: 'done', ok: true }])
    expect((await face()).progress).toEqual({ at: expect.any(Number), done: 1, total: 2, tools: 1, passed: 1, files: 1, paths: ['a.ts'], add: 2, del: 1 })
  })

  it('keeps every message of a run when the database answers them out of order', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await events(id, [{ seq: 1, kind: 'started' }])
    // The first look at the run takes longer than the next one, as D1 is free to do.
    const db = h.env.DB
    let slow = true
    const late = (sql: string) => {
      const st = db.prepare(sql)
      if (!slow || !sql.startsWith('SELECT machine, state FROM runs')) return st
      slow = false
      return { bind: (...v: unknown[]) => ({ first: async () => { await new Promise((r) => setTimeout(r, 50)); return st.bind(...v).first() } }) } as unknown as D1PreparedStatement
    }
    hub = new LinkHub(state as unknown as DurableObjectState, { ...h.env, DB: { prepare: late, batch: db.batch.bind(db) } as unknown as D1Database })
    await Promise.all([
      events(id, [{ seq: 2, kind: 'diff', text: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n-one\n' }]),
      events(id, [{ seq: 3, kind: 'diff', text: '+two\n' }]),
    ])
    expect(slow).toBe(false)
    const log = (await h.call('GET', `${K}/runs/${id}/log`)).data
    expect(log.events.map((e: any) => e.seq)).toEqual([1, 2, 3])
  })

  it('does not let changes be approved unseen', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await events(id, [{ seq: 1, kind: 'started', text: `sy/${c}` }, { seq: 2, kind: 'diff', text: 'diff --git a/big b/big\norbit-omitted: 900 2\n' }, { seq: 3, kind: 'done', ok: true }])
    const face = (await h.call('GET', `${K}/boards/${board}`)).data.cards[0].run
    expect(face.progress).toMatchObject({ files: 1, add: 900, del: 2, omitted: 1 })
    // Without saying which files stay, the one nobody read would be kept.
    expect((await h.call('POST', `${K}/cards/${c}/approve`, {})).data.error).toBe('changes_cut')
  })

  it('collects what waits for the owner across boards, permissions first', async () => {
    const reviewed = await card({ title: 'Reviewed' })
    await finish((await start(reviewed)).data.id as string)
    const asking = await card({ title: 'Asking' })
    const id = (await start(asking)).data.id as string
    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'ask', ask: 'a_0123456789ab', tool: 'Bash' }])
    await card({ title: 'Idle' })
    const { needs } = (await h.call('GET', `${K}/needs`)).data
    expect(needs.map((n: any) => [n.title, n.status])).toEqual([['Asking', 'in_progress'], ['Reviewed', 'review']])
  })

  it('puts the runs of the last weeks on the timeline', async () => {
    const c = await card({ title: 'Timed' })
    const id = (await start(c)).data.id as string
    await events(id, [{ seq: 1, kind: 'started' }, { seq: 2, kind: 'plan', steps: [{ text: 'a', state: 'completed' }, { text: 'b', state: 'pending' }] }])
    const { runs } = (await h.call('GET', `${K}/timeline`)).data
    expect(runs).toMatchObject([{ id, card_id: c, title: 'Timed', state: 'running', done: 1, total: 2 }])
  })

  it('takes the session of the other harnesses from their answer', async () => {
    await join([], { parallel: 2, workspaces: [{ id: 'orbit', harness: ['cmd', 'dsh'], permission: 'full' }] })
    const c = await card()
    const id = (await start(c, { harness: 'cmd' })).data.id as string
    expect(sent('run').at(-1)).toMatchObject({ session: '', resume: false })
    await finish(id, { session: 'abc-12345678' })
    h.advance(2)
    await start(c, { harness: 'cmd', resume: true })
    expect(sent('run').at(-1)).toMatchObject({ session: 'abc-12345678', resume: true })
    expect((await start(await card(), { harness: 'dsh', model: 'x' })).data.error).toBe('invalid_input')
  })

  it('keeps or sends back the work that was reviewed', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await events(id, [{ seq: 1, kind: 'started', text: `sy/${c}` }, { seq: 2, kind: 'diff', text: '+two' }, { seq: 3, kind: 'done', ok: true }])
    expect((await read(c)).runs[0].branch).toBe(`sy/${c}`)
    expect((await h.call('POST', `${K}/cards/${c}/reject`, { comment: '' })).data.error).toBe('invalid_input')
    expect((await h.call('POST', `${K}/cards/${c}/reject`, { comment: 'Use three' })).status).toBe(200)
    expect((await read(c)).status).toBe('todo')
    h.advance(2)
    const again = (await start(c, { resume: true })).data.id as string
    expect(sent('run').at(-1).prompt).toContain('Use three')
    await events(again, [{ seq: 1, kind: 'started', text: `sy/${c}` }, { seq: 2, kind: 'done', ok: true }])

    const approve = h.call('POST', `${K}/cards/${c}/approve`)
    await vi.waitFor(() => expect(sent('review')).toHaveLength(1))
    const [ask] = sent('review')
    expect(ask).toMatchObject({ workspace: 'orbit', card: c, action: 'approve', title: 'Fix it' })
    await say({ type: 'result', id: ask.id, result: { branch: `sy/${c}`, commit: '0123456789abcdef' } })
    expect((await approve).status).toBe(200)
    const done = await read(c)
    expect(done.status).toBe('done')
    expect(done.comments.at(-1).body).toBe(`Kept on branch sy/${c}, commit 0123456789ab.`)
  })

  it('leaves the card in review when the computer can not keep the work', async () => {
    const c = await card()
    const id = (await start(c)).data.id as string
    await events(id, [{ seq: 1, kind: 'started', text: `sy/${c}` }, { seq: 2, kind: 'done', ok: true }])
    const approve = h.call('POST', `${K}/cards/${c}/approve`)
    await vi.waitFor(() => expect(sent('review')).toHaveLength(1))
    await say({ type: 'error', id: sent('review')[0].id, code: 'server_failed' })
    expect((await approve).data.error).toBe('review_failed')
    expect((await read(c)).status).toBe('review')
    ws.readyState = 3
    expect((await h.call('POST', `${K}/cards/${c}/approve`)).data.error).toBe('machine_offline')
  })

  it('sends the files of a card along, within limits', async () => {
    const c = await card()
    const add = (name: string, data: string) => h.call('POST', `${K}/cards/${c}/files`, { name, data })
    expect((await add('note.txt', Buffer.from('hello').toString('base64'))).status).toBe(200)
    expect((await add('note.txt', 'aGk=')).data.error).toBe('name_taken')
    expect((await add('../x', 'aGk=')).data.error).toBe('bad_file')
    expect((await add('big', Buffer.alloc(1024 * 1024).toString('base64'))).data.error).toBe('too_many_files')
    const [file] = (await read(c)).files
    expect(file).toMatchObject({ name: 'note.txt', size: 5 })
    expect((await h.call('GET', `${K}/cards/${c}/files/${file.id}`)).data.data).toBe('aGVsbG8=')
    await start(c)
    expect(sent('run').at(-1).files).toEqual([{ name: 'note.txt', data: 'aGVsbG8=' }])
    await h.call('DELETE', `${K}/cards/${c}/files/${file.id}`)
    expect((await read(c)).files).toEqual([])
  })

  it('picks a computer when asked to', async () => {
    const c = await card()
    await start(c, { machine: 'auto' })
    expect((await read(c)).runs[0].machine).toBe('mac')
    expect((await start(await card(), { machine: 'auto', workspace: 'none' })).data.error).toBe('machine_offline')
  })

})
