import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { desk } from '../src/desk.ts'
import { LinkHub } from '../src/link.ts'
import { Registry } from '../src/registry.ts'
import { modules } from '../src/app.ts'
import { harness } from './harness.ts'

const M = '/api/m/tools/machines/mac/desk'
let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
let board = '', told: string[] = []
const ask = async (op: string, args: object = {}, machine = 'mac') => await desk(new Registry(h.env, { now: () => h.clock.now, fetch: globalThis.fetch } as never, modules), machine, { op, args }) as any
const allow = (access: string) => h.db.prepare("UPDATE machines SET desk = ? WHERE id = 'mac'").bind(access).run()
const code = async (op: string, args: object = {}, machine?: string) => (await ask(op, args, machine)).code
const log = async () => (await h.db.prepare("SELECT actor, action, target FROM audit WHERE action LIKE 'desk.%' ORDER BY seq").all()).results as { actor: string; action: string; target: string }[]

beforeAll(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'a'.repeat(64) })
  key = await h.signIn()
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: async (url: string, init?: RequestInit) => { told.push(`${new URL(url).pathname} ${init?.body ?? ''}`); return Response.json({ ok: true, online: true }) } }) } as unknown as DurableObjectNamespace
  board = (await h.call('POST', '/api/m/kanban/boards', { name: 'Work' })).data.id
  await h.db.prepare(`INSERT INTO machines (id, name, public_key, created_at, runs, enabled) VALUES ('mac', 'Mac', 'k', 1, '{"parallel":1,"workspaces":[{"id":"orbit","harness":["claude"],"permission":"plan"}]}', 1)`).run()
}, 60_000)
afterAll(() => h.close())
beforeEach(async () => { told = []; await h.login(key); await allow('write') })

/** A card whose run ended with a question. */
async function asking(title: string, question: object) {
  const card = (await h.call('POST', `/api/m/kanban/boards/${board}/cards`, { title, prompt: 'x', status: 'todo', mode: 'managed' })).data.id as string
  const run = `r_${card.slice(2)}`
  await h.db.batch([
    h.db.prepare("UPDATE cards SET status = 'waiting_input' WHERE id = ?").bind(card),
    h.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, model, permission, session, state, actor, created_at, started_at, question) VALUES (?,?,'mac','orbit','claude','','plan','5f6b2f0e-0000-4000-8000-000000000000','done','owner',1,1,?)").bind(run, card, JSON.stringify(question)),
  ])
  return { card, run }
}

describe('who may ask', () => {
  it('gives nothing until the owner allows it, and only takes back without a passkey', async () => {
    await allow('')
    expect(await code('state')).toBe('desk_off')
    expect(await code('state', {}, 'nobody')).toBe('desk_off')
    h.advance(601)
    expect((await h.call('PUT', M, { access: 'write' })).data.error).toBe('reauth')
    await h.login(key)
    expect((await h.call('PUT', M, { access: 'all' })).status).toBe(400)
    expect((await h.call('PUT', M, { access: 'read' })).status).toBe(200)
    expect((await ask('state')).result.access).toBe('read')
    expect((await h.call('GET', '/api/m/tools/list')).data.machines[0].desk).toBe('read')
    h.advance(601)
    expect((await h.call('DELETE', M)).status).toBe(200)
    expect(await code('state')).toBe('desk_off')
  })

  it('refuses writes with read access, and leaves no trace of an action that did not happen', async () => {
    await allow('read')
    const before = (await log()).length
    for (const op of ['mark', 'snooze', 'tocard', 'card', 'answer', 'stop']) expect(await code(op)).toBe('desk_read_only')
    expect((await log()).length).toBe(before)
  })

  it('stops with the switches of Orbit', async () => {
    await h.db.prepare("UPDATE machines SET enabled = 0 WHERE id = 'mac'").run()
    expect(await code('state')).toBe('desk_off')
    await h.db.prepare("UPDATE machines SET enabled = 1 WHERE id = 'mac'").run()
    await h.call('PUT', '/api/modules/kanban', { enabled: false })
    expect(await code('card', { board, title: 'x' })).toBe('module_off')
    expect((await ask('state')).result.agents).toBeNull()
    await h.call('PUT', '/api/modules/kanban', { enabled: true })
    await h.call('PUT', '/api/modules/tools', { enabled: false })
    expect(await code('state')).toBe('module_off')
    await h.call('PUT', '/api/modules/tools', { enabled: true })
    await h.db.prepare("INSERT INTO meta VALUES ('paused', 5)").run()
    expect(await code('state')).toBe('agents_paused')
    await h.db.prepare("DELETE FROM meta WHERE key = 'paused'").run()
  })

  it('knows no other request', async () => {
    for (const op of ['run', 'approve', 'allow', 'constructor', '__proto__', '']) expect(await code(op)).toBe('invalid_input')
  })
})

