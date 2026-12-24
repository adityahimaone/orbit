import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

// A stand-in for the MCP server of T3 Code. Shapes and refusals are those of a real 0.1.0 server.
const LIST = '/api/m/t3/list'
const AT = '/api/m/t3/connections/t3-code'
const REQUEST = 'request-0001'
let h: Awaited<ReturnType<typeof harness>>
let calls: { name: string; args: any }[]
let threads: any[]
let down: boolean
/** Like the real server, which leaves the Git addresses out of its first answer after a minute. */
let forgets: boolean
let refuse: Record<string, string>

const projects = [
  { id: 'p1', title: 'orbit', workspaceRoot: '/Users/me/orbit', repositoryIdentity: { canonicalKey: 'github.com/me/orbit' } },
  { id: 'p2', title: 'notes', workspaceRoot: '/Users/me/notes', repositoryIdentity: null },
  { id: 'p3', title: 'saas-product', workspaceRoot: '/Users/me/saas', repositoryIdentity: { canonicalKey: 'dev.fast-8.com/saas', locator: { remoteUrl: 'https://dev.fast-8.com:9874/x/saas.git' } } },
]
const thread = (threadId: string, projectId: string, over = {}) => ({ threadId, projectId, title: `Work ${threadId}`, status: 'completed', model: 'opus', runtimeMode: 'auto', itemCount: 2, linkedPullRequest: null, relationshipToParent: null, updatedAt: '2026-12-24T08:59:00Z', ...over })
const names = ['t3_project_list', 't3_thread_list', 't3_thread_read', 'orchestrator_capabilities', 't3_thread_launch', 't3_thread_send', 't3_thread_interrupt', 't3_thread_delete']

function answer(name: string, args: any): unknown {
  if (name === 't3_project_list') return { projects: forgets && asked(name).length % 2 ? projects.map((p) => ({ ...p, repositoryIdentity: null })) : projects }
  if (name === 't3_thread_list') return { threads: threads.filter((t) => t.projectId === args.projectId).map(({ projectId: _, ...t }) => t) }
  if (name === 'orchestrator_capabilities') return { providers: [{ providerInstanceId: 'claude', displayName: 'Claude', models: [{ id: 'opus', label: 'Opus' }] }] }
  if (name === 't3_thread_read') {
    const t = threads.find((x) => x.threadId === args.threadId)
    return t && { thread: t, items: [{ itemId: 'i1', type: 'user_message', text: 'hello', textTruncated: false }, { itemId: 'i2', type: 'assistant_message', text: 'done', textTruncated: true }] }
  }
  if (name === 't3_thread_launch') return { threadId: 'new', status: 'queued' }
  if (name === 't3_thread_interrupt') return { status: 'interrupt_requested' }
  return { runId: 'r1' }
}

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  calls = []
  threads = [thread('a', 'p1'), thread('b', 'p2'), thread('c', 'p3'), thread('sub', 'p1', { relationshipToParent: 'subagent' })]
  down = false
  forgets = false
  refuse = {}
  h.outbound.handler = (_, init) => {
    if (down) throw new TypeError('offline')
    const rpc = init?.body ? JSON.parse(String(init.body)) : {}
    const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    if (rpc.method === 'tools/list') return ok({ tools: names.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })) })
    if (rpc.method !== 'tools/call') return new Response(null, { status: 404 })
    const { name, arguments: args } = rpc.params
    calls.push({ name, args })
    const value = answer(name, args)
    const code = refuse[name] ?? (value ? '' : 'thread_not_found')
    if (code) return ok({ isError: true, content: [{ type: 'text', text: JSON.stringify({ _tag: 'OrchestratorMcpFailure', code, message: 'SECRET DETAIL' }) }] })
    return ok({ structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] })
  }
  const added = await h.call('POST', '/api/m/tools/connections', { name: 'T3 Code', url: 'https://mac.example.dev/mcp', auth: 'bearer', token: 't3_token_123456', expires_at: null, enabled: true })
  expect(added).toMatchObject({ status: 200, data: { id: 't3-code' } })
})
afterEach(async () => { await h.close() })

