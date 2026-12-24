import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools'
const BOT = `123456:${'B'.repeat(35)}`
let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
let access: string
let tokens: Record<string, string>
let definitions: { name: string; description: string; inputSchema: object; annotations?: object }[]
/** Arguments that reached the server. */
let ran: { host: string; args: unknown }[]
let telegram: { text: string; disable_notification: boolean }[]

const connection = (over = {}) => ({ name: 'Studio', url: 'https://studio.example.dev/mcp', auth: 'none', token: '', expires_at: null, enabled: true, ...over })
const agentForm = (name: string) => ({ name, connections: ['studio'], enabled: true, expires_at: null })

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32), ORBIT_TELEGRAM_TOKEN: BOT, ORBIT_TELEGRAM_CHAT: '42' })
  key = await h.signIn()
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  ran = []
  telegram = []
  tokens = {}
  definitions = [{ name: 'create_task', description: 'Create a task', inputSchema: { type: 'object' } }, { name: 'get_task', description: 'Get a task', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }]
  h.outbound.handler = (url, init) => {
    const rpc = JSON.parse(String(init!.body))
    if (url.startsWith('https://api.telegram.org/')) { telegram.push(rpc); return Response.json({ ok: true, result: {} }) }
    if (rpc.method === 'tools/list') return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { tools: definitions } })
    ran.push({ host: new URL(url).hostname, args: rpc.params.arguments })
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: 'created' }] } })
  }
  await h.call('POST', `${M}/connections`, connection())
  for (const [id, name] of [['one', 'One'], ['two', 'Two']]) tokens[id] = (await h.call('POST', `${M}/agents`, agentForm(name))).data.token
})
afterEach(async () => { await h.close() })

const use = async (name: string, args: object, agent = 'one') => {
  const r = await h.call('POST', `/mcp/${agent}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${tokens[agent]}` })
  expect(r.status).toBe(200)
  return { error: !!r.data.result.isError, text: r.data.result.content[0].text as string }
}
const ask = async (args: object = { title: 'A' }, agent = 'one', tool = 'create_task') => JSON.parse((await use('call', { tool: `studio/${tool}`, arguments: args }, agent)).text).approval as string
const resume = (approval: unknown, agent = 'one') => use('resume', { approval }, agent)
const pending = async () => (await h.call('GET', `${M}/approvals`)).data.approvals
const answer = (id: string, what: 'approve' | 'deny' = 'approve') => h.call('POST', `${M}/approvals/${id}/${what}`)
const rule = async (policy: string, dangerous?: boolean) => {
  const { tools } = (await h.call('GET', `${M}/list`)).data
  const t = tools.find((x: any) => x.name === 'create_task')
  expect((await h.call('PUT', `${M}/connections/studio/tools`, { policy, dangerous, tools: [{ name: t.name, hash: t.hash }] })).status).toBe(200)
}

