import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signed } from '../src/paired-hub.ts'
import { harness, ORIGIN } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
let computer: ReturnType<typeof device>
/** What the Link connection of the computer was asked, and whether it is there. */
let probes: { app: string; tool: string }[], online: boolean

function device() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const id = publicKey.export({ format: 'jwk' }).x!
  return { id, sign: (text: string) => sign(null, Buffer.from(text), privateKey).toString('base64url') }
}

/** One request as orbit-link sends it. */
async function send(message: unknown, o: { app?: string; by?: ReturnType<typeof device>; time?: number; nonce?: string; change?: string; headers?: Record<string, string> } = {}) {
  const by = o.by ?? computer, app = o.app ?? 'herdr', time = String(o.time ?? h.clock.now), nonce = o.nonce ?? randomBytes(16).toString('base64url')
  const text = JSON.stringify(message)
  return h.call('POST', '/api/agent/hub', o.change ? JSON.parse(o.change) : message, {
    Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': h.agentJWT, 'MCP-Protocol-Version': '2025-11-25',
    'Orbit-Key': by.id, 'Orbit-Time': time, 'Orbit-Nonce': nonce, 'Orbit-App': app, 'Orbit-Signature': by.sign(signed(ORIGIN, time, nonce, app, text)), ...o.headers,
  })
}
const call = (tool: string, args: object = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool, arguments: args } } })
const connect = (app = 'herdr', machine = 'mac') => h.call('POST', `${M}/apps`, { machine, app })
const listed = async () => (await h.call('GET', `${M}/list`)).data
const agent = async (id = 'herdr-mac') => (await listed()).agents.find((a: { id: string }) => a.id === id)
const tool = async (name: string) => (await listed()).tools.find((t: { connection: string; name: string }) => t.connection === 'orbit' && t.name === name)

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  key = await h.signIn()
  computer = device()
  probes = []
  online = true
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: async (url: string, init?: RequestInit) => {
    if (new URL(url).pathname !== '/probe') return Response.json({ ok: true, online })
    const p = JSON.parse(String(init!.body)) as { app: string; tool: string }
    probes.push({ app: p.app, tool: p.tool })
    if (!online) return Response.json({ type: 'error', code: 'machine_offline' })
    const r = await send(call(p.tool), { app: p.app })
    return Response.json(r.status === 200 ? { type: 'result', result: { text: r.data.result.content[0].text } } : { type: 'error', code: 'refused' })
  } }) } as unknown as DurableObjectNamespace
  await h.db.prepare("INSERT INTO machines (id, name, public_key, version, created_at, enabled) VALUES ('mac', 'Mac', ?, '7', 1, 1)").bind(computer.id).run()
  await h.call('POST', `${M}/connections`, { name: 'Orbit', url: 'orbit://self', auth: 'none', token: '', expires_at: null, enabled: true })
  await h.call('POST', '/api/m/kanban/boards', { name: 'Work' })
})
afterEach(async () => { await h.close() })

