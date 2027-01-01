import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { publicUrl } from '../src/modules/apps.ts'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'a'.repeat(43)
const addAgent = (scopes = 'devices,services') => h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind('ag1', 'vps', sha(TOKEN), scopes).run()
const unit = (name: string, active = 'active') => ({ name, active, sub: active === 'active' ? 'running' : 'failed', since: 1, restarts: 0, memory: 1000 })
const push = (units: object[], timers: object[] = [], at = h.clock.now) =>
  h.call('POST', '/api/agent/services', { services: { collected_at: new Date(at).toISOString(), units, timers } }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })

const app = (id: string, over: Record<string, unknown> = {}) => ({ name: id, grp: 'vps', url: `https://${id}.example.dev/health`, unit: `vps-${id}`, expect: {}, slow_ms: 2000, fail_after: 3, enabled: true, ...over })
const insert = async (...ids: string[]) => {
  for (const id of ids) await h.db.prepare('INSERT INTO monitors (id, name, grp, url, unit, created_at) VALUES (?1, ?1, ?2, ?3, ?4, ?5)').bind(id, 'vps', `https://${id}.example.dev/health`, `vps-${id}`, Math.floor(h.clock.now / 1000)).run()
}
/** Answers per hostname; anything not listed works. */
let answers: Record<string, () => Response | Promise<Response>> = {}
beforeEach(() => { answers = {}; h.outbound.handler = (url) => (answers[new URL(url).hostname.split('.')[0]] ?? (() => new Response('{}')))() })
const gateway = () => new Response(null, { status: 502 })
/** One cron minute; `before` runs ahead of it, as the agent push would. */
const minutes = async (n: number, before?: () => Promise<unknown>) => {
  for (let i = 0; i < n; i++) { h.advance(60); await before?.(); await h.app.scheduled(h.env) }
  // Time passed without input; only the lock matters here, not these tests.
  await h.db.prepare('UPDATE sessions SET last_seen_at = ?').bind(Math.floor(h.clock.now / 1000)).run()
}
const listed = async () => (await h.call('GET', '/api/m/apps/list')).data
const monitor = async (id: string) => (await listed()).monitors.find((m: any) => m.id === id)
const open = async () => (await h.call('GET', '/api/attention')).data.filter((i: any) => i.module === 'apps')