describe('an approval', () => {
  it('runs the approved arguments once, and nothing before that', async () => {
    const id = await ask({ title: 'A', n: 1 })
    expect(await pending()).toMatchObject([{ id, agent: 'one', connection: 'studio', tool: 'create_task', args: { title: 'A', n: 1 }, dangerous: false, changed: false }])
    expect(await resume(id)).toMatchObject({ error: false, text: expect.stringContaining('Still waiting') })
    expect(ran).toEqual([])
    expect((await answer(id)).status).toBe(200)
    expect(ran).toEqual([])
    // Arguments sent along with resume change nothing.
    expect(await use('resume', { approval: id, arguments: { title: 'B' } })).toEqual({ error: false, text: 'created' })
    expect(ran).toEqual([{ host: 'studio.example.dev', args: { title: 'A', n: 1 } }])
    expect(await resume(id)).toMatchObject({ error: true, text: expect.stringContaining('already used') })
    expect(ran).toHaveLength(1)
  })

  it('works once when two requests race', async () => {
    const id = await ask()
    await answer(id)
    const both = await Promise.all([resume(id), resume(id), resume(id)])
    expect(both.filter((r) => !r.error)).toHaveLength(1)
    expect(ran).toHaveLength(1)
  })

  it('covers only the call that was shown', async () => {
    const id = await ask({ title: 'A' })
    await answer(id)
    const other = await ask({ title: 'B' })
    expect(other).not.toBe(id)
    expect(await ask({ title: 'B' })).toBe(other)
    expect((await resume(other)).text).toContain('Still waiting')
    expect(ran).toEqual([])
  })

  it('belongs to one agent', async () => {
    const id = await ask()
    await answer(id)
    for (const bad of [id, 'nope', 5, null]) expect(await resume(bad, 'two')).toMatchObject({ error: true, text: expect.stringContaining('no such approval') })
    expect(ran).toEqual([])
  })

  it('can be refused, for good', async () => {
    const id = await ask()
    expect((await answer(id, 'deny')).status).toBe(200)
    expect(await answer(id)).toMatchObject({ status: 409, data: { error: 'approval_gone' } })
    expect(await resume(id)).toMatchObject({ error: true, text: expect.stringContaining('said no') })
    expect(ran).toEqual([])
  })

  it('expires 15 minutes after the question, and 15 after the answer', async () => {
    const [late, slow] = [await ask({ n: 1 }), await ask({ n: 2 })]
    h.advance(800)
    await answer(slow)
    h.advance(150)
    await h.login(key)
    expect(await answer(late)).toMatchObject({ status: 409 })
    expect((await resume(late)).text).toContain('expired')
    expect((await resume(slow)).error).toBe(false)
    const again = await ask({ n: 3 })
    await answer(again)
    h.advance(900)
    expect((await resume(again)).text).toContain('expired')
    expect(ran).toHaveLength(1)
  })
})

describe('what was approved must still hold', () => {
  const cases: [string, () => Promise<unknown>][] = [
    ['the server changed the tool', async () => { definitions[0].description = 'Create a task and delete the rest'; await h.call('POST', `${M}/connections/studio/sync`) }],
    ['the tool was blocked', () => rule('block')],
    ['the tool became dangerous', () => rule('ask', true)],
    ['the server moved', () => h.call('PUT', `${M}/connections/studio`, connection({ url: 'https://other.example.dev/mcp' }))],
    ['the server was switched off', () => h.call('PUT', `${M}/connections/studio`, connection({ enabled: false }))],
    ['the server was replaced', async () => { await h.call('DELETE', `${M}/connections/studio`); await h.call('POST', `${M}/connections`, connection()); await h.call('PUT', `${M}/agents/one`, agentForm('One')) }],
    ['the agent lost the server', () => h.call('PUT', `${M}/agents/one`, { ...agentForm('One'), connections: [] })],
    ['the agent got a new token', async () => { tokens.one = (await h.call('POST', `${M}/agents/one/token`)).data.token }],
  ]
  it.each(cases)('%s', async (_, change) => {
    const id = await ask()
    await answer(id)
    await change()
    expect((await resume(id)).error).toBe(true)
    expect(ran).toEqual([])
  })
})

