import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
let access: string, token: string
/** What reached the computer, and what reached the server. */
let told: string[], ran: number

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  key = await h.signIn()
  told = []
  ran = 0
  h.env.LINK = { idFromName: (n: string) => n, get: (m: string) => ({ fetch: async (url: string) => {
    told.push(`${m}${new URL(url).pathname}`)
    if (m === 'broken') throw new Error('no answer')
    return Response.json({ ok: true, online: true })
  } }) } as unknown as DurableObjectNamespace
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  h.outbound.handler = (_, init) => {
    const rpc = JSON.parse(String(init!.body))
    if (rpc.method === 'tools/call') ran++
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: rpc.method === 'tools/list' ? { tools: [{ name: 'write', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: 'ran' }] } })
  }
  await h.call('POST', `${M}/connections`, { name: 'board', url: 'https://board.example.dev/mcp', auth: 'none', token: '', expires_at: null, enabled: true })
  token = (await h.call('POST', `${M}/agents`, { name: 'Claude', connections: ['board'], enabled: true, expires_at: null })).data.token
})
afterEach(async () => { await h.close() })

const agent = (name: string, args: object) => h.call('POST', '/mcp/claude', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}` })
const ask = async () => JSON.parse((await agent('call', { tool: 'board/write', arguments: {} })).data.result.content[0].text)
const lock = () => h.call('POST', '/api/emergency')
const count = async (sql: string) => (await h.db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).first<{ n: number }>())!.n

async function runs() {
  const board = (await h.call('POST', '/api/m/kanban/boards', { name: 'Orbit' })).data.id
  for (const machine of ['mac', 'broken']) {
    await h.db.prepare('INSERT INTO machines (id, name, public_key, enabled, terminals, created_at) VALUES (?,?,?,1,?,0)').bind(machine, machine, machine, JSON.stringify([{ id: 'vps', device: 'vps' }])).run()
    const card = (await h.call('POST', `/api/m/kanban/boards/${board}/cards`, { title: machine, prompt: 'x', status: 'todo', mode: 'managed' })).data.id
    await h.db.prepare("UPDATE cards SET status = 'in_progress' WHERE id = ?").bind(card).run()
    await h.db.prepare("INSERT INTO runs (id, card_id, machine, workspace, harness, model, permission, session, state, actor, created_at) VALUES (?,?,?,'orbit','claude','','default','','running','owner',0)").bind(`r_${machine.padEnd(11, '0')}`, card, machine).run()
  }
}

describe('the emergency button', () => {
  it('needs a session and the same origin, but no recent passkey', async () => {
    const mine = h.cookie
    h.cookie = ''
    expect((await lock()).status).toBe(401)
    expect((await h.call('GET', '/api/emergency')).status).toBe(401)
    h.cookie = mine
    expect((await h.call('POST', '/api/emergency', undefined, { Origin: 'https://evil.example' })).status).toBe(403)
    expect(await count("meta WHERE key = 'paused'")).toBe(0)
    h.advance(10 * 60)
    expect((await lock()).status).toBe(200)
  })

  it('ends every session, also in other browsers, and what could start a new one', async () => {
    const first = h.cookie
    h.cookie = ''
    await h.login(key)
    const second = h.cookie
    const adding = await h.call('POST', '/api/auth/register/start', {})
    await h.bootstrap('left-over')
    expect((await lock()).headers.get('Set-Cookie')).toContain('Max-Age=0')
    for (const c of [first, second]) {
      h.cookie = c
      expect((await h.call('GET', '/api/settings')).status).toBe(401)
    }
    h.cookie = ''
    expect((await h.call('POST', `/api/auth/register/finish?id=${adding.data.id}&label=x`, key.register(adding.data.options.publicKey))).status).toBe(401)
    expect((await h.call('POST', '/api/auth/register/start', { code: 'left-over' })).status).toBe(401)
    expect((await h.login(key)).status).toBe(200)
  })

  it('refuses agents until the owner lets them go on with a passkey, and keeps their setup', async () => {
    const [pending, approved] = [await ask(), JSON.parse((await agent('call', { tool: 'board/write', arguments: { n: 2 } })).data.result.content[0].text)]
    await h.call('POST', `${M}/approvals/${approved.approval}/approve`)
    await lock()
    expect((await agent('search', {})).status).toBe(403)
    expect((await agent('resume', { approval: approved.approval })).status).toBe(403)
    expect(await count("approvals WHERE secret <> ''")).toBe(0)

    await h.login(key)
    expect((await h.call('GET', '/api/emergency')).data.paused_at).toBeGreaterThan(0)
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'agents_paused' }])
    h.advance(6 * 60)
    expect((await h.call('DELETE', '/api/emergency')).data).toEqual({ error: 'reauth' })
    expect((await agent('search', {})).status).toBe(403)
    await h.login(key)
    expect((await h.call('DELETE', '/api/emergency')).status).toBe(200)
    expect((await h.call('GET', '/api/attention')).data).toEqual([])
    expect((await agent('search', {})).data.result.content[0].text).toContain('board/write')
    // An answer from before does not count any more.
    for (const { approval } of [pending, approved]) expect((await agent('resume', { approval })).data.result.isError).toBe(true)
    expect(ran).toBe(0)
  })

  it('stops runs and terminals, also when one computer fails, and starts nothing new', async () => {
    await runs()
    await lock()
    expect(told).toEqual(expect.arrayContaining(['mac/term-end', 'broken/term-end', 'mac/stop', 'broken/stop']))
    expect((await h.db.prepare('SELECT machine, state FROM runs ORDER BY machine').all()).results).toEqual([{ machine: 'broken', state: 'stopped' }, { machine: 'mac', state: 'running' }])
    await h.login(key)
    await h.db.prepare("UPDATE runs SET state = 'stopped'").run()
    await h.db.prepare("UPDATE cards SET status = 'todo'").run()
    const { id } = (await h.db.prepare('SELECT id FROM cards LIMIT 1').first<{ id: string }>())!
    expect((await h.call('POST', `/api/m/kanban/cards/${id}/run`, { machine: 'mac', workspace: 'orbit', harness: 'claude' })).data).toEqual({ error: 'agents_paused' })
  })

  it('works when the audit log can not be written, and is in it otherwise', async () => {
    await lock()
    await h.login(key)
    await h.call('DELETE', '/api/emergency')
    expect((await h.db.prepare("SELECT action FROM audit WHERE action LIKE 'emergency.%' ORDER BY seq").all()).results).toEqual([{ action: 'emergency.lock' }, { action: 'emergency.resume' }])
    await h.db.prepare("CREATE TRIGGER full BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'full'); END").run()
    expect((await lock()).status).toBe(200)
    expect(await count('sessions')).toBe(0)
    expect((await agent('search', {})).status).toBe(403)
  })

  it('lets monitoring go on, but gives nothing to a computer that asks', async () => {
    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, scopes, created_at) VALUES ('t', 'vps', ?, 'devices,skills,vault-read', 0)").bind((await import('./harness.ts')).sha('x'.repeat(32))).run()
    await lock()
    const headers = { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${'x'.repeat(32)}` }
    expect((await h.call('POST', '/api/agent/devices', { tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [{ name: 'vps', online: true }] } }, headers)).status).toBe(200)
    for (const what of ['skills', 'vault']) expect((await h.call('GET', `/api/agent/${what}`, undefined, headers)).data).toEqual({ error: 'agents_paused' })
  })
})