describe('checks', () => {
  it('reports a stopped app within 4 minutes, with the cause, one incident and one item', async () => {
    await addAgent()
    await insert('one', 'two', 'three')
    await minutes(2, () => push([unit('vps-one'), unit('vps-two'), unit('vps-three')]))
    expect(await monitor('one')).toMatchObject({ state: 'up', cause: '', inside: { state: 'ok' } })
    answers.one = gateway
    await minutes(3, () => push([unit('vps-one', 'failed'), unit('vps-two'), unit('vps-three')]))
    expect(await monitor('one')).toMatchObject({ state: 'down', cause: 'app', inside: { state: 'bad' } })
    expect((await open()).map((i: any) => [i.key, i.code, i.severity])).toEqual([['apps:one', 'app_app', 'danger']])
    delete answers.one
    await minutes(2, () => push([unit('vps-one'), unit('vps-two'), unit('vps-three')]))
    expect((await monitor('one')).state).toBe('up')
    expect(await open()).toEqual([])
    const { incidents } = (await h.call('GET', '/api/m/apps/one/incidents')).data
    expect(incidents).toHaveLength(1)
    expect(incidents[0].closed_at - incidents[0].opened_at).toBe(4 * 60)
  })

  it('calls a removed route a route problem, without following the redirect', async () => {
    await addAgent()
    await insert('one', 'two', 'three')
    answers.one = () => new Response(null, { status: 302, headers: { Location: 'https://example.dev' } })
    await minutes(4, () => push([unit('vps-one'), unit('vps-two'), unit('vps-three')]))
    expect(await monitor('one')).toMatchObject({ state: 'down', cause: 'route' })
    expect(h.outbound.calls).not.toContain('https://example.dev')
  })

  it('makes one item when the whole VPS is gone, and never blames the route', async () => {
    await addAgent()
    await insert('one', 'two', 'three')
    await minutes(2, () => push([unit('vps-one'), unit('vps-two'), unit('vps-three')]))
    for (const id of ['one', 'two', 'three']) answers[id] = () => { throw new Error('connect') }
    await minutes(3)
    expect((await listed()).monitors.map((m: any) => [m.state, m.cause])).toEqual([['down', 'vps'], ['down', 'vps'], ['down', 'vps']])
    await minutes(3) // the agent is stale by now
    expect((await open()).map((i: any) => [i.code, i.params.count])).toEqual([['app_vps', 3]])
  })

  it('shows a silent agent as unknown, never as fine', async () => {
    await addAgent()
    await insert('one')
    await push([unit('vps-one'), unit('syncthing')], [{ name: 'vps-backup', active: 'active', result: 'success', last: 5, next: 6 }])
    await minutes(5)
    const v = await listed()
    expect(v.monitors[0]).toMatchObject({ state: 'up', inside: { state: 'unknown' } })
    expect(v.units[0].state).toBe('unknown')
    expect(v.timers[0].state).toBe('unknown')
    expect((await open()).map((i: any) => i.key)).toEqual(['apps:source:services'])
  })

  it('shows states as unknown when the checks themselves stop', async () => {
    await insert('one')
    await minutes(1)
    expect((await monitor('one')).state).toBe('up')
    h.advance(200)
    expect((await monitor('one')).state).toBe('unknown')
  })

  it('raises failed units and timers', async () => {
    await addAgent()
    await push([unit('syncthing', 'failed')], [{ name: 'vps-backup', active: 'active', result: 'exit-code' }, { name: 'vps-idx-eod', active: 'inactive', result: 'success' }])
    expect((await open()).map((i: any) => [i.code, i.params.name]).sort()).toEqual([['timer_failed', 'vps-backup'], ['timer_off', 'vps-idx-eod'], ['unit_failed', 'syncthing']])
  })

  it('does not raise a watched hostname twice', async () => {
    h.env.ORBIT_EXTRA_HOSTS = 'one.example.dev other.example.dev'
    await insert('one')
    answers.one = answers.other = gateway
    await h.call('POST', '/api/sources/uptime/refresh')
    expect((await h.call('GET', '/api/attention')).data.map((i: any) => i.key)).toEqual(['cloudflare:down:other.example.dev'])
  })
})

describe('agent scope', () => {
  it('lets a token write only what its scopes name', async () => {
    await addAgent('devices')
    expect(await push([unit('a')])).toMatchObject({ status: 403, data: { error: 'missing_scope' } })
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'services'").run()
    expect((await push([unit('a')])).status).toBe(200)
    const headers = { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' }
    expect((await h.call('POST', '/api/agent/devices', { tailscale: { collected_at: new Date(h.clock.now).toISOString(), nodes: [] } }, headers)).status).toBe(403)
    expect((await h.call('GET', '/api/m/apps/list', undefined, headers)).status).toBe(403)
  })

  it('keeps old tokens at devices only', async () => {
    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at) VALUES ('old', 'old', ?, 0)").bind(sha(TOKEN)).run()
    expect((await push([unit('a')])).status).toBe(403)
  })

  it('drops unknown fields and rejects bad snapshots', async () => {
    await addAgent()
    await push([{ ...unit('a'), environment: 'SECRET=1' }], [{ name: 'b', active: 'active', result: 'success', log: 'SECRET' }])
    expect((await h.db.prepare("SELECT payload FROM source_state WHERE source = 'services'").first<{ payload: string }>())!.payload).not.toContain('SECRET')
    for (const bad of [[{ name: '../x', active: 'active' }], [{ name: 'x' }], new Array(41).fill(unit('a'))]) expect((await push(bad)).status).toBe(400)
  })
})

