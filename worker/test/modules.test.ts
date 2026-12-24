import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { next } from '../src/modules/renewal.ts'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness({ ORBIT_IMPORTANT_NODES: 'vps-sg' }); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'a'.repeat(43)
const addAgent = () => h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES (?,?,?,0)').bind('ag1', 'vps', sha(TOKEN)).run()
const push = (body: unknown, headers: Record<string, string> = {}) =>
  h.call('POST', '/api/agent/devices', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '', ...headers })
const snapshot = (over: object = {}, at = h.clock.now) => ({
  tailscale: { collected_at: new Date(at).toISOString(), nodes: [{ name: 'vps-sg', os: 'linux', online: true, self: true, disk_pct: 95, secret: 'x', ...over }] },
})

describe('agent', () => {
  it('needs both the service token identity and its own live token', async () => {
    expect((await push(snapshot())).status).toBe(401)
    await addAgent()
    expect((await push(snapshot(), { Authorization: 'Bearer ' + 'b'.repeat(43) })).status).toBe(401)
    expect((await push(snapshot(), { 'Cf-Access-Jwt-Assertion': await h.jwt() })).status).toBe(403)
    expect((await push(snapshot(), { 'Cf-Access-Jwt-Assertion': '' })).status).toBe(403)
    expect((await push(snapshot())).status).toBe(200)
    expect((await h.call('DELETE', '/api/account/agents/ag1')).status).toBe(200)
    expect((await push(snapshot())).status).toBe(401)
  })

  it('can only write the devices snapshot', async () => {
    await addAgent()
    const headers = { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Cookie: '' }
    for (const [method, path] of [['GET', '/api/modules'], ['PUT', '/api/modules/devices'], ['GET', '/api/m/devices/list'], ['GET', '/'], ['GET', '/api/agent/devices']]) {
      expect((await h.call(method, path, method === 'GET' ? undefined : { enabled: false }, headers)).status).toBeGreaterThanOrEqual(403)
    }
    await push(snapshot())
    const row = await h.db.prepare("SELECT payload FROM source_state WHERE source = 'tailscale'").first<{ payload: string }>()
    expect(row!.payload).not.toContain('secret')
  })

  it('rejects bad snapshots and ignores replayed ones', async () => {
    await addAgent()
    for (const bad of [{}, { tailscale: { nodes: [] } }, { tailscale: { collected_at: 'x', nodes: [] } }, { tailscale: { collected_at: new Date().toISOString(), nodes: [{}] } }]) {
      expect((await push(bad)).status).toBe(400)
    }
    await push(snapshot({ disk_pct: 10 }))
    await push(snapshot({ disk_pct: 99 }, h.clock.now - 60_000))
    expect((await h.call('GET', '/api/m/devices/list')).data.nodes[0].disk_pct).toBe(10)
  })

  it('shows an old snapshot as stale, never live, and raises it', async () => {
    await addAgent()
    await push(snapshot())
    let v = (await h.call('GET', '/api/m/devices/list')).data
    expect(v.sources).toHaveLength(1) // tailmon never reported, so it is not listed
    expect(v.nodes[0]).toMatchObject({ online: true, disk_pct: 95 })
    expect((await h.call('GET', '/api/attention')).data.map((i: any) => i.key)).toContain('devices:disk:vps-sg')
    h.advance(200)
    v = (await h.call('GET', '/api/m/devices/list')).data
    expect(v.sources[0].state).toBe('stale')
    expect(v.nodes[0]).toMatchObject({ online: null, disk_pct: null })
    await h.app.scheduled(h.env)
    expect((await h.call('GET', '/api/attention')).data.map((i: any) => i.key)).toEqual(['devices:source:tailscale'])
    expect((await h.call('POST', '/api/sources/tailscale/refresh')).status).toBe(409)
  })
})

describe('history', () => {
  it('merges the values of one slot into one row and reads them back per key', async () => {
    await addAgent()
    await push(snapshot({ disk_pct: 40 }))
    await h.call('POST', '/api/m/renewal/items', { name: 'x', due: '2030-01-01', cycle: 'once' })
    const rows = await h.db.prepare('SELECT COUNT(*) AS n FROM history').first<{ n: number }>()
    expect(rows!.n).toBe(1)
    const v = (await h.call('GET', '/api/history')).data
    expect(v['disk:vps-sg'].at(-1)[1]).toBe(40)
    expect(v['devices.online'].at(-1)[1]).toBe(1)
  })
})

describe('kill switch', () => {
  it('stops reads, writes, the agent, attention and polling', async () => {
    await addAgent()
    await push(snapshot())
    for (const id of ['devices', 'renewal']) expect((await h.call('PUT', `/api/modules/${id}`, { enabled: false })).status).toBe(200)
    expect((await h.call('GET', '/api/m/devices/list')).status).toBe(403)
    expect((await h.call('PUT', '/api/m/devices/places/vps-sg', { lat: 1, lon: 1 })).status).toBe(403)
    expect((await h.call('POST', '/api/m/renewal/items', {})).status).toBe(403)
    expect((await push(snapshot())).status).toBe(403)
    expect((await h.call('GET', '/api/attention')).data).toEqual([])
    await h.app.scheduled(h.env)
    expect(await h.db.prepare("SELECT 1 FROM source_state WHERE source = 'renewal'").first()).toBeNull()
  })

  it('keeps read-only modules read only', async () => {
    expect((await h.call('POST', '/api/m/github/list')).status).toBe(405)
  })
})

