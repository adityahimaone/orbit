import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness() })
afterEach(async () => { await h.close() })

const T = () => Math.floor(h.clock.now / 1000)
const event = (at: number, over: Record<string, string> = {}) => {
  const e = { kind: 'sync', module: 'github', source: 'github', actor: 'cron', action: 'sync.ok', level: 'info', status: 'ok', target: '', params: '{}', ...over }
  return h.db.prepare('INSERT INTO events (at, kind, module, source, actor, action, level, status, target, params) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(at, e.kind, e.module, e.source, e.actor, e.action, e.level, e.status, e.target, e.params).run()
}
const get = async (query = '') => (await h.call('GET', `/api/log?${query}`)).data

describe('log access', () => {
  it('needs Access and a passkey session, and is read only', async () => {
    for (const path of ['/api/log', '/api/log/facets', '/api/log/export?format=csv', '/api/prefs']) {
      expect((await h.call('GET', path)).status).toBe(401)
      expect((await h.call('GET', path, undefined, { 'Cf-Access-Jwt-Assertion': '' })).status).toBe(403)
    }
    await h.signIn()
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await h.call(method, '/api/log', {})).status).toBe(404)
    await h.call('POST', '/api/auth/lock')
    expect((await h.call('GET', '/api/log')).status).toBe(423)
  })
})

describe('log filters', () => {
  beforeEach(async () => {
    await h.signIn() // audit: passkey.register
    await event(T() - 1000)
    await event(T() - 500, { module: 'devices', source: 'tailscale', actor: 'agent', action: 'sync.failed', level: 'error', status: 'error', params: '{"error":"100% broken"}' })
    await event(T() - 100, { kind: 'attention', module: 'devices', source: '', actor: 'system', action: 'attention.opened', level: 'warn', status: 'open', target: 'disk_high', params: '{"name":"vps_sg"}' })
    await h.call('PUT', '/api/modules/github', { enabled: false })
  })

  it('merges audit and events, newest first, with the chain hashes', async () => {
    const v = await get()
    expect(v.total).toBe(5)
    expect(v.entries.map((e: any) => e.log)).toEqual(['audit', 'audit', 'attention', 'sync', 'sync'])
    expect(v.entries[0]).toMatchObject({ action: 'module.disable', module: 'github', actor: 'user' })
    expect(v.entries[0].hash).toHaveLength(64)
    expect((await get('order=asc')).entries[0].action).toBe('sync.ok')
  })

  it('combines every filter', async () => {
    const only = async (query: string) => (await get(query)).entries.map((e: any) => e.action)
    expect(await only('module=devices')).toEqual(['attention.opened', 'sync.failed'])
    expect(await only('module=devices&level=error&actor=agent&status=error&log=sync&source=tailscale&action=sync.failed')).toEqual(['sync.failed'])
    expect(await only('module=devices&level=error&actor=cron')).toEqual([])
    expect(await only(`from=${T() - 600}&to=${T() - 50}`)).toEqual(['attention.opened', 'sync.failed'])
    expect(await only('q=disk_high')).toEqual(['attention.opened'])
    // Wildcards in the search text are literal.
    expect(await only('q=100%25%20broken')).toEqual(['sync.failed'])
    expect(await only('q=vps_sg&level=warn')).toEqual(['attention.opened'])
    expect(await only('q=%25')).toEqual(['sync.failed'])
    expect(await only("q=' OR 1=1 --")).toEqual([])
    expect((await h.call('GET', '/api/log?from=abc')).status).toBe(400)
  })

  it('paginates with a total', async () => {
    const a = await get('size=2')
    const c = await get('size=2&page=3')
    expect([a.total, a.entries.length, c.entries.length]).toEqual([5, 2, 1])
    expect(c.entries[0].action).toBe('sync.ok')
  })

  it('exports the filtered rows and defuses spreadsheet formulas', async () => {
    await event(T(), { action: 'sync.ok', target: '=HYPERLINK("x")' })
    const csv = await h.call('GET', '/api/log/export?format=csv&module=github&log=sync')
    expect(csv.headers.get('Content-Disposition')).toContain('orbit-log.csv')
    expect(csv.data.trim().split('\r\n')).toHaveLength(3)
    expect(csv.data).toContain(`"'=HYPERLINK(""x"")"`)
    const out = await h.call('GET', '/api/log/export?format=json&level=error')
    expect(out.data.map((e: any) => e.action)).toEqual(['sync.failed'])
  })

  it('splits a large export into chunks and stops at five', async () => {
    const insert = `INSERT INTO events (at, kind, module, actor, action, level, status) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5200) SELECT i, 'dns', 'cloudflare', 'cron', 'dns.added', 'info', 'ok' FROM n`
    await h.db.prepare(insert).run()
    const chunk = (n: number, format = 'csv') => h.call('GET', `/api/log/export?format=${format}&log=dns&chunk=${n}`)
    const first = await chunk(1)
    expect([first.headers.get('X-Next-Chunk'), first.data.trim().split('\r\n').length]).toEqual(['2', 1001])
    const second = await chunk(2)
    expect([second.data.trim().split('\r\n').length, second.data.startsWith('"e:')]).toEqual([1000, true])
    expect((await chunk(5, 'json')).headers.get('X-Next-Chunk')).toBeNull()
  })

  it('lists what can be filtered on', async () => {
    const f = (await h.call('GET', '/api/log/facets')).data
    expect(f.sources).toEqual(['github', 'tailscale'])
    expect(f.actions).toContain('module.disable')
    expect((await h.call('GET', '/api/audit')).data.intact).toBe(true)
  })
})

