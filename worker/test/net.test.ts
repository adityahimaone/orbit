import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'n'.repeat(43)
const push = async (ms: number[], spec?: object) => {
  await h.db.prepare("INSERT OR IGNORE INTO agent_tokens (id, label, token_hash, created_at) VALUES ('n', 'vps', ?, 0)").bind(sha(TOKEN)).run()
  const at = Math.floor(h.clock.now / 1000)
  return h.call('POST', '/api/agent/devices', {
    tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [{ name: 'Tokyo', os: 'linux', online: true, spec }] },
    ...(ms.length ? { net: { at, step: 5, nodes: { Tokyo: { ms, via: 'derp', addr: 'x' } } } } : {}),
  }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
}
const net = async (range: string) => (await h.call('GET', `/api/m/devices/net/tokyo?range=${range}`)).data

describe('connection chart', () => {
  it('keeps pings a minute at a time and tells the agent when somebody looks', async () => {
    expect((await push([70, -1])).data.watch).toBe(false)
    expect((await push([90])).status).toBe(200)
    const v = await net('1h')
    expect(v.via).toBe('derp')
    expect(v.points.map((p: number[]) => [p[1], p[3]])).toEqual([[70, 0], [-1, 1], [90, 0]])
    expect((await net('6h')).points[0].slice(1)).toEqual([90, 90, 1, 3])
    expect((await push([1])).data.watch).toBe(true)
    h.advance(120)
    expect((await push([1])).data.watch).toBe(false)
  })

  it('turns old minutes into hours and refuses other ranges and shapes', async () => {
    await push([10, 20, 30])
    h.advance(50 * 3600)
    await h.signIn().catch(() => {})
    await push([40])
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM net_minutes').first<{ n: number }>())!.n).toBe(1)
    const hour = await h.db.prepare('SELECT data FROM net_hours').first<{ data: string }>()
    expect(JSON.parse(hour!.data).Tokyo).toEqual({ min: 10, med: 20, p95: 30, lost: 0, n: 3 })
    expect((await push([99_999])).status).toBe(400)
    expect((await h.call('GET', '/api/m/devices/net/tokyo?range=1y')).status).not.toBe(200)
  })

  it('shows the hardware it was told about, and only known fields', async () => {
    await push([], { cpu: 'Apple M1', cores: 8, mem_total: 8589934592, serial: 'secret' })
    await h.db.prepare("INSERT INTO device_specs VALUES ('tokyo', ?, 1)").bind(JSON.stringify({ gpu: 'RTX 4070 SUPER' })).run()
    const list = (await h.call('GET', '/api/m/devices/list')).data
    expect(list.nodes[0].spec).toEqual({ cpu: 'Apple M1', cores: 8, mem_total: 8589934592, gpu: 'RTX 4070 SUPER' })
    expect(JSON.stringify(list)).not.toContain('secret')
  })

  it('lets alerts tell a fixed device from one that nobody can see', async () => {
    const { devices } = await import('../src/modules/devices.ts')
    const { Registry } = await import('../src/registry.ts')
    const reg = new Registry(h.env, { now: () => h.clock.now } as never, [devices])
    await push([])
    expect(await devices.settled!(reg, 'devices:node:Tokyo')).toBe('ok')
    expect(await devices.settled!(reg, 'devices:node:gone')).toBe('gone')
    h.advance(3600)
    expect(await devices.settled!(reg, 'devices:node:Tokyo')).toBe('unknown')
  })
})
