import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { money } from '../src/money.ts'
import { totals } from '../src/modules/costs.ts'
import { sha256 } from '../src/util.ts'
import { harness } from './harness.ts'

describe('money', () => {
  it('reads a clear currency and number', () => {
    for (const [text, currency, value] of [['USD 20', 'USD', 20], ['$20/mo', 'USD', 20], ['US$ 1,234.56', 'USD', 1234.56], ['Rp 150.000', 'IDR', 150000], ['150000 IDR', 'IDR', 150000], ['€5,50', 'EUR', 5.5], ['S$ 12', 'SGD', 12]] as const) {
      expect(money(text), text).toEqual({ currency, value })
    }
  })
  it('does not guess', () => {
    for (const text of ['', '20', 'free', 'USD', 'USD 20-30', 'USD 1.2.3', '$20 + tax']) expect(money(text), text).toBeNull()
  })
})

describe('totals', () => {
  const row = (id: number, cycle: 'once' | 'monthly' | 'yearly', due: string, amount: string) => ({ id, name: `n${id}`, cycle, due, amount })
  it('keeps currencies apart and counts what falls due next month', () => {
    const t = totals([
      row(1, 'monthly', '2026-12-30', 'USD 20'), row(2, 'yearly', '2027-01-05', 'USD 120'), row(3, 'yearly', '2027-06-01', 'Rp 120.000'),
      row(4, 'once', '2027-01-20', 'USD 7'), row(5, 'monthly', '2027-03-01', 'USD 100'), row(6, 'monthly', '2026-12-30', 'soon'),
    ], Date.parse('2026-12-26T00:00:00Z') / 1000)
    expect(t.month).toBe('2027-01')
    expect(t.next).toEqual({ USD: 147 })
    expect(t.average).toEqual({ USD: 130, IDR: 10000 })
    expect(t.unread).toBe(1)
  })
})

describe('AI usage push', () => {
  let h: Awaited<ReturnType<typeof harness>>
  let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
  const token = 'a'.repeat(40)
  const push = (ai: unknown) => h.call('POST', '/api/agent/ai', { ai }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '' })
  beforeAll(async () => {
    h = await harness()
    key = await h.signIn()
    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES ('1','vps',?,0,'devices')").bind(sha256(token)).run()
  })
  afterAll(() => h.close())

  const good = () => ({ collected_at: new Date(h.clock.now).toISOString(), days: [{ day: '2026-12-24', requests: 3, tokens: 900, cost: 0.5, apiKey: 'sk-x' }], models: [{ model: 'm', provider: 'p', requests: 3, input: 800, output: 100, cost: 0.5, key: 'sk-x' }] })

  it('needs the ai scope', async () => {
    expect((await push(good())).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'devices,ai'").run()
  })

  it('stores known fields only and shows their age', async () => {
    expect((await push(good())).status).toBe(200)
    const stored = await h.db.prepare("SELECT payload FROM source_state WHERE source = 'ai-usage'").first<{ payload: string }>()
    expect(stored!.payload).not.toContain('sk-x')
    let view = (await h.call('GET', '/api/m/costs/list')).data
    expect(view.ai.state).toBe('live')
    expect(view.usage.days[0].tokens).toBe(900)
    h.advance(1300)
    // The session locks when idle, so sign in again.
    await h.login(key)
    view = (await h.call('GET', '/api/m/costs/list')).data
    expect(view.ai.state).toBe('stale')
  })

  it('refuses a malformed report and keeps the last good one', async () => {
    expect((await push({ ...good(), days: [{ day: 'x', requests: 1, tokens: 1, cost: 0 }] })).status).toBe(400)
    expect((await push({ ...good(), models: [{ model: 'm'.repeat(200) }] })).status).toBe(400)
    expect((await push({ error: '9router: status 401' })).status).toBe(200)
    const view = (await h.call('GET', '/api/m/costs/list')).data
    expect(view.ai.error).toBe('9router: status 401')
    expect(view.usage.days).toHaveLength(1)
  })

  const mac = 'm'.repeat(40), pc = 'p'.repeat(40)
  const send = (who: string, usage: unknown) => h.call('POST', '/api/agent/usage', { usage }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${who}`, Origin: '' })
  const row = { day: '2026-12-24', tool: 'claude', model: 'm', input: 1, cache_read: 2, cache_write: 3, output: 4, cost: 0.5, unpriced: 0, savings: 0.1, cost_input: 0.1, cost_cache_read: 0.1, cost_cache_write: 0.1, cost_output: 0.2, prompt: 'private' }
  const report90 = () => ({ collected_at: new Date(h.clock.now).toISOString(), rows: [row], tools: [{ tool: 'claude', sessions: 7, path: '/private' }], balances: [{ name: 'DeepSeek', currency: 'USD', total: -0.5 }], problems: [{ tool: 'grok', code: 'access_needed' }] })
  const computers = async () => (await h.call('GET', '/api/m/costs/list')).data.computers

  it('needs the ai scope for a computer', async () => {
    for (const [id, label, who, scopes] of [['2', 'mac', mac, 'skills,ai'], ['3', 'pc', pc, 'skills']]) await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind(id, label, sha256(who), scopes).run()
    // The clock moved on in the tests above.
    await h.login(key)
    expect((await send(pc, report90())).status).toBe(403)
    expect(await computers()).toEqual([])
  })

  it('keeps one report per computer, with known fields only', async () => {
    expect((await send(mac, report90())).status).toBe(200)
    const stored = await h.db.prepare('SELECT payload FROM ai_hosts').first<{ payload: string }>()
    expect(stored!.payload).not.toContain('private')
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'ai' WHERE id = '3'").run()
    expect((await send(pc, { ...report90(), rows: [] })).status).toBe(200)
    const list = await computers()
    expect(list.map((c: any) => [c.name, c.state, c.rows.length])).toEqual([['mac', 'live', 1], ['pc', 'live', 0]])
    expect(list[0].tools).toEqual([{ tool: 'claude', sessions: 7 }])
  })

  it('refuses a malformed report, an older one does not win, and a revoked computer is gone', async () => {
    expect((await send(mac, { ...report90(), problems: [{ tool: 'x', code: 'a sentence' }] })).status).toBe(400)
    expect((await send(mac, { ...report90(), rows: [{ ...row, cost: -1 }] })).status).toBe(400)
    expect((await send(mac, { ...report90(), collected_at: new Date(h.clock.now - 86400_000).toISOString(), rows: [] })).status).toBe(200)
    expect((await computers())[0].rows).toHaveLength(1)
    await h.db.prepare("UPDATE agent_tokens SET revoked_at = 1 WHERE id = '2'").run()
    expect((await computers()).map((c: any) => c.name)).toEqual(['pc'])
  })
})