describe('what gets logged', () => {
  const TOKEN = 'a'.repeat(43)
  const push = (body: object) => h.call('POST', '/api/agent/devices', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
  const snap = (disk: number) => ({ tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [{ name: 'a', online: true, disk_pct: disk }] } })
  const actions = async () => (await h.db.prepare('SELECT action FROM events ORDER BY id').all<{ action: string }>()).results.map((r) => r.action)

  it('logs changes and hourly heartbeats, not every push', async () => {
    await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES (?,?,?,0)').bind('x', 'vps', sha(TOKEN)).run()
    for (let i = 0; i < 3; i++) { await push(snap(10)); h.advance(60) }
    expect(await actions()).toEqual(['sync.ok'])
    await push(snap(95)); h.advance(60)
    await push(snap(10)); h.advance(60)
    await push({ tailscale: { error: 'boom' } }); h.advance(60)
    await push({ tailscale: { error: 'boom' } }); h.advance(60)
    await push(snap(10))
    const list = await actions()
    expect(list.filter((a) => a === 'sync.failed')).toHaveLength(1)
    expect(list.filter((a) => a === 'sync.ok')).toHaveLength(2)
    expect(list.filter((a) => a === 'attention.opened').length).toBeGreaterThanOrEqual(1)
    h.advance(3600)
    await push(snap(10))
    expect((await actions()).filter((a) => a === 'sync.ok')).toHaveLength(3)
  })

  it('records proxied hostnames that appear or disappear, and drops events after 30 days', async () => {
    await h.signIn()
    h.env.ORBIT_CF_TOKEN = 'cf'
    let names = ['a.example.dev']
    h.outbound.handler = (url) => {
      const path = url.replace('https://api.cloudflare.com/client/v4', '')
      if (path.startsWith('/zones?')) return Response.json({ success: true, result: [{ id: 'z', name: 'example.dev', status: 'active' }] })
      if (path.startsWith('/zones/z/dns_records')) return Response.json({ success: true, result: names.map((name) => ({ name, type: 'A', proxied: true })) })
      return new Response(null, { status: 403 })
    }
    await h.call('POST', '/api/sources/cloudflare/refresh')
    names = ['b.example.dev']
    await h.call('POST', '/api/sources/cloudflare/refresh')
    const dns = (await get('log=dns')).entries.map((e: any) => `${e.action} ${e.target}`)
    expect(dns.sort()).toEqual(['dns.added b.example.dev', 'dns.removed a.example.dev'])
    h.advance(31 * 86400)
    await h.app.scheduled(h.env)
    expect((await actions()).filter((a) => a.startsWith('dns.'))).toEqual([])
  })
})

describe('preferences and error codes', () => {
  it('stores the language and returns machine-readable errors', async () => {
    await h.signIn()
    expect((await h.call('GET', '/api/prefs')).data).toEqual({})
    expect((await h.call('PUT', '/api/prefs', { lang: 'fr' })).data).toEqual({ error: 'bad_request' })
    expect((await h.call('PUT', '/api/prefs', { lang: 'id' })).status).toBe(200)
    expect((await h.call('GET', '/api/prefs')).data).toEqual({ lang: 'id' })
    expect((await h.call('POST', '/api/auth/pin', { pin: '1' })).data).toEqual({ error: 'pin_length' })
  })

  it('reminds about the deployment tokens a month before they expire', async () => {
    h.clock.now = Date.parse('2027-12-01T00:00:00Z')
    await h.signIn()
    await h.call('POST', '/api/sources/renewal/refresh')
    const names = (await h.call('GET', '/api/attention')).data.map((i: any) => i.params.name)
    expect(names).toEqual(['Access service token (orbit-agent)', 'GitHub token (Orbit, read only)'])
  })
})
