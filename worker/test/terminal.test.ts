import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LinkHub } from '../src/link.ts'
import { harness, ORIGIN, sha } from './harness.ts'

const P = '/api/m/devices/terminal/vps/tokyo'
let h: Awaited<ReturnType<typeof harness>>
let asked: string[]
let key: Awaited<ReturnType<typeof h.signIn>>

class FakeSocket {
  readyState = 1
  sent: any[] = []
  tags: string[] = []
  attachment: unknown
  serializeAttachment(v: unknown) { this.attachment = structuredClone(v) }
  deserializeAttachment() { return this.attachment }
  send(v: string) { this.sent.push(JSON.parse(v)) }
  close() { this.readyState = 3 }
}

beforeEach(async () => {
  vi.stubGlobal('WebSocketRequestResponsePair', class {})
  vi.stubGlobal('WebSocketPair', class { 0 = new FakeSocket(); 1 = new FakeSocket() })
  h = await harness()
  key = await h.signIn()
  asked = []
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: async (url: string) => { asked.push(new URL(url).pathname); return Response.json({ ticket: 't1' }) } }) } as unknown as DurableObjectNamespace
  await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at, terminals) VALUES ('vps', 'VPS', 'k', 1, ?)").bind(JSON.stringify([{ id: 'tokyo', device: 'tokyo' }])).run()
})
afterEach(async () => { vi.unstubAllGlobals(); await h.close() })

describe('terminal routes', () => {
  const open = (body?: unknown) => h.call('POST', P, body)
  const signature = async () => {
    const start = await h.call('POST', '/api/auth/login/start')
    return { passkey: { id: start.data.id, response: key.assert(start.data.options.publicKey) } }
  }

  it('gives a ticket only with a passkey or PIN in the request itself, for a listed host', async () => {
    // Just signed in, and still not enough.
    expect((await open()).data.error).toBe('confirm')
    expect((await open({ proof: {} })).data.error).toBe('confirm')
    expect(asked).toEqual([])
    const proof = await signature()
    expect((await open({ proof })).data).toEqual({ ticket: 't1' })
    // A signature works once.
    expect((await open({ proof })).data.error).toBe('confirm')
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    h.advance(600)
    expect((await open({ proof: { pin: '246810' } })).data).toEqual({ ticket: 't1' })
    expect((await h.call('POST', '/api/m/devices/terminal/vps/other', { proof: { pin: '246810' } })).status).toBe(404)
  })

  it('ends the session after five wrong PINs', async () => {
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    for (let i = 0; i < 4; i++) expect((await open({ proof: { pin: '000000' } })).data.error).toBe('wrong_pin')
    expect((await open({ proof: { pin: '000000' } })).data.error).toBe('pin_locked_out')
    expect((await open({ proof: { pin: '246810' } })).status).toBe(401)
    expect(asked).toEqual([])
  })

  it('opens a socket only for this site, signed in, with the module on', async () => {
    const open = (headers: Record<string, string>) => h.call('GET', '/api/terminal/vps?ticket=t1', undefined, headers)
    expect((await open({})).status).toBe(403)
    expect((await open({ Upgrade: 'websocket', Origin: 'https://evil.example' })).status).toBe(403)
    expect((await open({ Upgrade: 'websocket', Origin: ORIGIN, Cookie: '' })).status).toBe(401)
    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES ('a', 'x', ?, 0)").bind(sha('x'.repeat(43))).run()
    expect((await open({ Upgrade: 'websocket', Origin: ORIGIN, Cookie: '', Authorization: `Bearer ${'x'.repeat(43)}` })).status).toBe(401)
    expect(asked).toEqual([])
    await h.call('PUT', '/api/modules/devices', { enabled: false })
    expect(asked).toEqual(['/term-end'])
    expect((await open({ Upgrade: 'websocket', Origin: ORIGIN })).status).toBe(403)
    expect((await h.call('POST', P, {})).status).toBe(403)
  })
})

describe('terminal sessions', () => {
  let sockets: FakeSocket[]
  let hub: LinkHub
  const stored = new Map<string, unknown>()
  const link = () => sockets[0]
  const ticket = async () => (await (await hub.fetch(new Request('https://link/ticket', { method: 'POST', body: JSON.stringify({ machine: 'vps', target: 'tokyo' }) }))).json<{ ticket: string }>()).ticket
  // Node refuses to build a 101 response, which only Cloudflare can do.
  const attach = async (t: string) => {
    const before = sockets.length
    const res = await hub.fetch(new Request(`https://link/term?ticket=${t}&cols=90&rows=30&session=${sha(h.cookie.split('=')[1])}`)).catch(() => undefined)
    return { status: res?.status, ws: sockets.length > before ? sockets.at(-1)! : undefined }
  }
  const say = (ws: FakeSocket, m: unknown) => hub.webSocketMessage(ws as unknown as WebSocket, JSON.stringify(m))
  const closed = () => h.db.prepare("SELECT target FROM audit WHERE action = 'terminal.closed'").all<{ target: string }>()

  beforeEach(async () => {
    sockets = []
    stored.clear()
    const state = {
      setWebSocketAutoResponse() {}, getWebSocketAutoResponseTimestamp: () => null,
      acceptWebSocket(ws: FakeSocket, tags: string[] = []) { ws.tags = tags; sockets.push(ws) },
      getWebSockets: (tag?: string) => sockets.filter((s) => !tag || s.tags.includes(tag)),
      storage: { get: async (k: string) => stored.get(k), put: async (k: string, v: unknown) => { stored.set(k, v) }, delete: async (k: string) => stored.delete(k) },
    }
    hub = new LinkHub(state as unknown as DurableObjectState, h.env)
    await hub.fetch(new Request('https://link/connect', { headers: { 'Orbit-Machine': 'vps' } })).catch(() => {})
  })

  it('carries keys down and output up, and logs only that it happened', async () => {
    const t = await ticket()
    const { ws } = await attach(t)
    expect((await attach(t)).status).toBe(401)
    const id = link().sent.at(-1).id
    expect(link().sent.at(-1)).toEqual({ type: 'term-open', id, target: 'tokyo', cols: 90, rows: 30 })
    await say(ws!, { d: 'bHMK', command: 'x' })
    expect(link().sent.at(-1)).toEqual({ type: 'term-in', id, data: 'bHMK' })
    await say(ws!, { r: [100, 40] })
    expect(link().sent.at(-1)).toEqual({ type: 'term-size', id, cols: 100, rows: 40 })
    await say(link(), { type: 'term', id, data: 'c2VjcmV0' })
    expect(ws!.sent).toEqual([{ d: 'c2VjcmV0' }])
    await say(link(), { type: 'term-closed', id, data: 'closed after being idle' })
    expect(ws!.sent.at(-1)).toEqual({ x: 'closed after being idle' })
    const log = (await closed()).results
    expect(log).toHaveLength(1)
    expect(log[0].target).toMatch(/^vps\/tokyo \d+s$/)
  })

  it('allows two at once, and ends them all on request or with the computer', async () => {
    const one = (await attach(await ticket())).ws!
    const two = (await attach(await ticket())).ws!
    expect((await attach(await ticket())).status).toBe(429)
    await hub.fetch(new Request('https://link/term-end'))
    expect([one.readyState, two.readyState, link().readyState]).toEqual([3, 3, 1])
    const three = (await attach(await ticket())).ws!
    await hub.fetch(new Request('https://link/close'))
    await vi.waitFor(() => expect(three.readyState).toBe(3))
  })
})
