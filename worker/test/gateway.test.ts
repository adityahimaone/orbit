import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { totalsBy } from '../../web/src/gateway.ts'
import { sha256 } from '../src/util.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
const token = 'g'.repeat(40)
const now = () => Math.floor(h.clock.now / 1000)
const push = (body: unknown, bearer = token) => h.call('POST', '/api/agent/gateway', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${bearer}`, Origin: '' })
const list = async () => (await h.call('GET', '/api/m/gateway/list')).data
const open = async () => (await h.db.prepare("SELECT key, title AS code FROM attention WHERE module = 'gateway' AND resolved_at IS NULL ORDER BY key").all<{ key: string; code: string }>()).results

beforeAll(async () => {
  h = await harness()
  key = await h.signIn()
  await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES ('g','gateway',?,0,'ai')").bind(sha256(token)).run()
})
afterAll(() => h.close())

const row = (requests: number, cost: number) => ({ day: '2026-12-24', agent_key: 'mac', provider: 'deepseek', model: 'm', requests, errors: 0, tokens_in: requests * 10, tokens_out: requests, cache_read: 0, cache_write: 0, cost_usd: cost, unpriced: 0, secret: 'sk-leak' })
// The shape orbit-gateway sends (internal/push in that repository).
const report = (over: object = {}) => ({
  at: now(), version: '0.1.0',
  providers: [{ name: 'deepseek', formats: ['chat', 'messages'], keys: 2, may_train: false, disabled: false, api_key: 'sk-leak' }],
  combos: [{ name: 'code', strategy: 'fallback', steps: [{ provider: 'deepseek', model: 'm' }] }],
  agent_keys: [{ name: 'mac', daily_budget_usd: 1, spent_today_usd: 1.2, disabled: false, hash: 'sk-leak' }],
  days: [row(3, 0.5)],
  cooling: [
    { provider: 'deepseek', key: 'a', reason: 'out of credit', until: new Date(h.clock.now + 3600_000).toISOString() },
    { provider: 'deepseek', key: 'b', model: 'm', reason: 'rate limited', until: new Date(h.clock.now + 60_000).toISOString() },
  ],
  ...over,
})

describe('gateway', () => {
  it('needs the gateway scope', async () => {
    expect((await push(report(), 'x'.repeat(40))).status).toBe(401)
    expect((await push(report())).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'gateway' WHERE id = 'g'").run()
  })

  it('stores known fields only', async () => {
    expect((await push(report())).status).toBe(200)
    const view = await list()
    expect(view.source.state).toBe('live')
    expect(view.snapshot.providers[0].keys).toBe(2)
    expect(view.days).toEqual([expect.objectContaining({ requests: 3, cost_usd: 0.5 })])
    const stored = await h.db.prepare("SELECT payload FROM source_state WHERE source = 'gateway'").first<{ payload: string }>()
    expect(JSON.stringify([stored, view])).not.toContain('sk-leak')
  })

  it('raises what needs the owner, not what clears by itself', async () => {
    expect((await open()).map((i) => i.code)).toEqual(['gateway_budget', 'gateway_credit'])
  })

  it('replaces a day and never lets an older report lower it', async () => {
    h.advance(10)
    expect((await push(report({ days: [row(5, 0.9)] }))).status).toBe(200)
    expect((await push(report({ at: now() - 5, days: [row(2, 0.1)] }))).status).toBe(200)
    expect((await list()).days).toEqual([expect.objectContaining({ requests: 5, cost_usd: 0.9 })])
  })

  it('refuses a report it can not read, and writes none of it', async () => {
    for (const bad of [{ at: 0 }, { days: [row(9, -1)] }, { providers: 'x' }, { cooling: [{ provider: 'p', key: 'k', reason: 'other', until: new Date().toISOString() }] }]) {
      expect((await push(report(bad))).status).toBe(400)
    }
    expect((await list()).days[0].requests).toBe(5)
  })

  it('reports silence as stale, and drops the old warnings', async () => {
    h.advance(2800)
    await h.app.scheduled(h.env)
    await h.login(key)
    expect((await list()).source.state).toBe('stale')
    expect((await open()).map((i) => i.code)).toEqual(['agent_silent'])
  })

  it('takes nothing while the module is off', async () => {
    expect((await h.call('PUT', '/api/modules/gateway', { enabled: false })).status).toBe(200)
    expect((await push(report())).status).toBe(403)
  })

  it('adds days up by one name', () => {
    expect(totalsBy([row(1, 0.1), row(2, 0.2), { ...row(4, 0), provider: 'other' }], (r) => r.provider).map((r) => [r.name, r.requests])).toEqual([['deepseek', 3], ['other', 4]])
  })
})