const pick = (...ids: string[]) => h.call('PUT', `${AT}/projects`, { projects: ids })
const refresh = () => h.call('POST', '/api/sources/t3/refresh')
const start = (over = {}) => h.call('POST', `${AT}/threads`, { project: 'p1', message: 'Fix the tests\nplease', title: '', mode: 'auto-accept-edits', model: null, branch: '', request: REQUEST, ...over })
const send = (id: string) => h.call('POST', `${AT}/threads/${id}/messages`, { message: 'go on', request: REQUEST })
const stop = (id: string) => h.call('POST', `${AT}/threads/${id}/stop`, { request: REQUEST })
const connection = async () => (await h.call('GET', LIST)).data.connections[0]
const audit = async () => (await h.db.prepare("SELECT action, target FROM audit WHERE action LIKE 't3.%' ORDER BY seq").all()).results
const asked = (name: string) => calls.filter((c) => c.name === name)
const dump = async () => JSON.stringify(await Promise.all(['t3_projects', 'audit', 'events', 'source_state', 'attention', 'tool_calls'].map(async (t) => (await h.db.prepare(`SELECT * FROM ${t}`).all()).results)))

describe('projects', () => {
  it('reads nothing before a project is chosen', async () => {
    expect(await connection()).toMatchObject({ id: 't3-code', projects: [], threads: [], can: { start: true, send: true, stop: true } })
    expect(calls).toEqual([])
  })

  it('offers own projects, counts office ones without naming them, and never accepts them', async () => {
    const { data } = await h.call('GET', `${AT}/options`)
    expect(data).toEqual({ hidden: 1, projects: [{ id: 'p1', title: 'orbit', git: true }, { id: 'p2', title: 'notes', git: false }], models: [{ provider: 'claude', model: 'opus', label: 'Claude: Opus' }] })
    expect(await pick('p1', 'p3')).toMatchObject({ status: 409, data: { error: 't3_project_not_found' } })
    expect(await audit()).toEqual([])
  })

  it('recognises office projects when the first answer has no Git addresses', async () => {
    forgets = true
    expect((await h.call('GET', `${AT}/options`)).data).toMatchObject({ hidden: 1, projects: [{ id: 'p1' }, { id: 'p2' }] })
    expect((await pick('p3')).data.error).toBe('t3_project_not_found')
  })

  it('stores only chosen projects, and drops their threads as soon as they are taken out', async () => {
    expect((await pick('p1')).status).toBe(200)
    expect((await connection()).threads.map((t: any) => t.id)).toEqual(['a'])
    expect(await dump()).not.toMatch(/Work b|Work c|saas/)
    expect(await audit()).toEqual([{ action: 't3.projects', target: 't3-code: orbit' }])
    down = true
    expect((await pick()).status).toBe(200)
    expect((await connection()).threads).toEqual([])
  })

  it('forgets the choice with the server', async () => {
    await pick('p1')
    expect((await h.call('DELETE', '/api/m/tools/connections/t3-code')).status).toBe(200)
    expect((await h.db.prepare('SELECT * FROM t3_projects').all()).results).toEqual([])
  })
})

describe('permission', () => {
  beforeEach(async () => { await pick('p1'); calls = [] })

  it('asks for a recent passkey to choose, start and message, and not to stop', async () => {
    h.advance(301)
    for (const r of [await pick('p2'), await start(), await send('a')]) expect(r).toMatchObject({ status: 403, data: { error: 'reauth' } })
    expect(calls).toEqual([])
    expect(await stop('a')).toMatchObject({ status: 200, data: { running: true } })
    expect(await audit()).toEqual([{ action: 't3.projects', target: 't3-code: orbit' }, { action: 't3.stop', target: 't3-code: Work a' }])
  })

  it('refuses everybody without a session', async () => {
    h.cookie = ''
    for (const r of [await start(), await send('a'), await stop('a'), await h.call('GET', LIST)]) expect(r.status).toBe(401)
    expect(calls).toEqual([])
  })

  it.each(['b', 'c'])('refuses thread %s of a project that was not chosen', async (id) => {
    for (const r of [await h.call('GET', `${AT}/threads/${id}`), await send(id), await stop(id)]) expect(r.status).toBe(404)
    expect([...asked('t3_thread_send'), ...asked('t3_thread_interrupt')]).toEqual([])
    expect(await dump()).not.toMatch(/Work [bc]/)
  })

  it('starts only in chosen projects, and never with full access', async () => {
    expect((await start({ project: 'p2' })).status).toBe(404)
    expect((await start({ mode: 'full-access' })).status).toBe(400)
    expect((await start({ branch: '--upload-pack=x' })).status).toBe(400)
    expect((await start({ message: ' ' })).data.error).toBe('t3_message_length')
    expect((await start({ request: '' })).status).toBe(400)
    expect(calls).toEqual([])
  })

  it('stops with the switches of either module, the server and the tool', async () => {
    const tools = (await h.call('GET', '/api/m/tools/list')).data.tools.filter((t: any) => t.name === 't3_thread_launch')
    await h.call('PUT', '/api/m/tools/connections/t3-code/tools', { policy: 'block', tools: tools.map((t: any) => ({ name: t.name, hash: t.hash })) })
    expect((await connection()).can).toMatchObject({ start: false, send: true })
    expect((await start()).data.error).toBe('t3_not_shared')
    await h.db.prepare('UPDATE connections SET enabled = 0').run()
    expect((await send('a')).data.error).toBe('connection_off')
    await h.db.prepare('UPDATE connections SET enabled = 1').run()
    await h.db.prepare("INSERT OR REPLACE INTO modules (id, enabled) VALUES ('tools', 0)").run()
    expect((await send('a')).data.error).toBe('t3_hub_off')
    await h.db.prepare("INSERT OR REPLACE INTO modules (id, enabled) VALUES ('tools', 1), ('t3', 0)").run()
    expect((await send('a')).data.error).toBe('module_off')
    expect(calls).toEqual([])
  })
})

