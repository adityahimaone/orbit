import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { challengeText, changeText, draftOf, overridesFrom, previewed, settled, settling, totalsBy, withAdded, withKey, withModels, withSwitch, without, withoutKey } from '../../web/src/gateway.ts'
import { gatewayReport } from '../src/modules/gateway.ts'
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

  it('keeps a key that needs the owner open after its rest, and tells of a combo that is down and a budget that is nearly used', async () => {
    const more = { cooling: [], days: [], agent_keys: [{ name: 'mac', daily_budget_usd: 1, spent_today_usd: 0.85, disabled: false }], problems: [{ provider: 'deepseek', key: 'a', reason: 'key rejected', since: now() }], down: [{ combo: 'code', since: now() }] }
    h.advance(1)
    expect((await push(report(more))).status).toBe(200)
    expect(await open()).toEqual([{ key: 'gateway:budget:mac', code: 'gateway_budget_near' }, { key: 'gateway:down:code', code: 'gateway_down' }, { key: 'gateway:key:deepseek:a', code: 'gateway_key' }])
    h.advance(1)
    expect((await push(report({ ...more, agent_keys: [], problems: [], down: [] }))).status).toBe(200)
    expect(await open()).toEqual([])
    h.advance(1)
    expect((await push(report({ days: [] }))).status).toBe(200)
  })

  it('tells of a key in a new country for two days, and of refused keys that keep coming', async () => {
    const at = now()
    const over = (count: number) => ({ cooling: [], days: [], refused: { count, since: at }, agent_keys: [{ name: 'mac', daily_budget_usd: 0, spent_today_usd: 0, disabled: false, places: [{ country: 'ID', since: at - 9 }, { country: 'US', since: at }] }] })
    h.advance(1)
    await push(report(over(30)))
    expect((await open()).map((i) => i.key)).toEqual(['gateway:place:mac:US', 'gateway:refused'])
    h.advance(1)
    await push(report(over(29)))
    expect((await open()).map((i) => i.key)).toEqual(['gateway:place:mac:US'])
    h.advance(1)
    const old = over(0)
    old.agent_keys[0].places[1].since = at - 3 * 86400
    await push(report(old))
    expect(await open()).toEqual([])
    h.advance(1)
    await push(report({ days: [] }))
  })

  it('carries a test of a provider to the gateway and back, and never more than was asked', async () => {
    const agent = { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '' }
    const poll = async () => (await h.call('POST', '/api/agent/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP', result: null }, agent)).data.check
    const ask = (provider: string) => h.call('POST', '/api/m/gateway/check', { provider })
    const found = async (provider = 'deepseek') => (await h.call('GET', `/api/m/gateway/check/${provider}`)).data.result
    const answer = (over: object = {}) => h.call('POST', '/api/agent/gateway/check', { provider: 'deepseek', at: now(), listed: true, keys: [{ key: 'a', result: 'ok', status: 200, ms: 40, secret: 'sk-leak' }], models: [{ name: 'm', price_in: 0.28, price_out: 0.42, context: 128000, note: 'sk-leak' }], ...over }, agent)
    // A gateway that can not test is not asked.
    expect((await ask('deepseek')).status).toBe(400)
    h.advance(1)
    await push(report({ checks: true, gateway_id: 'ABCDEFGHIJKLMNOP', days: [] }))
    expect((await ask('nope')).status).toBe(400)
    expect((await answer()).status).toBe(404)
    expect((await ask('deepseek')).status).toBe(200)
    expect(await found()).toBeNull()
    expect(await poll()).toBe('deepseek')
    expect((await answer({ keys: [{ key: 'a', result: 'other', status: 0, ms: 0 }] })).status).toBe(400)
    expect((await answer()).status).toBe(200)
    expect(await found()).toEqual({ at: now(), listed: true, keys: [{ key: 'a', result: 'ok', status: 200, ms: 40 }], models: [{ name: 'm', price_in: 0.28, price_out: 0.42, context: 128000 }] })
    expect(await poll()).toBeUndefined()
    // One nobody answered is not handed out for ever.
    await ask('deepseek')
    h.advance(200)
    expect(await poll()).toBeUndefined()
    await push(report({ days: [] }))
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

  it('takes a change only when a passkey signed exactly that text', async () => {
    const send = async (text: string, signed = text) => h.call('POST', '/api/m/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP', text, proof: await key.assert({ challenge: Buffer.from(sha256(challengeText('ABCDEFGHIJKLMNOP', sha256(signed))), 'hex').toString('base64url') }) })
    const text = changeText(now(), { agents: { mac: { disabled: true, daily_budget_usd: 1, requests_per_minute: 0 } } })
    expect((await send(changeText(now(), { combos: {} }), text)).status).toBe(403)
    expect((await send(JSON.stringify({ at: now(), providers: { p: { disabled: false, endpoints: { chat: 'http://example.com' } } } }))).status).toBe(400)
    // No more than the end of an agent key is ever taken.
    expect((await send(JSON.stringify({ at: now(), keys: { mac: { hash: 'a'.repeat(64), hint: 'ogw_whole-key' } } }))).status).toBe(400)
    // A key that is not sealed has nowhere to go.
    expect((await send(JSON.stringify({ at: now(), providers: { p: { disabled: false, keys: [{ label: 'k', sealed: 'sk-plain' }] } } }))).status).toBe(400)
    expect((await send(JSON.stringify({ at: now(), providers: { p: { disabled: false, keys: [{ label: 'k', key: 'sk-plain' }] } } }))).status).toBe(400)
    expect((await send(text)).status).toBe(200)
    expect((await list()).control.last).toMatchObject({ state: 'pending', text })

    const poll = (result: unknown) => h.call('POST', '/api/agent/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP', result }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '' })
    const got = (await poll(null)).data.change
    expect(got.text).toBe(text)
    expect(Object.keys(got.proof).sort()).toEqual(['client', 'data', 'id', 'signature'])
    expect((await poll({ id: got.id, error: 'other' })).status).toBe(400)
    expect((await poll({ id: got.id, error: '' })).data.change).toBeNull()
    expect((await list()).control.last).toMatchObject({ state: 'applied', error: '' })
  })

  it('signs only what differs, on top of what was changed before', () => {
    const s = { ...gatewayReport(report()).snapshot, overrides: { providers: { old: { disabled: true } } } }
    expect(overridesFrom(s, draftOf(s))).toBe(false)
    expect(withKey(s, { name: 'mac', disabled: false, budget: 2.5, rpm: 0, combos: [] })).toMatchObject({ providers: { old: { disabled: true } }, agents: { mac: { daily_budget_usd: 2.5 } }, keys: {} })
  })

  it('makes, changes and drops an agent key', () => {
    const at = now(), hash = 'a'.repeat(64)
    const s = { ...gatewayReport(report()).snapshot, overrides: { keys: { old: { hash: 'b'.repeat(64), combos: ['code'] } }, agents: { old: { disabled: false, daily_budget_usd: 1, requests_per_minute: 0 } } } }
    const edit = { name: 'laptop', disabled: false, budget: 0, rpm: 0, combos: ['code'], made: { hash, hint: 'c405', at } }
    // A gateway before 0.4 refuses fields it does not know.
    expect(withKey(s, edit).keys!.laptop).toEqual({ hash, combos: ['code'] })
    const meta = { ...s, key_meta: true }
    expect(withKey(meta, edit).keys!.laptop).toEqual({ hash, combos: ['code'], hint: 'c405', created_at: at })
    // Off, with the secret it had.
    expect(withKey(meta, { name: 'old', disabled: true, budget: 1, rpm: 0, combos: ['code'] })).toMatchObject({ keys: { old: { hash: 'b'.repeat(64) } }, agents: { old: { disabled: true } } })
    const next = withoutKey(s, 'old')
    expect(next.keys).not.toHaveProperty('old')
    expect(next.agents).not.toHaveProperty('old')
  })

  it('shows a signed change before the report does, and stacks the next one on it', () => {
    const s = gatewayReport(report()).snapshot
    const at = (s.overrides.at ?? 0) + 10
    const first = withKey(s, { name: 'laptop', disabled: false, budget: 0, rpm: 0, combos: [], made: { hash: 'a'.repeat(64), hint: 'c405', at } })
    const last = { id: 1, at, state: 'pending' as const, error: '', signed: at, text: changeText(at, first) }
    const shown = settled(s, last)
    expect(shown.agent_keys.map((k) => k.name)).toContain('laptop')
    expect(settling(shown, last)).toBe(false)
    const second = withSwitch(shown, s.providers[0].name, false)
    expect(second && second.keys).toHaveProperty('laptop')
    // Refused, or too old for the Worker to send its text: only what the gateway said counts.
    expect(settled(s, { ...last, state: 'refused', text: null })).toBe(s)
    // Taken away again, it is gone from the preview too.
    expect(previewed(shown, withoutKey(shown, 'laptop')).agent_keys.map((k) => k.name)).not.toContain('laptop')
  })

  it('keeps only the known fields of models and of recent requests', () => {
    const r = report({
      providers: [{ name: 'deepseek', formats: ['chat'], keys: 1, may_train: false, disabled: false, models: [{ name: 'm', price_in: 0.3, secret: 'sk-leak' }] }],
      recent: [{ at: 1, agent_key: 'mac', combo: 'code', provider: 'deepseek', key: 'main', model: 'm', status: 200, tokens_in: 1, tokens_out: 2, cost_usd: 0, priced: true, ttfb_ms: 5, total_ms: 9, attempts: 1, prompt: 'sk-leak' }],
    })
    const s = gatewayReport(r).snapshot
    expect(s.recent).toHaveLength(1)
    expect(s.providers[0].models[0].price_in).toBe(0.3)
    expect(JSON.stringify(s)).not.toContain('sk-leak')
  })

  it('signs the token saver switch of a combo', () => {
    const s = gatewayReport(report()).snapshot
    const d = draftOf(s)
    d.combos[0].compact = true
    expect(overridesFrom(s, d)).toMatchObject({ combos: { code: { compact: true } } })
  })

  it('takes nothing while the module is off', async () => {
    expect((await h.call('PUT', '/api/modules/gateway', { enabled: false })).status).toBe(200)
    expect((await push(report())).status).toBe(403)
  })

  it('adds days up by one name', () => {
    expect(totalsBy([row(1, 0.1), row(2, 0.2), { ...row(4, 0), provider: 'other' }], (r) => r.provider).map((r) => [r.name, r.requests])).toEqual([['deepseek', 3], ['other', 4]])
  })
})

