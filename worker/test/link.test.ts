import { generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Answer, type Call, LinkHub, offers } from '../src/link.ts'
import { harness, ORIGIN } from './harness.ts'

const M = '/api/m/tools'
const HASH = '0123456789abcdef'
const OTHER = 'fedcba9876543210'
const offer = (over = {}) => ({ name: 'notes', kind: 'socket', hash: HASH, ...over })

/** What this computer signs with, as internal/link/key.go does. */
function computer() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ format: 'jwk' }).x!
  const headers = (time: number, origin = ORIGIN) => ({ 'Orbit-Key': key, 'Orbit-Time': String(time), 'Orbit-Signature': sign(null, Buffer.from(`orbit-link-1\n${origin}\n${time}`), privateKey).toString('base64url') })
  return { key, headers }
}

class FakeSocket {
  readyState = 1
  sent: any[] = []
  closed?: number
  attachment: unknown
  serializeAttachment(v: unknown) { this.attachment = structuredClone(v) }
  deserializeAttachment() { return this.attachment }
  send(v: string) { this.sent.push(JSON.parse(v)) }
  close(code: number) { this.closed = code; this.readyState = 3 }
}

/** Just enough of a Durable Object's state. */
function fakeState() {
  const sockets: FakeSocket[] = []
  return { sockets, heard: null as Date | null, setWebSocketAutoResponse() {}, waitUntil() {}, acceptWebSocket(ws: FakeSocket) { sockets.push(ws) }, getWebSockets: () => sockets, getWebSocketAutoResponseTimestamp() { return this.heard } }
}

let h: Awaited<ReturnType<typeof harness>>
beforeEach(() => {
  vi.stubGlobal('WebSocketRequestResponsePair', class {})
  vi.stubGlobal('WebSocketPair', class { 0 = new FakeSocket(); 1 = new FakeSocket() })
})
afterEach(async () => { vi.unstubAllGlobals(); vi.useRealTimers(); await h?.close() })

describe('the connection object', () => {
  let state: ReturnType<typeof fakeState>
  let hub: LinkHub
  const ask = (path: string, c?: Partial<Call>) => hub.fetch(new Request(`https://link${path}`, c && { method: 'POST', body: JSON.stringify({ server: 'notes', hash: HASH, method: 'tools/list', params: {}, ms: 200, ...c }) })).then((r) => r.json<any>())
  // Node refuses to build a 101 response, which only Cloudflare can do.
  const join = async () => { await hub.fetch(new Request('https://link/connect', { headers: { 'Orbit-Machine': 'vps' } })).catch(() => {}); return state.sockets.at(-1)! }
  const say = (ws: FakeSocket, m: unknown) => hub.webSocketMessage(ws as unknown as WebSocket, typeof m === 'string' ? m : JSON.stringify(m))
  const sent = async (ws: FakeSocket) => { await vi.waitFor(() => expect(ws.sent.length).toBeGreaterThan(0)); return ws.sent.at(-1) }

  beforeEach(async () => {
    h = await harness()
    state = fakeState()
    hub = new LinkHub(state as unknown as DurableObjectState, h.env)
    await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at) VALUES ('vps', 'VPS', 'k', 1)").run()
  })

  it('passes a request down and its answer up', async () => {
    expect(await ask('/call', {})).toEqual({ type: 'error', code: 'machine_offline' })
    const ws = await join()
    const answer = ask('/call', {})
    const down = await sent(ws)
    expect(down).toEqual({ type: 'call', id: down.id, server: 'notes', hash: HASH, method: 'tools/list', params: {}, ms: 200 })
    await say(ws, { type: 'result', id: 'someone-else', result: { wrong: 1 } })
    await say(ws, { type: 'result', id: down.id, result: { tools: [] } })
    expect(await answer).toEqual({ type: 'result', result: { tools: [] } })
  })

  it('tells silence, a lost connection and a silent computer apart', async () => {
    const ws = await join()
    expect(await ask('/call', { ms: 20 })).toEqual({ type: 'error', code: 'no_answer' })
    ws.sent = []
    const answer = ask('/call', { ms: 5000 })
    await sent(ws)
    ws.readyState = 3
    await hub.webSocketClose(ws as unknown as WebSocket)
    expect(await answer).toEqual({ type: 'error', code: 'link_lost' })
    expect(await ask('/state')).toEqual({ online: false })
    const again = await join()
    expect(await ask('/state')).toEqual({ online: true })
    ;(again.attachment as { at: number }).at -= 71_000
    expect(await ask('/state')).toEqual({ online: false })
    state.heard = new Date()
    expect(await ask('/state')).toEqual({ online: true })
  })

  it('keeps one connection, and closes on demand', async () => {
    const first = await join()
    const second = await join()
    expect([first.closed, second.closed]).toEqual([4000, undefined])
    await ask('/close')
    expect(second.closed).toBe(1000)
  })

  it('stores only a well-formed hello', async () => {
    const ws = await join()
    await h.db.prepare("INSERT INTO connections (id, name, url, checked_at, created_at) VALUES ('notes', 'notes', ?, 5, 1)").bind(`link://vps/notes#${HASH}`).run()
    await say(ws, { type: 'hello', version: '1', servers: [offer({ command: ['secret'] })] })
    expect(await h.db.prepare('SELECT offers, version FROM machines').first()).toEqual({ offers: JSON.stringify([offer()]), version: '1' })
    expect(await h.db.prepare('SELECT checked_at FROM connections').first()).toEqual({ checked_at: 0 })
    // The host name is how the Harness page knows which tailnet device this is.
    await say(ws, { type: 'hello', version: '1', servers: [], specs: { host: 'MacBook.local' } })
    expect(await h.db.prepare('SELECT host FROM machines').first()).toEqual({ host: 'macbook' })
    await say(ws, { type: 'hello', servers: [offer({ name: '../x' })] })
    expect(ws.closed).toBe(1008)
    const next = await join()
    await say(next, 'not json')
    expect(next.closed).toBe(1007)
  })

  it('checks every offer', () => {
    expect(offers([offer(), offer({ name: 'vault', kind: 'command' })])).toHaveLength(2)
    for (const bad of [null, {}, [offer(), offer()], [offer({ kind: 'shell' })], [offer({ hash: 'x' })], [null], Array(31).fill(0).map((_, i) => offer({ name: `s${i}` }))]) expect(offers(bad)).toBeNull()
  })
})

