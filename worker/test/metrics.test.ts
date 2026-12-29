import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readings, saveMetrics } from '../src/metrics.ts'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'm'.repeat(43)
const push = async (list?: Record<string, unknown>[]) => {
  await h.db.prepare("INSERT OR IGNORE INTO agent_tokens (id, label, token_hash, created_at) VALUES ('m', 'vps', ?, 0)").bind(sha(TOKEN)).run()
  const node = (name: string) => ({ name, os: 'linux', online: true })
  return h.call('POST', '/api/agent/devices', { tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: list ?? [node('MacBook'), node('tokyo'), node('vps-sg')] } },
    { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
}
const save = (machine: string, list: unknown[]) => saveMetrics({ db: h.db, now: Math.floor(h.clock.now / 1000) }, machine, readings(list)!)
const nodes = async () => (await h.call('GET', '/api/m/devices/list')).data.nodes as Record<string, any>[]

describe('metrics from orbit-link', () => {
  it('keeps only known fields within range', () => {
    expect(readings([{ host: 'MacBook.local', cpu_pct: 250, mem_pct: 40, load: 'x; rm', secret: 1, gpu: { util_pct: 1 } }])).toEqual([{ host: 'macbook', mem_pct: 40 }])
    for (const bad of [null, [], [{ mem_pct: 1 }], Array(14).fill({ host: 'a' })]) expect(readings(bad)).toBeNull()
  })

  it('shows what a computer says about itself and about servers it looks at, while fresh', async () => {
    await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at) VALUES ('mac', 'MacBook', 'a', 1), ('vps', 'vps-sg', 'b', 1)").run()
    await save('mac', [{ host: 'adits-mac', disk_pct: 63, mem_pct: 70, mem_total: 8589934592, battery: { pct: 80, charging: false } }])
    await save('vps', [{ host: 'vps-sg', disk_pct: 91 }, { host: 'tokyo', disk_pct: 30, cpu_pct: 5 }])
    await push()
    const [mac, tokyo, vps] = await nodes()
    expect(mac).toMatchObject({ disk_pct: 63, mem_pct: 70, battery: { pct: 80, charging: false }, spec: { mem_total: 8589934592 } })
    expect(tokyo).toMatchObject({ disk_pct: 30, cpu_pct: 5 })
    expect(vps.disk_pct).toBe(91)
    const history = (await h.call('GET', '/api/history')).data
    expect(Object.keys(history)).toEqual(expect.arrayContaining(['disk:MacBook', 'cpu:tokyo']))

    h.advance(300)
    await h.signIn().catch(() => {})
    await push()
    expect((await nodes())[1]).toMatchObject({ disk_pct: null })
    await h.db.prepare("UPDATE machines SET enabled = 0").run()
  })

  it('matches a computer whose own name differs from its tailnet name', async () => {
    await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at) VALUES ('pc', 'desk', 'c', 1)").run()
    await h.db.prepare("INSERT INTO places VALUES ('adityahimaone', 1, 2)").run()
    await save('pc', [{ host: 'adityahimaone', disk_pct: 55 }])
    await push([{ name: 'gaming-pc', host: 'AdityaHimaOne', os: 'windows', online: true }])
    expect((await nodes())[0]).toMatchObject({ name: 'gaming-pc', disk_pct: 55, lat: 1, lon: 2 })
  })
})

it('what Orbit Desktop reads on a Mac is kept within ranges', () => {
  expect(readings([{ host: 'mac', temp_c: 54.5, fan_rpm: 0, mem_pressure: 'warning', reclaimable_bytes: 4096 }]))
    .toEqual([{ host: 'mac', temp_c: 54.5, fan_rpm: 0, mem_pressure: 'warning', reclaimable_bytes: 4096 }])
  expect(readings([{ host: 'mac', temp_c: 999, fan_rpm: -1, mem_pressure: 'sudo', reclaimable_bytes: '9' }])).toEqual([{ host: 'mac' }])
})
