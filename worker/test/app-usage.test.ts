import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { average, leaking, samples, type Snapshot } from '../src/unit-usage.ts'
import { harness, sha } from './harness.ts'

const MB = 2 ** 20
const counters = (at: number, over: Record<string, number | null> = {}): Snapshot => ({ at, units: [{ name: 'vps-one', since: 1, restarts: 0, memory: 100 * MB, cpu_ns: at * 2e8, net_in: at * 1000, net_out: at * 2000, ...over }] })

describe('rates from counters', () => {
  it('turns two reports into CPU and bytes per second', () => {
    expect(samples(counters(60), counters(120))['vps-one']).toEqual([20, 100 * MB, null, null, 1000, 2000, 0])
  })
  it('knows nothing without an earlier report, after a long pause, or across a restart', () => {
    for (const prev of [null, counters(60 - 700)]) expect(samples(prev, counters(120))['vps-one'].slice(0, 6)).toEqual([null, 100 * MB, null, null, null, null])
    const again = counters(120, { since: 100, cpu_ns: 5 })
    expect(samples(counters(60), again)['vps-one']).toEqual([null, 100 * MB, null, null, null, null, 1])
    expect(samples(counters(60), counters(120, { restarts: 3 }))['vps-one'][6]).toBe(3)
  })
  it('sees a leak only in a large, steady rise over most of a day', () => {
    const hours = (f: (i: number) => number) => Array.from({ length: 24 }, (_, i) => f(i) * MB)
    expect(leaking(hours((i) => 200 + i * 10))).toBe(true)
    expect(leaking(hours((i) => 200 + i))).toBe(false)
    expect(leaking(hours((i) => (i % 2 ? 400 : 200) + i * 10))).toBe(false)
    expect(leaking(hours((i) => 200 + i * 10).slice(0, 12))).toBe(false)
  })
})

describe('usage of apps', () => {
  let h: Awaited<ReturnType<typeof harness>>
  beforeEach(async () => {
    h = await harness()
    await h.signIn()
    await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind('ag1', 'vps', sha(TOKEN), 'services').run()
    await h.db.prepare("INSERT INTO monitors (id, name, grp, url, unit, created_at) VALUES ('one', 'one', 'vps', 'https://one.example.dev/', 'vps-one', ?)").bind(Math.floor(h.clock.now / 1000)).run()
    h.outbound.handler = () => new Response('ok')
  })
  afterEach(async () => { await h.close() })
  const TOKEN = 'b'.repeat(43)
  let cpu = 0, restarts = 0
  const push = async (memory = 100 * MB, extra = 0) => {
    h.advance(60)
    cpu += 30e9
    restarts += extra
    const body = { services: { collected_at: new Date(h.clock.now).toISOString(), timers: [], units: [{ name: 'vps-one', active: 'active', sub: 'running', since: 1, restarts, memory, cpu_ns: cpu, tasks: 4 }], host: { cpu_busy: cpu / 1e8, cpu_total: cpu / 2.5e7, mem_used: 2048 * MB, mem_total: 4096 * MB } } }
    expect((await h.call('POST', '/api/agent/services', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })).status).toBe(200)
    // Usage is judged by the cron tick, which runs every minute; a report only raises what its unit states change.
    await h.app.scheduled(h.env)
    await h.db.prepare('UPDATE sessions SET last_seen_at = ?').bind(Math.floor(h.clock.now / 1000)).run()
  }
  const codes = async () => (await h.call('GET', '/api/attention')).data.filter((i: any) => i.module === 'apps').map((i: any) => i.code)

  it('keeps minutes, folds finished hours and serves every range', async () => {
    h.clock.now = Date.parse('2026-12-24T10:50:00Z')
    for (let i = 0; i < 20; i++) await push()
    const folded = (await h.db.prepare('SELECT at, data FROM unit_usage WHERE size = 3600').all<any>()).results
    expect(folded).toHaveLength(1)
    expect(average(JSON.parse(folded[0].data)['vps-one'], 'cpu')).toBeCloseTo(50)
    for (const [range, n] of [['1h', 60], ['24h', 144], ['7d', 168], ['30d', 180]] as const) {
      const { data } = await h.call('GET', `/api/m/apps/one/usage?range=${range}`)
      expect(data.points, range).toHaveLength(n)
      const measured = data.points.filter((p: any) => p[2] !== null)
      expect(measured.at(-1).slice(1, 4), range).toEqual([50, 100 * MB, 4])
      expect(data.host.filter((p: any) => p[2] !== null).at(-1)[1], range).toBe(25)
    }
    expect((await h.call('GET', '/api/m/apps/one/usage?range=2y')).status).toBe(400)
    const m = (await h.call('GET', '/api/m/apps/list')).data.monitors[0]
    expect(m.day).toMatchObject({ mem: 100 * MB, mem_max: 100 * MB, restarts: 0 })
  })

  it('raises heavy and looping services, and lets go when they calm down', async () => {
    for (let i = 0; i < 12; i++) await push(1500 * MB)
    expect(await codes()).toEqual(['app_memory'])
    await push(1500 * MB, 3)
    expect((await codes()).sort()).toEqual(['app_memory', 'app_restarts'])
    for (let i = 0; i < 20; i++) await push()
    expect(await codes()).toEqual(['app_restarts'])
    for (let i = 0; i < 45; i++) await push()
    expect(await codes()).toEqual([])
  })

  it('says what Cloudflare parts are not set up instead of failing', async () => {
    const { status, data } = await h.call('GET', '/api/m/apps/one/cloudflare?range=24h')
    expect(status).toBe(200)
    expect(data).toEqual({ configured: false, script: null, worker: null, traffic: null, deploys: [], errors: {} })
  })

  it('stores the Worker behind an app', async () => {
    const app = { name: 'site', grp: 'cloudflare', url: 'https://site.example.dev/', unit: '', script: 'my-worker', expect: {}, slow_ms: 2000, fail_after: 3, enabled: true }
    expect((await h.call('POST', '/api/m/apps/monitors', { ...app, script: 'a b' })).status).toBe(400)
    expect((await h.call('POST', '/api/m/apps/monitors', app)).status).toBe(200)
    expect((await h.call('GET', '/api/m/apps/list')).data.monitors.find((m: any) => m.id === 'site').script).toBe('my-worker')
  })
})