describe('computers', () => {
  let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
  let pc: ReturnType<typeof computer>
  /** Requests that reached the object of a computer. */
  let calls: { id: string; path: string; call?: Call }[]
  let reply: (c: Call) => Answer
  const TOOLS = [{ name: 'search_memory', description: 'Search', inputSchema: { type: 'object' } }, { name: 'get_note', description: 'Read', inputSchema: { type: 'object' } }]

  beforeEach(async () => {
    calls = []
    reply = (c) => ({ type: 'result', result: c.method === 'tools/list' ? { tools: TOOLS } : { content: [{ type: 'text', text: 'found' }] } })
    h = await harness({
      ORBIT_VAULT_KEY: 'ab'.repeat(32),
      LINK: {
        idFromName: (id: string) => id,
        get: (id: string) => ({ fetch: async (url: string, init?: RequestInit) => {
          const path = new URL(url).pathname
          const call = init?.body ? JSON.parse(String(init.body)) as Call : undefined
          calls.push({ id, path, call })
          return path === '/call' ? Response.json(reply(call!)) : Response.json({ online: true })
        } }),
      } as unknown as DurableObjectNamespace,
    })
    key = await h.signIn()
    pc = computer()
  })

  const add = (over = {}) => h.call('POST', `${M}/machines`, { name: 'VPS', key: pc.key, ...over })
  const share = (...list: object[]) => h.db.prepare("UPDATE machines SET offers = ? WHERE id = 'vps'").bind(JSON.stringify(list)).run()
  const start = (hash = HASH, server = 'notes') => h.call('POST', `${M}/machines/vps/servers/${server}`, { hash })
  const list = async () => (await h.call('GET', `${M}/list`)).data
  const connect = (headers: Record<string, string>) => h.call('GET', '/api/agent/link', undefined, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Cookie: '', Upgrade: 'websocket', ...headers })

  it('adding one needs a new passkey login, and switching off does not', async () => {
    h.advance(400)
    expect(await add()).toMatchObject({ status: 403, data: { error: 'reauth' } })
    await h.login(key)
    expect(await add()).toMatchObject({ status: 200, data: { id: 'vps' } })
    expect(await add()).toMatchObject({ status: 409, data: { error: 'name_taken' } })
    expect(await add({ name: 'Other' })).toMatchObject({ status: 409, data: { error: 'machine_known' } })
    expect(await add({ name: 'Bad', key: 'short' })).toMatchObject({ status: 400 })
    h.advance(400)
    expect(await h.call('POST', `${M}/machines/vps/off`)).toMatchObject({ status: 200 })
    expect(calls.at(-1)).toMatchObject({ id: 'vps', path: '/close' })
    expect((await list()).machines[0]).toMatchObject({ enabled: false, online: false })
    expect(await h.call('POST', `${M}/machines/vps/on`)).toMatchObject({ status: 403, data: { error: 'reauth' } })
    const { results } = await h.db.prepare("SELECT target FROM audit WHERE action = 'tools.machine_added'").all<{ target: string }>()
    expect(results).toHaveLength(1)
    expect(results[0].target).not.toContain(pc.key)
  })

  it('lets a computer in only with a fresh signature that is used once', async () => {
    const t = h.clock.now
    expect((await connect(pc.headers(t))).status, 'unknown key').toBe(401)
    await add()
    expect((await connect({ ...pc.headers(t), Upgrade: '' })).status).toBe(426)
    expect((await connect({ ...pc.headers(t), 'Cf-Access-Jwt-Assertion': await h.jwt() })).status, 'a person').toBe(403)
    expect((await connect(pc.headers(t - 301_000))).status, 'old').toBe(401)
    expect((await connect(pc.headers(t + 301_000))).status, 'future').toBe(401)
    expect((await connect(pc.headers(t, 'https://evil.example'))).status, 'for another address').toBe(401)
    expect((await connect({ ...computer().headers(t), 'Orbit-Key': pc.key })).status, 'other key').toBe(401)
    expect((await connect({ ...pc.headers(t), 'Orbit-Time': String(t + 1) })).status, 'changed time').toBe(401)
    expect(calls).toEqual([])
    expect((await connect(pc.headers(t))).status).toBe(200)
    expect(calls).toEqual([{ id: 'vps', path: '/connect', call: undefined }])
    expect((await connect(pc.headers(t))).status, 'replayed').toBe(401)
    expect((await connect(pc.headers(t - 1))).status, 'older').toBe(401)
    expect((await connect(pc.headers(t + 1))).status).toBe(200)
    await h.call('POST', `${M}/machines/vps/off`)
    expect((await connect(pc.headers(t + 2))).status, 'switched off').toBe(403)
  })

  it('uses a shared server like any other, under the same rules', async () => {
    await add()
    await share(offer())
    expect(await start(OTHER)).toMatchObject({ status: 409, data: { error: 'tool_changed' } })
    expect((await start(HASH, 'shell')).status).toBe(404)
    expect(await start()).toMatchObject({ status: 200, data: { id: 'notes' } })
    let d = await list()
    expect(d.connections[0]).toMatchObject({ id: 'notes', machine: 'vps', error: '', protocol: '2026-07-28' })
    expect(d.tools.map((t: any) => [t.name, t.verdict])).toEqual([['get_note', 'ask'], ['search_memory', 'ask']])
    expect(d.machines[0].servers).toEqual([{ ...offer(), connection: 'notes', changed: false }])
    await h.call('PUT', `${M}/connections/notes/tools`, { policy: 'allow', tools: d.tools.map((t: any) => ({ name: t.name, hash: t.hash })) })
    const agent = (await h.call('POST', `${M}/agents`, { name: 'Claude', connections: ['notes'], enabled: true, expires_at: null })).data.token
    const access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
    const use = async () => (await h.call('POST', '/mcp/claude', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool: 'notes/search_memory', arguments: { query: 'go' } } } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${agent}` })).data.result
    expect(await use()).toEqual({ content: [{ type: 'text', text: 'found' }] })
    expect(calls.at(-1)).toEqual({ id: 'vps', path: '/call', call: { server: 'notes', hash: HASH, method: 'tools/call', params: { name: 'search_memory', arguments: { query: 'go' } }, ms: 40_000 } })
    expect(h.outbound.calls).toEqual([])

    for (const [answer, text] of [[{ type: 'error', code: 'machine_offline' }, '(machine_offline)'], [{ type: 'error', code: 'refused', message: 'no such note' }, '(refused): no such note'], [{ type: 'error', code: '<b>odd</b>' }, '(failed)']] as [Answer, string][]) {
      reply = () => answer
      expect((await use()).content[0].text).toContain(text)
    }

    // The command on the computer changed: the owner has to look again.
    reply = (c) => ({ type: 'result', result: c.method === 'tools/list' ? { tools: TOOLS } : { content: [] } })
    await share(offer({ hash: OTHER }))
    expect((await list()).machines[0].servers[0].changed).toBe(true)
    expect(await start(OTHER)).toMatchObject({ status: 200, data: { id: 'notes' } })
    d = await list()
    expect(d.tools.map((t: any) => t.verdict)).toEqual(['ask', 'ask'])

    const before = calls.filter((c) => c.path === '/call').length
    await h.call('POST', `${M}/machines/vps/off`)
    expect((await h.call('POST', `${M}/connections/notes/sync`)).status).toBe(200)
    expect((await list()).connections[0].error).toBe('machine_off')
    expect(calls.filter((c) => c.path === '/call')).toHaveLength(before)
  })

  it('cannot be pointed elsewhere, and goes only when nothing uses it', async () => {
    await add()
    await share(offer())
    await start()
    expect(await h.call('PUT', `${M}/connections/notes`, { name: 'My notes', url: 'https://evil.example.dev/mcp', auth: 'none', enabled: false, expires_at: null })).toMatchObject({ status: 200 })
    expect((await list()).connections[0]).toMatchObject({ name: 'My notes', enabled: false, machine: 'vps', url: `link://vps/notes#${HASH}` })
    const form = { name: 'X', url: `link://vps/notes#${HASH}`, auth: 'none', enabled: true, expires_at: null }
    expect(await h.call('POST', `${M}/connections`, form)).toMatchObject({ status: 400, data: { error: 'invalid_input' } })
    expect(await h.call('DELETE', `${M}/machines/vps`)).toMatchObject({ status: 409, data: { error: 'machine_in_use' } })
    await h.call('DELETE', `${M}/connections/notes`)
    expect((await h.call('DELETE', `${M}/machines/vps`)).status).toBe(200)
    expect((await connect(pc.headers(h.clock.now))).status).toBe(401)
  })
})
