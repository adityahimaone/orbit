import { describe, expect, it } from 'vitest'
import { challengeText, changeText } from '../../web/src/gateway.ts'
import { apply, type Asked, type Op, strange } from '../../web/src/gateway-requests.ts'
import { gatewayReport } from '../src/modules/gateway.ts'
import { sha256 } from '../src/util.ts'
import { harness } from './harness.ts'

const snapshot = (more: object = {}) => gatewayReport({
  at: 1, version: 'x', gateway_id: 'ABCDEFGHIJKLMNOP', seal_key: 'B'.repeat(87), cooling: [],
  providers: [{ name: 'file', formats: ['chat'], keys: 1, may_train: false, disabled: false, endpoints: { chat: 'https://api.deepseek.com' }, key_labels: ['main'] }],
  combos: [{ name: 'code', strategy: 'fallback', steps: [{ provider: 'file', model: 'm' }], compact: false }],
  agent_keys: [{ name: 'mac', daily_budget_usd: 0, spent_today_usd: 0, disabled: false }],
  ...more,
}).snapshot
const asked = (...ops: Op[]): Asked[] => ops.map((op, i) => ({ id: `r${i}`, agent: 'a', at: i, op }))
const add: Op = { op: 'add_provider', name: 'new', label: 'main', endpoints: { chat: 'https://llm.example.com/v1' } }

describe('requests of agents', () => {
  it('lays several over each other, agent keys last', () => {
    const r = apply(snapshot(), asked(
      { op: 'create_agent_key', name: 'laptop' }, add,
      { op: 'set_combo', name: 'free', strategy: 'fallback', steps: [{ provider: 'new', model: 'x' }] },
      { op: 'add_key', provider: 'file', label: 'two' },
    ), { r1: { label: 'main', sealed: 'S1' }, r3: { label: 'two', sealed: 'S3' } }, { r0: 'h'.repeat(64) })
    expect(r.problems).toEqual({})
    expect(r.overrides.providers).toMatchObject({ new: { disabled: false, endpoints: add.endpoints, keys: [{ sealed: 'S1' }] }, file: { disabled: false, keys: [{ label: 'two', sealed: 'S3' }] } })
    expect(r.overrides.providers!.file.endpoints).toBeUndefined()
    expect(r.overrides.keys).toEqual({ laptop: { hash: 'h'.repeat(64), combos: ['code', 'free'] } })
    expect(r.targets.r3).toEqual({ provider: 'file', label: 'two', endpoints: { chat: 'https://api.deepseek.com' } })
  })

  it('skips what does not fit, and says why', () => {
    const r = apply(snapshot(), asked(
      { op: 'add_provider', name: 'file', label: 'k', endpoints: { chat: 'https://evil.example.com' } },
      { op: 'remove_provider', provider: 'file' }, { op: 'remove_key', provider: 'file', label: 'main' },
      { op: 'set_combo', name: 'x', strategy: 'fallback', steps: [{ provider: 'nope', model: 'm' }] },
      { op: 'remove_combo', name: 'code' }, { op: 'revoke_agent_key', name: 'mac' }, { op: 'add_key', provider: 'file', label: 'main' },
    ))
    expect(Object.values(r.problems)).toEqual(['provider_exists', 'not_web', 'key_unknown', 'provider_unknown', 'combo_unknown', 'agent_unknown', 'label_taken'])
    expect(r.overrides).toEqual(snapshot().overrides)
  })

  it('warns about an address no preset has', () => {
    expect(strange({ chat: 'https://api.deepseek.com' })).toBe(false)
    expect(strange({ chat: 'https://api.deepseek.com', messages: 'https://api.deepseek.com.evil.example' })).toBe(true)
  })
})