describe('what it does', () => {
  it('makes a card, moves it in Today and takes that back, each in the audit log', async () => {
    const made = await ask('card', { board, title: 'Renew the domain', note: 'From Safari', due: '2026-12-24', priority: 2, status: 'done', machine: 'mac' })
    const card = await h.db.prepare('SELECT * FROM cards WHERE id = ?').bind(made.result.id).first<any>()
    expect(card).toMatchObject({ title: 'Renew the domain', prompt: 'From Safari', status: 'todo', machine: '' })
    const item = { key: `card:${made.result.id}` }
    const keys = async () => (await ask('state')).result.today.items.map((i: any) => i.key)
    expect(await keys()).toContain(item.key)
    expect((await ask('mark', { ...item, action: 'later' })).ok).toBe(true)
    expect(await keys()).not.toContain(item.key)
    expect((await ask('mark', { ...item, action: 'undo' })).ok).toBe(true)
    expect(await keys()).toContain(item.key)
    expect((await log()).slice(-3)).toEqual([
      { actor: 'desktop:mac', action: 'desk.card', target: 'Renew the domain' },
      { actor: 'desktop:mac', action: 'desk.mark', target: `later ${item.key}` },
      { actor: 'desktop:mac', action: 'desk.mark', target: `undo ${item.key}` },
    ])
    expect((await h.call('GET', '/api/audit')).data.intact).toBe(true)
  })

  it('answers only with what the agent offered, and only the question on screen', async () => {
    const { card, run } = await asking('Branch', { question: 'Which branch?', options: ['main', 'dev'], recommended: 'main' })
    expect((await ask('state')).result.agents.asks).toMatchObject([{ card, run, question: 'Which branch?', options: ['main', 'dev'], more: 0 }])
    for (const options of [['rm -rf'], [], ['main', 'dev'], ['main', 'main'], 'main', undefined]) expect(await code('answer', { card, run, options })).toBe('answer_in_orbit')
    expect(await code('answer', { card, run: 'r_other', options: ['main'] })).toBe('no_question')
    expect((await ask('answer', { card, run, options: ['main'] })).ok).toBe(true)
    expect(told.find((x) => x.startsWith('/run'))).toContain('The owner answers: main')
    expect(await code('answer', { card, run, options: ['main'] })).toBe('no_question')
    expect((await ask('state')).result.agents.active).toMatchObject([{ card, here: true }])
    expect((await ask('stop', { card })).ok).toBe(true)
    expect(told.some((x) => x.startsWith('/stop'))).toBe(true)
  })

  it('leaves a longer form to the browser', async () => {
    const { card, run } = await asking('Form', { question: 'A?', options: ['x', 'y'], more: [{ question: 'B?', options: [] }] })
    expect(await code('answer', { card, run, options: ['x'] })).toBe('answer_in_orbit')
  })

  it('reads again only when something changed or a minute passed', async () => {
    const first = (await ask('state')).result
    expect((await ask('state', { rev: first.rev, at: first.now })).result).toEqual({ same: true, now: first.now })
    await ask('card', { board, title: 'New' })
    expect((await ask('state', { rev: first.rev, at: first.now })).result.same).toBeUndefined()
    const next = (await ask('state')).result
    h.advance(61)
    expect((await ask('state', { rev: next.rev, at: next.now })).result.same).toBeUndefined()
  })

  it('does not count as a visit of the page', async () => {
    await ask('state')
    expect(await h.db.prepare("SELECT value FROM meta WHERE key = 'today_seen'").first()).toBeNull()
  })
})

describe('over the connection', () => {
  it('answers under the id of the request, and slows down a program that asks too much', async () => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {})
    const hub = new LinkHub({ setWebSocketAutoResponse() {}, getWebSockets: () => [] } as unknown as DurableObjectState, h.env)
    const sent: any[] = []
    const ws = { send: (v: string) => sent.push(JSON.parse(v)), deserializeAttachment: () => ({ machine: 'mac', at: 0 }) } as unknown as WebSocket
    await hub.webSocketMessage(ws, JSON.stringify({ type: 'desk', id: '1', op: 'nothing' }))
    expect(sent).toEqual([{ type: 'desk', id: '1', ok: false, code: 'invalid_input' }])
    await Promise.all(Array.from({ length: 130 }, (_, i) => hub.webSocketMessage(ws, JSON.stringify({ type: 'desk', id: `n${i}`, op: 'nothing' }))))
    expect(sent.filter((m) => m.code === 'too_busy')).toHaveLength(11)
    vi.unstubAllGlobals()
  })
})

// Last, because it locks everything.
it('Emergency takes the access of every computer', async () => {
  await h.login(key)
  await h.call('POST', '/api/emergency')
  expect((await h.db.prepare("SELECT desk FROM machines WHERE id = 'mac'").first<{ desk: string }>())!.desk).toBe('')
})
