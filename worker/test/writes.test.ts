import { afterEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

const TOKEN = 'measure-token-measure-token-1234'
let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

/** Counts the rows that D1 says were written through this database. */
function counted(env: { DB: D1Database }) {
  const real = env.DB
  const count = { written: 0 }
  const add = (m: { rows_written?: number } | undefined) => { count.written += m?.rows_written ?? 0 }
  const wrap = (s: any): any => ({
    inner: s,
    bind: (...a: unknown[]) => wrap(s.bind(...a)),
    run: async () => { const r = await s.run(); add(r.meta); return r },
    all: async () => { const r = await s.all(); add(r.meta); return r },
    first: async (column?: string) => { const r = await s.all(); add(r.meta); const row = r.results[0] ?? null; return column && row ? row[column] : row },
  })
  env.DB = {
    prepare: (q: string) => wrap(real.prepare(q)),
    batch: async (list: any[]) => { const out = await real.batch(list.map((s) => s.inner)); out.forEach((r) => add(r.meta as { rows_written?: number })); return out },
  } as unknown as D1Database
  return count
}

describe('D1 writes', () => {
  // The Free plan stops every query after 100,000 rows written in a day.
  it('stays within a budget for an hour of cron and agent pushes', async () => {
    h = await harness({ ORBIT_EXTRA_HOSTS: 'a.example.dev,b.example.dev' }, true)
    h.outbound.handler = () => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })
    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES ('a', 'vps', ?, 1, 'devices,services')").bind(sha(TOKEN)).run()
    const headers = { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' }
    const count = counted(h.env)
    const nodes = (minute: number) => Array.from({ length: 6 }, (_, i) => ({ name: `node${i}`, os: 'linux', online: true, load_avg: '0.1', mem_pct: 40 + ((minute * (i + 1)) % 5), disk_pct: 50, self: i === 0 }))
    const minutes = 60
    for (let minute = 0; minute < minutes; minute++) {
      h.advance(60)
      await h.app.scheduled(h.env)
      const at = new Date(h.clock.now).toISOString()
      expect((await h.call('POST', '/api/agent/devices', { tailscale: { collected_at: at, nodes: nodes(minute) }, net: { at: Math.floor(h.clock.now / 1000), nodes: Object.fromEntries(nodes(minute).map((n) => [n.name, { ms: Array(12).fill(20 + minute), via: 'direct' }])) } }, headers)).status).toBe(200)
      expect((await h.call('POST', '/api/agent/services', { services: { collected_at: at, units: [], timers: [] } }, headers)).status).toBe(200)
    }
    const perDay = Math.round((count.written / minutes) * 1440)
    process.stdout.write(`rows written per day: ${perDay}\n`)
    expect(perDay).toBeLessThan(25_000)
  }, 120_000)
})