describe('gateway_models', () => {
  it('tells an agent what can answer now, and says so when the report is old', async () => {
    const g = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
    await g.signIn()
    expect(await g.call('POST', '/api/m/tools/connections', { auth: 'none', token: '', expires_at: null, enabled: true, name: 'Orbit', url: 'orbit://self' })).toMatchObject({ status: 200 })
    const access = await g.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
    const bearer = (await g.call('POST', '/api/m/tools/agents', { name: 'Claude Code', connections: ['orbit'], enabled: true, expires_at: null })).data.token
    await g.call('POST', '/api/m/tools/rules', { pattern: '*/*', policy: 'allow' })
    await g.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES ('g','gateway',?,0,'gateway')").bind(sha256(token)).run()
    await g.call('POST', '/api/agent/gateway', { ...report(), at: Math.floor(g.clock.now / 1000) }, { 'Cf-Access-Jwt-Assertion': g.agentJWT, Authorization: `Bearer ${token}`, Origin: '' })
    const ask = async () => JSON.parse((await g.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool: 'orbit/gateway_models', arguments: {} } } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${bearer}`, 'MCP-Protocol-Version': '2025-11-25' })).data.result.content[0].text)
    expect((await ask()).models[0].steps[0].state).toBe('out of credit')
    g.advance(2800)
    expect(await ask()).toMatchObject({ models: [{ steps: [{ state: 'unknown' }] }], balances: [] })
    await g.close()
  })

  it('keeps sealed keys and web providers of a report, and carries them into the next change', () => {
    const web = { disabled: false, endpoints: { chat: 'https://api.example.com/v1' }, keys: [{ label: 'one', sealed: 'A'.repeat(200) }] }
    const s = gatewayReport(report({
      seal_key: 'B'.repeat(87), overrides: { at: 5, providers: { web } },
      providers: [{ name: 'web', formats: ['chat'], keys: 1, may_train: true, disabled: false, endpoints: web.endpoints, key_labels: ['one'], web: true, secret: 'sk-leak' }],
    })).snapshot
    expect(JSON.stringify(s)).not.toContain('sk-leak')
    expect(s.overrides).toMatchObject({ at: 5, providers: { web } })
    const more = withAdded(s, { web: { disabled: false, keys: [{ label: 'two', sealed: 'C'.repeat(200) }] } })
    expect(more.providers!.web.endpoints).toEqual(web.endpoints)
    expect(more.providers!.web.keys!.map((k) => k.label)).toEqual(['one', 'two'])
    const d = draftOf(s)
    d.providers[0].disabled = true
    expect(overridesFrom(s, d)).toMatchObject({ providers: { web: { disabled: true, keys: web.keys, endpoints: web.endpoints } } })
    expect(changeText(9, s.overrides)).toContain('"at":9')
  })

  it('takes a provider made here away with the steps and combos that used it', () => {
    const step = (provider: string) => ({ provider, model: 'm' })
    const s = { ...gatewayReport(report()).snapshot, overrides: {
      providers: { web: { disabled: false, endpoints: { chat: 'https://api.example.com' }, keys: [] } },
      combos: { both: { strategy: 'fallback', steps: [step('web'), step('deepseek')] }, only: { strategy: 'fallback', steps: [step('web')] } },
      keys: { a: { hash: 'a'.repeat(64), combos: ['both', 'only'] }, b: { hash: 'b'.repeat(64), combos: ['only'] } },
    } }
    const next = without(s, 'web')
    expect(next.providers).toEqual({})
    expect(next.combos).toEqual({ both: { strategy: 'fallback', steps: [step('deepseek')] } })
    // A key left without a combo would reach every one.
    expect(next.keys).toEqual({ a: { hash: 'a'.repeat(64), combos: ['both'] } })
  })
})

describe('models picked from a test', () => {
  const s = (over: object = {}) => ({
    providers: [{ name: 'p', formats: ['chat'], keys: 1, may_train: false, disabled: true, web: true, models: [] }, { name: 'file', formats: ['chat'], keys: 1, may_train: false, disabled: false, models: [{ name: 'x', price_in: 9, price_out: 9 }, { name: 'y' }] }],
    combos: [], agent_keys: [], overrides: { providers: { p: { disabled: true, endpoints: { chat: 'https://p.example' }, models: [{ name: 'old' }, { name: 'mine', price_in: 1, price_out: 2 }, { name: 'gone' }] } } }, ...over,
  }) as any

  it('keeps what is not listed and a typed price over a reference, and drops what is not picked', () => {
    const found = [{ name: 'mine', price_in: 5, price_out: 5, context: 1000, reference: true }, { name: 'gone' }, { name: 'new', price_in: 3, price_out: 4 }]
    const next = withModels(s(), 'p', found, ['mine', 'new'])
    expect(next.providers!.p).toEqual({ disabled: true, endpoints: { chat: 'https://p.example' }, models: [{ name: 'old' }, { name: 'mine', price_in: 1, price_out: 2, context: 1000 }, { name: 'new', price_in: 3, price_out: 4 }] })
    expect(withModels(s(), 'p', [{ name: 'mine', price_in: 5, price_out: 5 }], ['mine']).providers!.p.models).toContainEqual({ name: 'mine', price_in: 5, price_out: 5 })
  })

  it('gives a provider of the config file prices without touching the rest of it', () => {
    const v = s()
    const next = withModels(v, 'file', [{ name: 'x', price_in: 1, price_out: 1, context: 10, reference: true }, { name: 'y', price_in: 3, price_out: 4 }], ['x', 'y'])
    expect(next.providers!.file).toEqual({ disabled: false, models: [{ name: 'x', price_in: 9, price_out: 9, context: 10 }, { name: 'y', price_in: 3, price_out: 4 }] })
    expect(previewed(v, next).providers[1].models).toEqual(next.providers!.file.models)
  })
})

