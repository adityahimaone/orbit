// What keeps D1's daily allowance from running out, where it changes behaviour.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

const TOKEN = 'b'.repeat(43)

describe('reads against D1', () => {
  let h: Awaited<ReturnType<typeof harness>>
  beforeEach(async () => {
    h = await harness()
    await h.signIn()
    await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind('ag1', 'vps', sha(TOKEN), 'devices').run()
  })
  afterEach(async () => { await h.close() })

  const push = async (disk = 40) => {
    const body = { tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [{ name: 'box', os: 'linux', online: true, disk_pct: disk }] } }
    expect((await h.call('POST', '/api/agent/devices', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })).status).toBe(200)
  }
  const okAt = async () => (await h.db.prepare("SELECT ok_at FROM source_state WHERE source = 'tailscale'").first<{ ok_at: number }>())!.ok_at
  const rev = async () => (await h.db.prepare("SELECT value FROM meta WHERE key = 'rev'").first<{ value: number }>())?.value ?? 0

  it('stores the device list at most about once a minute, however often the agent reports', async () => {
    await push()
    const first = await okAt()
    h.advance(10)
    await push()
    expect(await okAt()).toBe(first)
    h.advance(50)
    await push()
    expect(await okAt()).toBe(first + 60)
  })

  it('makes open pages read again only when something needs to show at once', async () => {
    await push()
    const before = await rev()
    h.advance(60)
    await push(41)
    expect(await rev()).toBe(before)
    h.advance(60)
    await push(99)
    expect(await rev()).toBeGreaterThan(before)
  })

  it('looks for old rows once an hour', async () => {
    const old = () => h.db.prepare('INSERT INTO history VALUES (?, ?)').bind(Math.floor(h.clock.now / 1000) - 8 * 86400, '{}').run()
    const left = async () => (await h.db.prepare('SELECT COUNT(*) AS n FROM history WHERE at < ?').bind(Math.floor(h.clock.now / 1000) - 7 * 86400).first<{ n: number }>())!.n
    await h.app.scheduled(h.env)
    await old()
    h.advance(60)
    await h.app.scheduled(h.env)
    expect(await left()).toBe(1)
    h.advance(3600)
    await h.app.scheduled(h.env)
    expect(await left()).toBe(0)
  })
})