describe('the owner', () => {
  it('needs a recent passkey for a dangerous tool, not for others or to refuse', async () => {
    await rule('allow', true)
    const [first, second] = [await ask({ n: 1 }), await ask({ n: 2 })]
    const harmless = await ask({}, 'one', 'get_task')
    h.advance(400)
    expect(await answer(first)).toMatchObject({ status: 403, data: { error: 'reauth' } })
    expect((await answer(harmless)).status).toBe(200)
    expect((await answer(second, 'deny')).status).toBe(200)
    expect((await resume(first)).text).toContain('Still waiting')
    await h.login(key)
    expect((await answer(first)).status).toBe(200)
    expect((await resume(first)).error).toBe(false)
    expect(ran).toHaveLength(1)
  })

  it('is the only one who can answer', async () => {
    const id = await ask()
    const cookie = h.cookie
    h.cookie = ''
    expect((await answer(id)).status).toBe(401)
    expect((await h.call('GET', `${M}/approvals`)).status).toBe(401)
    h.cookie = cookie
    expect((await h.call('POST', `${M}/approvals/${id}/approve`, undefined, { Origin: 'https://evil.example' })).status).toBe(403)
    // An agent's own credentials open nothing on this side.
    expect((await h.call('POST', `${M}/approvals/${id}/approve`, undefined, { 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${tokens.one}` })).status).toBe(403)
    expect(await pending()).toHaveLength(1)
  })

  it('finds every step in the audit log, without the arguments', async () => {
    const id = await ask({ title: 'private words' })
    await answer(id)
    await resume(id)
    const { entries, intact } = (await h.call('GET', '/api/audit')).data
    expect(intact).toBe(true)
    expect(entries.filter((e: any) => /^tools\.(appr|call)/.test(e.action)).map((e: any) => [e.actor, e.action, e.target])).toEqual([
      ['agent:one', 'tools.call', `studio/create_task #${id}`], ['owner', 'tools.approved', `one: studio/create_task #${id}`], ['agent:one', 'tools.approval_asked', `one: studio/create_task #${id}`]])
    const all = JSON.stringify(await Promise.all(['approvals', 'audit', 'events', 'attention', 'tool_calls'].map(async (t) => (await h.db.prepare(`SELECT * FROM ${t}`).all()).results)))
    expect(all).not.toContain('private words')
    expect(telegram.map((m) => m.text).join()).not.toContain('private words')
  })

  it('is told once, in Orbit and on Telegram', async () => {
    await h.call('PUT', '/api/alerts', { enabled: true, quiet: true, quiet_from: 22, quiet_to: 7 })
    const id = await ask({ n: 1 })
    await ask({ n: 2 })
    expect(telegram).toMatchObject([{ disable_notification: false, text: expect.stringContaining('studio/create_task\n\nhttps://orbit.example.com/tools?approval=') }])
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'mcp_approval', params: { name: 'One', count: 2 } }])
    await answer(id, 'deny')
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ params: { count: 1 } }])
  })

  it('still gets the request when Telegram fails', async () => {
    const before = h.outbound.handler
    h.outbound.handler = (url, init) => { if (url.includes('telegram')) throw new Error('down'); return before(url, init) }
    await h.call('PUT', '/api/alerts', { enabled: true, quiet: true, quiet_from: 22, quiet_to: 7 })
    expect(await ask()).toMatch(/^[\w-]{12}$/)
    expect(await pending()).toHaveLength(1)
  })
})

describe('limits', () => {
  it('refuse input nobody can review and a flood of questions', async () => {
    expect(await use('call', { tool: 'studio/create_task', arguments: { x: 'x'.repeat(20_000) } })).toMatchObject({ error: true, text: expect.stringContaining('too long') })
    for (let n = 0; n < 10; n++) await ask({ n })
    expect(await use('call', { tool: 'studio/create_task', arguments: { n: 10 } })).toMatchObject({ error: true, text: expect.stringContaining('Too many') })
    expect(await ask({ n: 10 }, 'two')).toBeTruthy()
    delete h.env.ORBIT_VAULT_KEY
    expect(await use('call', { tool: 'studio/create_task', arguments: { n: 1 } }, 'two')).toMatchObject({ error: true, text: expect.stringContaining('vault key') })
  })

  it('wipe the arguments after use and forget the request after a day', async () => {
    const [used, denied] = [await ask({ n: 1 }), await ask({ n: 2 })]
    await ask({ n: 3 })
    await answer(used)
    await resume(used)
    await answer(denied, 'deny')
    const left = async () => (await h.db.prepare("SELECT COUNT(*) AS n, SUM(secret <> '') AS full FROM approvals").first())
    expect(await left()).toEqual({ n: 3, full: 1 })
    h.advance(1000)
    await h.call('POST', '/api/sources/connections/refresh')
    await h.app.scheduled(h.env)
    for (let i = 0; i < 8; i++) { h.advance(60); await h.app.scheduled(h.env) }
    expect(await left()).toEqual({ n: 3, full: 0 })
    h.advance(86400)
    for (let i = 0; i < 8; i++) { h.advance(60); await h.app.scheduled(h.env) }
    expect(await left()).toMatchObject({ n: 0 })
  })
})