describe('control', () => {
  beforeEach(async () => { await pick('p1'); calls = [] })

  it('starts a thread and writes it down without the message', async () => {
    expect(await start({ model: { provider: 'claude', model: 'opus' }, branch: 'main' })).toMatchObject({ status: 200, data: { id: 'new' } })
    expect(asked('t3_thread_launch')[0].args).toEqual({
      projectId: 'p1', title: 'Fix the tests', message: 'Fix the tests\nplease', runtimeMode: 'auto-accept-edits', clientRequestId: REQUEST,
      modelSelection: { instanceId: 'claude', model: 'opus' }, workspaceStrategy: { type: 'worktree', baseRef: 'main', startFromOrigin: false },
    })
    expect((await audit()).at(-1)).toEqual({ action: 't3.start', target: 't3-code/orbit: Fix the tests (auto-accept-edits)' })
    expect(await dump()).not.toContain('please')
  })

  it('reads and messages a thread', async () => {
    const { data } = await h.call('GET', `${AT}/threads/a`)
    expect(data).toMatchObject({ earlier: false, thread: { id: 'a', project: 'p1' }, messages: [{ from: 'you', text: 'hello', cut: false }, { from: 'agent', text: 'done', cut: true }] })
    expect((await send('a')).status).toBe(200)
    expect(asked('t3_thread_send')[0].args).toEqual({ threadId: 'a', message: 'go on', mode: 'auto', clientRequestId: REQUEST })
    expect(await dump()).not.toContain('go on')
  })

  it('reads only the end of a long thread', async () => {
    threads[0].itemCount = 500
    expect((await h.call('GET', `${AT}/threads/a`)).data.earlier).toBe(true)
    expect(calls.at(-1)!.args).toMatchObject({ afterPosition: 440, limit: 60 })
  })

  it('passes on why T3 Code refused, as a code', async () => {
    refuse.t3_thread_launch = 'runtime_mode_escalation_denied'
    expect(await start()).toMatchObject({ status: 409, data: { error: 't3_runtime_mode_escalation_denied' } })
    refuse.t3_thread_launch = 'something_new'
    expect((await start()).data.error).toBe('t3_refused')
    expect(await dump()).not.toContain('SECRET DETAIL')
  })
})

describe('freshness', () => {
  beforeEach(() => pick('p1'))

  it('keeps old threads with their time and the error while the computer is away', async () => {
    const at = (await connection()).at
    down = true
    h.advance(300)
    await refresh()
    expect(await connection()).toMatchObject({ at, error: expect.stringMatching(/./), threads: [{ id: 'a' }] })
  })

  it('reports waiting and failed threads, and only from fresh data', async () => {
    threads = [thread('a', 'p1', { status: 'waiting' }), thread('f', 'p1', { status: 'failed' }), thread('old', 'p1', { status: 'failed', updatedAt: '2026-12-20T00:00:00Z' })]
    h.advance(120)
    await refresh()
    const open = async () => (await h.call('GET', '/api/attention')).data.filter((i: any) => i.module === 't3').map((i: any) => i.code)
    expect((await open()).sort()).toEqual(['t3_failed', 't3_waiting'])
    // One missed read does not close them. Data that is too old does.
    down = true
    h.advance(120)
    await refresh()
    expect((await open()).length).toBe(2)
    await h.db.prepare('UPDATE source_state SET payload = json_set(payload, \'$."t3-code".at\', 1) WHERE source = \'t3\'').run()
    await refresh()
    expect(await open()).toEqual([])
  })

  it('does not fill the hub history by polling', async () => {
    h.advance(120)
    const count = async () => (await h.db.prepare('SELECT COUNT(*) AS n FROM tool_calls').first<{ n: number }>())!.n
    const before = await count()
    await refresh()
    expect(await count()).toBe(before)
  })
})