describe('the times', () => {
  const put = (key: string, value: number) => h.call('PUT', '/api/settings', { changes: { [key]: value } })

  it('lets a request wait as long as the owner chose, and the answer 15 minutes', async () => {
    expect((await ask()).next).toContain('within 15 minutes')
    expect((await put('agents.approvals.wait', 4 * 3600)).status).toBe(200)
    const r = JSON.parse((await agent('call', { tool: 'board/write', arguments: { n: 2 } })).data.result.content[0].text)
    expect(r.next).toContain('within 4 hours')
    h.advance(3 * 3600)
    await h.login(key)
    expect((await h.call('GET', `${M}/approvals`)).data.approvals.map((a: any) => a.id)).toEqual([r.approval])
    await h.call('POST', `${M}/approvals/${r.approval}/approve`)
    h.advance(14 * 60)
    expect((await agent('resume', { approval: r.approval })).data.result.content[0].text).toBe('ran')
    expect((await put('agents.approvals.wait', 12 * 3600)).data).toEqual({ error: 'reauth' })
    expect((await put('agents.approvals.wait', 300)).status).toBe(200)
  })

  it('keeps an agent careful for the chosen time, and never cuts a longer one short', async () => {
    await h.db.prepare('UPDATE agents SET cautious = 1').run()
    await h.call('POST', `${M}/rules`, { pattern: '*/*', policy: 'allow' })
    const until = async () => (await h.db.prepare('SELECT outside_until AS u FROM agents').first<{ u: number }>())!.u - h.clock.now / 1000
    await put('agents.careful.length', 3600)
    await agent('call', { tool: 'board/write', arguments: {} })
    expect(await until()).toBe(3600)
    await put('agents.careful.length', 900)
    await agent('call', { tool: 'board/write', arguments: {} })
    expect(await until()).toBe(3600)
  })

  it('deletes history after the chosen time, and asks for the passkey before keeping less', async () => {
    const now = h.clock.now / 1000
    for (const days of [5, 20, 40]) {
      await h.db.prepare("INSERT INTO events (at, kind, module, actor, action, level, status) VALUES (?, 'dns', 'x', 'cron', 'dns.added', 'info', 'ok')").bind(now - days * 86400).run()
      await h.db.prepare("INSERT INTO tool_calls (at, agent, connection, tool, outcome, ms, bytes) VALUES (?, 'a', 'b', 'c', 'ok', 1, 1)").bind(now - days * 86400).run()
    }
    const left = async () => {
      const { Registry } = await import('../src/registry.ts')
      const { modules } = await import('../src/app.ts')
      const { pruneCalls } = await import('../src/agents.ts')
      const reg = new Registry(h.env, { now: () => h.clock.now, fetch: async () => new Response(null, { status: 404 }), accessKey: undefined as never }, modules)
      await reg.tick()
      await pruneCalls(reg)
      return [await count("events WHERE kind = 'dns'"), await count("tool_calls WHERE agent = 'a'")]
    }
    expect(await left()).toEqual([2, 2])
    h.advance(6 * 60)
    expect((await put('data.retention.events', 7 * 86400)).data).toEqual({ error: 'reauth' })
    await h.login(key)
    await put('data.retention.events', 7 * 86400)
    await put('data.retention.calls', 90 * 86400)
    expect(await left()).toEqual([1, 2])
  })
})