describe('connecting an app', () => {
  it('needs a new passkey login, then makes a small agent and proves it with one real call', async () => {
    h.advance(601)
    expect((await connect()).data.error).toBe('reauth')
    await h.login(key)
    const made = await connect()
    expect(made.data).toMatchObject({ ok: true, id: 'herdr-mac', probe: { ok: true, tool: 'orbit/kanban_boards', count: 1 } })
    expect(made.data.token).toBeUndefined()
    expect(await agent()).toMatchObject({ name: 'Herdr on Mac', connections: ['orbit'], only_tools: ['orbit/kanban_boards', 'orbit/kanban_cards', 'orbit/kanban_card'], cautious: true, link: { machine: 'mac', app: 'herdr', ok_at: Math.floor(h.clock.now / 1000), error: '' } })
    expect((await tool('kanban_boards')).verdict).toBe('allow')
    // Only what the preset names was allowed.
    expect((await tool('overview')).state).toBe('new')
  })

  it('never loosens what the owner decided', async () => {
    const t = await tool('kanban_cards')
    await h.call('PUT', `${M}/connections/orbit/tools`, { policy: 'block', tools: [{ name: t.name, hash: t.hash }] })
    await h.call('POST', `${M}/rules`, { pattern: 'orbit/kanban_boards', policy: 'ask' })
    const made = await connect()
    expect(made.data.probe).toMatchObject({ ok: true })
    expect((await tool('kanban_cards')).verdict).toBe('block')
    expect((await tool('kanban_boards')).verdict).toBe('ask')
    // The call waits for the owner, so this is not proof.
    expect((await agent()).link).toMatchObject({ ok_at: 0, error: 'tool_blocked' })
  })

  it('reconnects the same app instead of making a second one', async () => {
    await connect()
    const a = await agent()
    await h.call('PUT', `${M}/agents/herdr-mac`, { ...a, enabled: false })
    expect((await connect()).data).toMatchObject({ id: 'herdr-mac', probe: { ok: true } })
    expect((await listed()).agents).toHaveLength(1)
    expect((await agent()).enabled).toBe(true)
  })

  it('waits for a computer that is away', async () => {
    online = false
    expect((await connect()).data.probe).toMatchObject({ ok: false, code: 'machine_offline' })
    expect((await agent()).link).toMatchObject({ ok_at: 0, error: '' })
    online = true
    expect((await h.call('POST', `${M}/apps/herdr-mac/test`)).data.probe).toMatchObject({ ok: true, count: 1 })
  })

  it('refuses a computer that is too old, unknown or switched off, and an unknown app', async () => {
    expect((await connect('herdr', 'vps')).status).toBe(404)
    expect((await connect('shell')).status).toBe(400)
    await h.db.prepare("UPDATE machines SET version = '6'").run()
    expect((await connect()).data.error).toBe('link_old')
    await h.db.prepare("UPDATE machines SET version = '7', enabled = 0").run()
    expect((await connect()).status).toBe(404)
  })

  it('has no token and no other way in', async () => {
    await connect()
    expect((await h.call('POST', `${M}/agents/herdr-mac/token`)).data.error).toBe('app_has_no_token')
    expect((await h.call('POST', `${M}/agents/herdr-mac/browser`)).data.error).toBe('app_has_no_token')
    const access = await h.jwt({ email: undefined, common_name: 'x.access' }, { aud: 'aud-mcp' })
    const r = await h.call('POST', '/mcp/herdr-mac', call('orbit/kanban_boards'), { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${'x'.repeat(43)}` })
    expect(r.status).toBe(401)
  })
})

describe('a signed request', () => {
  beforeEach(async () => { await connect() })

  it('works once, from that computer, for that app, as it was signed', async () => {
    const nonce = randomBytes(16).toString('base64url')
    expect((await send(call('orbit/kanban_boards'), { nonce })).status).toBe(200)
    expect((await send(call('orbit/kanban_boards'), { nonce })).status).toBe(401)
    expect((await send(call('orbit/kanban_boards'), { by: device() })).status).toBe(401)
    expect((await send(call('orbit/kanban_boards'), { change: JSON.stringify(call('orbit/overview')) })).status).toBe(401)
    expect((await send(call('orbit/kanban_boards'), { headers: { 'Orbit-App': 'terminal' } })).status).toBe(401)
    for (const off of [-6, 6]) expect((await send(call('orbit/kanban_boards'), { time: h.clock.now + off * 60_000 })).status).toBe(401)
    expect((await send(call('orbit/kanban_boards'), { headers: { 'Orbit-Signature': '' } })).status).toBe(401)
    // The Access application of the agent is still in front.
    expect((await send(call('orbit/kanban_boards'), { headers: { 'Cf-Access-Jwt-Assertion': '' } })).status).toBe(403)
  })

  it('says what to do for an app that is not connected', async () => {
    const r = await send(call('orbit/kanban_boards'), { app: 'terminal' })
    expect(r.status).toBe(403)
    expect(r.data.error.message).toContain('Connect app')
  })

  it('reaches only the tools of the preset', async () => {
    await h.call('POST', `${M}/rules`, { pattern: 'orbit/*', policy: 'allow' })
    const r = await send(call('orbit/overview'))
    expect(r.data.result).toMatchObject({ isError: true })
  })

  it('stops at once when the app, the computer or all agents are switched off', async () => {
    await h.db.prepare('UPDATE machines SET enabled = 0').run()
    expect((await send(call('orbit/kanban_boards'))).status).toBe(403)
    await h.db.prepare('UPDATE machines SET enabled = 1').run()
    await h.db.prepare("UPDATE agents SET enabled = 0 WHERE id = 'herdr-mac'").run()
    expect((await send(call('orbit/kanban_boards'))).status).toBe(401)
    await h.call('DELETE', `${M}/agents/herdr-mac`)
    expect((await send(call('orbit/kanban_boards'))).status).toBe(403)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM app_links').first<{ n: number }>())!.n).toBe(0)
  })

  it('loses its apps with the computer', async () => {
    expect((await h.call('DELETE', `${M}/machines/mac`)).status).toBe(200)
    expect((await listed()).agents).toHaveLength(0)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM app_links').first<{ n: number }>())!.n).toBe(0)
  })
})