describe('editing', () => {
  it('needs a session, audits before writing, and obeys the kill switch', async () => {
    expect((await h.call('POST', '/api/m/apps/monitors', app('one'), { Cookie: '' })).status).toBe(401)
    expect((await h.call('POST', '/api/m/apps/monitors', app('one'), { Origin: 'https://evil.example' })).status).toBe(403)
    expect((await h.call('POST', '/api/m/apps/monitors', app('one'))).data).toEqual({ ok: true, id: 'one' })
    expect((await h.call('POST', '/api/m/apps/monitors', app('one'))).status).toBe(409)
    expect((await h.call('PUT', '/api/m/apps/monitors/one', app('one', { name: 'First', enabled: false }))).status).toBe(200)
    expect(await monitor('one')).toMatchObject({ name: 'First', state: 'paused' })
    expect((await h.call('GET', '/api/audit')).data.entries.slice(0, 2).map((e: any) => e.target)).toEqual(['PUT /api/m/apps/monitors/one', 'POST /api/m/apps/monitors'])
    expect((await h.call('DELETE', '/api/m/apps/monitors/one')).status).toBe(200)
    expect((await h.call('DELETE', '/api/m/apps/monitors/one')).status).toBe(404)
    await h.call('PUT', '/api/modules/apps', { enabled: false })
    expect((await h.call('GET', '/api/m/apps/list')).status).toBe(403)
    expect((await h.call('POST', '/api/m/apps/monitors', app('two'))).status).toBe(403)
    h.outbound.calls.length = 0
    await insert('three')
    await minutes(1)
    expect(h.outbound.calls).toEqual([])
  })

  it('accepts public https addresses only', async () => {
    for (const url of ['http://a.example.dev', 'https://user:pw@a.example.dev', 'https://127.0.0.1/', 'https://localhost/', 'https://vps.tail1234.ts.net/', 'https://a.example.dev:8080/', 'https://[::1]/', 'x']) expect(publicUrl(url), url).toBeNull()
    expect(publicUrl('https://a.example.dev/health')).toBe('https://a.example.dev/health')
    for (const over of [{ url: 'http://x.dev' }, { unit: 'a b' }, { slow_ms: 1 }, { fail_after: 0 }, { grp: 'x' }, { expect: { field: 'ok' } }, { name: '' }, { name: 'List' }]) {
      expect((await h.call('POST', '/api/m/apps/monitors', app('one', over))).status, JSON.stringify(over)).toBe(400)
    }
  })

  it('stops at 12 enabled monitors', async () => {
    await insert(...Array.from({ length: 12 }, (_, i) => `m${i}`))
    expect(await h.call('POST', '/api/m/apps/monitors', app('extra'))).toMatchObject({ status: 409, data: { error: 'too_many_monitors' } })
    expect((await h.call('POST', '/api/m/apps/monitors', app('extra', { enabled: false }))).status).toBe(200)
  })

  it('pauses alerts and counting during maintenance', async () => {
    await insert('one')
    answers.one = gateway
    await minutes(3)
    expect(await open()).toHaveLength(1)
    expect((await h.call('POST', '/api/m/apps/maintenance', { monitor: '*', minutes: 30 })).status).toBe(200)
    expect(await open()).toEqual([])
    await minutes(2)
    const v = await listed()
    expect(v.monitors[0]).toMatchObject({ state: 'paused', cause: 'maintenance', uptime: { pct: 0 } })
    expect((await h.call('GET', '/api/m/apps/one/incidents')).data.incidents[0].closed_at).not.toBeNull()
    expect((await h.call('DELETE', `/api/m/apps/maintenance/${v.maintenance[0].id}`)).status).toBe(200)
    expect((await monitor('one')).state).toBe('unknown') // one failure is not proof yet
  })
})