describe('renewal', () => {
  it('adds, renews and deletes, with attention and audit', async () => {
    expect((await h.call('POST', '/api/m/renewal/items', { name: 'x', due: '2026-02-30', cycle: 'once' })).status).toBe(400)
    expect((await h.call('POST', '/api/m/renewal/items', { name: 'Domain', due: '2026-12-26', cycle: 'monthly', amount: '' })).status).toBe(200)
    const [item] = (await h.call('GET', '/api/m/renewal/list')).data.items
    expect(item.days).toBe(2)
    expect((await h.call('GET', '/api/attention')).data[0]).toMatchObject({ code: 'renewal_due', params: { name: 'Domain', count: 2 } })
    await h.call('POST', `/api/m/renewal/items/${item.id}/renew`)
    expect((await h.call('GET', '/api/m/renewal/list')).data.items[0].due).toBe('2027-01-26')
    expect((await h.call('GET', '/api/attention')).data).toEqual([])
    expect((await h.call('DELETE', `/api/m/renewal/items/${item.id}`)).status).toBe(200)
    const audit = (await h.call('GET', '/api/audit')).data
    expect(audit.intact).toBe(true)
    expect(audit.entries[0]).toMatchObject({ action: 'module.write', target: `DELETE /api/m/renewal/items/${item.id}` })
  })

  it('clamps to the end of a short month', () => {
    expect(next('2027-01-31', 'monthly')).toBe('2027-02-28')
    expect(next('2028-02-29', 'yearly')).toBe('2029-02-28')
    expect(next('2027-01-01', 'once')).toBeNull()
  })
})

describe('pulled sources', () => {
  it('runs one due source per tick, keeps errors free of tokens, and never calls stale data live', async () => {
    h.env.ORBIT_GITHUB_TOKEN = 'ghp_secret_value'
    h.outbound.handler = (url, init) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer ghp_secret_value')
      expect(init?.redirect).toBe('manual')
      const path = url.slice('https://api.github.com'.length)
      if (path === '/user') return Response.json({ login: 'o' })
      if (path.startsWith('/search')) return Response.json({ items: [] })
      if (path.startsWith('/user/repos')) return Response.json([{ full_name: 'o/r', html_url: 'u', default_branch: 'main', archived: false }])
      if (path.includes('/dependabot/')) return new Response(null, { status: 403 })
      return Response.json({ workflow_runs: [{ conclusion: 'failure' }] })
    }
    await h.app.scheduled(h.env) // most overdue first; all are new, so one of them runs
    await h.app.scheduled(h.env)
    let v = (await h.call('GET', '/api/m/github/list')).data
    expect(v.data.repos[0]).toMatchObject({ alerts: null, ci: 'failure' })
    h.outbound.handler = () => new Response(null, { status: 500 })
    h.advance(2000)
    await h.call('POST', '/api/auth/ping')
    await h.db.prepare('UPDATE sessions SET last_seen_at = ?').bind(Math.floor(h.clock.now / 1000)).run()
    expect((await h.call('POST', '/api/sources/github/refresh')).status).toBe(200)
    v = (await h.call('GET', '/api/m/github/list')).data
    expect(v.data).toBeNull()
    expect(v.sources[0]).toMatchObject({ state: 'stale', error: 'github /user: status 500' })
    expect(JSON.stringify((await h.call('GET', '/api/sources')).data)).not.toContain('ghp_')
  })

  it('takes certificate expiry from the Cloudflare API and checks hosts', async () => {
    h.env.ORBIT_CF_TOKEN = 'cf'
    const soon = new Date(h.clock.now + 5 * 86400_000).toISOString()
    h.outbound.handler = (url) => {
      const path = url.replace('https://api.cloudflare.com/client/v4', '')
      if (url.startsWith('https://a.example.dev')) return new Response(null, { status: 302 })
      if (path.startsWith('/zones?')) return Response.json({ success: true, result: [{ id: 'z', name: 'example.dev', status: 'active' }] })
      if (path.startsWith('/zones/z/dns_records')) return Response.json({ success: true, result: [{ name: 'a.example.dev', type: 'A', proxied: true }] })
      if (path.startsWith('/zones/z/ssl')) return Response.json({ success: true, result: [{ certificates: [{ hosts: ['*.example.dev'], expires_on: soon }] }] })
      return new Response(null, { status: 403 })
    }
    await h.call('POST', '/api/sources/cloudflare/refresh')
    await h.call('POST', '/api/sources/uptime/refresh')
    const v = (await h.call('GET', '/api/m/cloudflare/list')).data
    expect(v.hosts).toEqual([{ name: 'a.example.dev', status: 302, cert_expires: Math.floor(Date.parse(soon) / 1000) }])
    expect((await h.call('GET', '/api/attention')).data[0].key).toBe('cloudflare:cert:a.example.dev')
  })
})