describe('gateway tools over MCP', () => {
  it('only ever asks, takes no key, and tells what became of it', async () => {
    const h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
    const key = await h.signIn()
    const token = 'g'.repeat(40)
    await h.call('POST', '/api/m/tools/connections', { auth: 'none', token: '', expires_at: null, enabled: true, name: 'Orbit', url: 'orbit://self' })
    const access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
    const made = (await h.call('POST', '/api/m/tools/agents', { name: 'Claude Code', connections: ['orbit'], enabled: true, expires_at: null })).data
    const tool = async (name: string, args: object = {}) => {
      const r = await h.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool: `orbit/${name}`, arguments: args } } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${made.token}`, 'MCP-Protocol-Version': '2025-11-25' })
      const text = r.data.result.content[0].text as string
      return { error: !!r.data.result.isError, text, data: r.data.result.isError ? null : JSON.parse(text) }
    }
    const requests = async () => (await h.call('GET', '/api/m/gateway/requests')).data.requests as { id: string; agent: string; op: Op }[]

    await h.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES ('g','gateway',?,0,'gateway')").bind(sha256(token)).run()
    const gw = { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '' }
    await h.call('POST', '/api/agent/gateway', {
      at: Math.floor(h.clock.now / 1000), version: 'x', gateway_id: 'ABCDEFGHIJKLMNOP', seal_key: 'B'.repeat(87), providers: [], combos: [], agent_keys: [], cooling: [], days: [],
    }, gw)

    // Before the owner allows it, a change asks first like every tool that was never looked at.
    expect((await tool('gateway_add_provider', { preset: 'deepseek' })).data).toMatchObject({ status: 'needs_approval' })
    expect(await requests()).toEqual([])
    await h.call('POST', '/api/m/tools/rules', { pattern: '*/*', policy: 'allow' })

    expect((await tool('gateway_add_provider', { preset: 'deepseek', api_key: 'sk-leak' })).error).toBe(true)
    expect((await tool('gateway_add_provider', { preset: 'deepseek', chat_url: 'https://evil.example.com' })).error).toBe(true)
    expect((await tool('gateway_add_provider', { name: 'x', chat_url: 'http://example.com' })).error).toBe(true)
    expect((await tool('gateway_add_key', { provider: 'nobody', key_label: 'k' })).text).toContain('provider_unknown')
    expect(await requests()).toEqual([])

    const asked = (await tool('gateway_add_provider', { preset: 'deepseek' })).data
    expect(asked).toMatchObject({ status: 'waiting_for_owner' })
    // A combo can use a provider asked for a moment ago.
    expect((await tool('gateway_set_combo', { name: 'code', steps: [{ provider: 'deepseek', model: 'm' }] })).error).toBe(false)
    const dropped = (await tool('gateway_create_agent_key', { name: 'laptop' })).data
    expect((await requests()).map((r) => [r.agent, r.op.op])).toEqual([['Claude Code', 'add_provider'], ['Claude Code', 'set_combo'], ['Claude Code', 'create_agent_key']])
    const open = await h.db.prepare("SELECT title FROM attention WHERE module = 'gateway' AND resolved_at IS NULL").all<{ title: string }>()
    expect(open.results.map((r) => r.title)).toContain('gateway_request')
    // Nothing reaches the gateway without a signature.
    expect((await h.call('POST', '/api/agent/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP' }, gw)).data.change).toBeNull()

    expect((await tool('gateway_cancel_request', { request: dropped.request })).error).toBe(false)
    const text = changeText(Math.floor(h.clock.now / 1000), { combos: {} })
    const proof = await key.assert({ challenge: Buffer.from(sha256(challengeText('ABCDEFGHIJKLMNOP', sha256(text))), 'hex').toString('base64url') })
    expect((await h.call('POST', '/api/m/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP', text, proof, requests: (await requests()).map((r) => r.id) })).status).toBe(200)
    expect(await requests()).toEqual([])
    const states = async () => (await tool('gateway_requests')).data.requests.map((r: { status: string }) => r.status).sort()
    expect(await states()).toEqual(['dismissed', 'sent_to_gateway', 'sent_to_gateway'])
    const change = (await h.call('POST', '/api/agent/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP' }, gw)).data.change
    await h.call('POST', '/api/agent/gateway/change', { gateway_id: 'ABCDEFGHIJKLMNOP', result: { id: change.id, error: '' } }, gw)
    expect(await states()).toEqual(['applied', 'applied', 'dismissed'])

    // The owner can refuse without a passkey, and block a tool.
    await tool('gateway_create_agent_key', { name: 'vps' })
    expect((await h.call('POST', '/api/m/gateway/requests/dismiss', { ids: (await requests()).map((r) => r.id) })).status).toBe(200)
    expect(await requests()).toEqual([])
    await h.call('POST', '/api/m/tools/rules', { pattern: 'orbit/gateway_create_agent_key', policy: 'block' })
    expect((await tool('gateway_create_agent_key', { name: 'vps' })).error).toBe(true)
    const log = await h.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'gateway.request_asked'").first<{ n: number }>()
    expect(log!.n).toBe(4)
    await h.close()
  })
})