describe('history of checks', () => {
  it('folds hours and days once, keeps gaps, and serves every range', async () => {
    await insert('one')
    h.clock.now = Date.parse('2026-12-24T16:50:00Z') // 10 minutes before midnight in WIB
    await h.db.prepare('UPDATE monitors SET created_at = ?').bind(h.clock.now / 1000).run()
    await minutes(5)
    h.advance(3600) // the cron stopped for an hour
    answers.one = gateway
    await minutes(12)
    const rows = (await h.db.prepare('SELECT size, at, data FROM uptime ORDER BY size, at').all<any>()).results
    expect(rows.map((r) => [r.size, new Date(r.at * 1000).toISOString()])).toEqual([
      [3600, '2026-12-24T16:00:00.000Z'], [3600, '2026-12-24T17:00:00.000Z'],
      [86400, '2026-12-23T17:00:00.000Z'], [86400, '2026-12-24T17:00:00.000Z'],
    ])
    const m = await monitor('one')
    expect(m.days.at(-2)).toEqual([5, 0, 0])
    expect(m.days.at(-1)).toEqual([0, 0, 12])
    expect(m.days.filter(Boolean)).toHaveLength(2)
    // Two-hour bars on even UTC hours: folded hours plus the running one.
    expect(m.recent).toHaveLength(84)
    expect(m.recent.filter(Boolean)).toEqual([[5, 0, 4], [0, 0, 8]])
    expect(m.uptime.pct).toBeCloseTo((100 * 5) / 17)
    expect(m.uptime.coverage).toBeLessThan(25)
    for (const [range, n] of [['1h', 60], ['24h', 144], ['7d', 168], ['30d', 180], ['90d', 90]] as const) {
      const s = (await h.call('GET', `/api/m/apps/one/series?range=${range}`)).data
      expect(s.points, range).toHaveLength(n)
      expect(s.points.at(-1)[4], range).toBeGreaterThan(0) // the running hour is included
      expect(s.points.some((p: any) => p[1] === null && p[4] === 0), range).toBe(true) // a gap is not an outage
    }
    const day = (await h.call('GET', '/api/m/apps/one/series?range=24h')).data
    expect(day.points.reduce((n: number, p: any) => n + p[2], 0)).toBe(5)
    expect(day.points.reduce((n: number, p: any) => n + p[4], 0)).toBe(12)
    expect((await h.call('GET', '/api/m/apps/one/series?range=2y')).status).toBe(400)
    expect((await h.call('GET', '/api/m/apps/none/series')).status).toBe(404)
  })
})

describe('seeded monitors', () => {
  it('are valid, inside the limit, and fit the request budget of one run', async () => {
    const s = await harness({}, true)
    s.outbound.handler = () => new Response('{"ok":true,"status":"ok","snapshot_date":"2026-12-23"}')
    let queries = 0
    const prepare = s.db.prepare.bind(s.db)
    s.env.DB = new Proxy(s.db, { get: (t, k) => (k === 'prepare' ? (q: string) => { queries++; return prepare(q) } : typeof (t as any)[k] === 'function' ? (t as any)[k].bind(t) : (t as any)[k]) })
    await s.app.scheduled(s.env)
    const { results } = await s.db.prepare('SELECT id, url, enabled FROM monitors').all<{ id: string; url: string; enabled: number }>()
    for (const m of results) expect(publicUrl(m.url), m.id).toBe(m.url)
    expect(results.filter((m) => m.enabled).length).toBeLessThanOrEqual(12)
    expect(s.outbound.calls).toHaveLength(results.filter((m) => m.enabled).length)
    expect(queries).toBeLessThan(150)
    const live = JSON.parse((await s.db.prepare("SELECT payload FROM source_state WHERE source = 'probes'").first<{ payload: string }>())!.payload)
    expect(Object.entries(live).filter(([, l]: any) => l.state !== 'up').map(([id]) => id)).toEqual(['notes'])
    await s.close()
  })
})

/** Counts the calls that reach D1. Each one costs the Worker CPU, and the Free plan allows 10 ms a request. */
function calls(env: { DB: D1Database }) {
  const real = env.DB
  const count = { n: 0 }
  const wrap = (s: any): any => ({
    inner: s,
    bind: (...a: unknown[]) => wrap(s.bind(...a)),
    run: () => { count.n++; return s.run() },
    all: () => { count.n++; return s.all() },
    first: (column?: string) => { count.n++; return column === undefined ? s.first() : s.first(column) },
  })
  env.DB = { prepare: (q: string) => wrap(real.prepare(q)), batch: (list: any[]) => { count.n++; return real.batch(list.map((s) => s.inner)) } } as unknown as D1Database
  return { count, restore: () => { env.DB = real } }
}

describe('a report that changes nothing that matters', () => {
  it('is stored with a few calls, and a failed unit still raises its item at once', async () => {
    await addAgent()
    const counters = (cpu: number) => [{ ...unit('vps-web'), cpu_ns: cpu }]
    expect((await push(counters(1))).status).toBe(200)
    // Same ten-minute chart slot, same unit states, new counters.
    h.advance(60)
    const c = calls(h.env)
    expect((await push(counters(2))).status).toBe(200)
    c.restore()
    expect(c.count.n).toBeLessThanOrEqual(4)
    h.advance(60)
    expect((await push([unit('vps-web', 'failed')])).status).toBe(200)
    expect((await open()).map((i: any) => i.key)).toContain('apps:unit:vps-web')
  })
})
