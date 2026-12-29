import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assemble } from '../src/topology.ts'
import { harness, sha } from './harness.ts'

describe('assemble', () => {
  it('resolves aliases, adds module nodes and drops what points nowhere', () => {
    const t = assemble([
      { module: 'devices', piece: { nodes: [{ id: 'device:mac', kind: 'device', name: 'mac', mark: 'ok', aliases: ['machine:m1'] }], edges: [] } },
      { module: 'tools', piece: { nodes: [{ id: 'account:c1', kind: 'account', name: 'Notes', mark: 'unknown' }], edges: [
        { from: 'module:tools', to: 'account:c1', kind: 'depends' },
        { from: 'account:c1', to: 'machine:m1', kind: 'runs' },
        { from: 'module:context', to: 'account:gone', kind: 'depends' },
      ] } },
      { module: 'mail', piece: { nodes: [{ id: 'account:c1', kind: 'account', name: 'Gmail', mark: 'ok' }] } },
    ])
    expect(t.edges).toContainEqual({ from: 'account:c1', to: 'device:mac', kind: 'runs' })
    expect(t.edges.some((e) => e.to === 'account:gone')).toBe(false)
    expect(t.nodes.map((n) => n.id)).toContain('module:tools')
    expect(t.nodes.find((n) => n.id === 'account:c1')).toMatchObject({ name: 'Gmail', mark: 'ok' })
    expect(JSON.stringify(t)).not.toContain('aliases')
  })
})

describe('GET /api/topology', () => {
  let h: Awaited<ReturnType<typeof harness>>
  const TOKEN = 'a'.repeat(43)
  beforeEach(async () => {
    h = await harness()
    await h.signIn()
    await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES (?,?,?,0)').bind('ag1', 'vps', sha(TOKEN)).run()
    await h.call('POST', '/api/agent/devices', { tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [{ name: 'vps-sg', os: 'linux', online: true, self: true }] } },
      { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
    await h.db.prepare("INSERT INTO monitors (id, name, grp, url, unit, position, created_at) VALUES ('site', 'Site', 'vps', 'https://example.com', 'site', 1, 0)").run()
    await h.db.prepare("INSERT INTO connections (id, name, url, secret, created_at) VALUES ('c1', 'Notes', 'https://notes.internal.example/mcp', 'sealed-secret', 0)").run()
  })
  afterEach(async () => { await h.close() })

  it('needs a session', async () => {
    h.cookie = ''
    expect((await h.call('GET', '/api/topology')).status).toBe(401)
  })

  it('draws what the modules know, without addresses or secrets', async () => {
    const { status, data } = await h.call('GET', '/api/topology')
    expect(status).toBe(200)
    expect(data.failed).toEqual([])
    expect(data.edges).toContainEqual({ from: 'service:site', to: 'device:vps-sg', kind: 'runs' })
    expect(data.edges).toContainEqual({ from: 'device:vps-sg', to: 'service:orbit', kind: 'syncs' })
    expect(data.edges).toContainEqual({ from: 'module:tools', to: 'account:c1', kind: 'depends' })
    // The monitor has not been checked yet.
    expect(data.nodes.find((n: any) => n.id === 'service:site').mark).toBe('unknown')
    const text = JSON.stringify(data)
    for (const secret of ['notes.internal', 'sealed-secret', 'example.com']) expect(text).not.toContain(secret)
  })

  it('leaves out a module that is off, and marks old readings stale', async () => {
    h.advance(600)
    await h.call('PUT', '/api/modules/tools', { enabled: false })
    const { data } = await h.call('GET', '/api/topology')
    expect(data.nodes.some((n: any) => n.id === 'account:c1' || n.id === 'module:tools')).toBe(false)
    expect(data.nodes.find((n: any) => n.id === 'device:vps-sg')).toMatchObject({ stale: true, mark: 'unknown' })
  })
})
