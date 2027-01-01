import { describe, expect, it } from 'vitest'
import type { GatewaySnapshot } from './gateway'
import { planImport } from './ninerouter'

const snapshot = (over: Partial<GatewaySnapshot> = {}): GatewaySnapshot => ({
  version: 'x', providers: [], combos: [], agent_keys: [], cooling: [], balances: [], recent: [], gateway_id: 'G', overrides: {}, ...over,
})
const key = (provider: string, name: string, more: object = {}) => ({ provider, name, authType: 'apikey', apiKey: `sk-${name}`, isActive: true, ...more })
const file = (connections: object[], more: object = {}) => JSON.stringify({ providerConnections: connections, ...more })

describe('9Router import', () => {
  const node = { id: 'openai-compatible-chat-1', type: 'openai-compatible', apiType: 'chat', prefix: 'my', name: 'My office router', baseUrl: 'https://llm.example.com/v1/chat/completions/' }

  it('refuses what is not an export', () => {
    expect(planImport('nope', snapshot())).toBeNull()
    expect(planImport('{}', snapshot())).toBeNull()
  })

  it('takes API keys, and says why the rest stays', () => {
    const plan = planImport(file([
      key('deepseek', 'main'), key('deepseek', 'main'), key('deepseek', 'old', { isActive: false }),
      key('kiro', 'me', { authType: 'oauth' }), key('firecrawl', 'f'), key('somewhere-new', 'n'),
      key(node.id, 'one'), key('xiaomi-tokenplan', 'cn', { providerSpecificData: { region: 'cn' } }),
      key('cloudflare-ai', 'cf', { providerSpecificData: { accountId: 'abc123' } }),
    ], { providerNodes: [node] }), snapshot())!
    expect(plan.providers.map((p) => [p.name, p.keys.map((k) => k.label), p.work])).toEqual([
      ['deepseek', ['main', 'main-2'], false], ['my', ['one'], true], ['xiaomi-tokenplan-cn', ['cn'], false], ['cloudflare-ai', ['cf'], false],
    ])
    expect(plan.providers[1].endpoints).toEqual({ chat: 'https://llm.example.com/v1' })
    expect(plan.providers[3].endpoints.chat).toBe('https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1')
    expect(plan.skipped.map((x) => x.reason)).toEqual(['off', 'login', 'tool', 'unknown'])
  })

  it('never gives a key to another address under the same name', () => {
    const have = snapshot({ providers: [{ name: 'deepseek', formats: ['chat'], keys: 1, may_train: true, disabled: false, models: [], endpoints: { chat: 'https://proxy.example.com' }, key_labels: ['main'] }] })
    const plan = planImport(file([key('deepseek', 'main')]), have)!
    expect(plan.providers[0]).toMatchObject({ name: 'deepseek-2', existing: false })
  })

  it('adds nothing the gateway already has', () => {
    const first = planImport(file([key('openrouter', 'main')]), snapshot())!.providers[0]
    const have = snapshot({
      providers: [{ name: 'openrouter', formats: ['chat'], keys: 1, may_train: true, disabled: false, models: [], endpoints: first.endpoints, key_labels: ['main'] }],
      combos: [{ name: 'code', strategy: 'fallback', steps: [], compact: false }],
    })
    const plan = planImport(file([key('openrouter', 'main'), key('openrouter', 'second')], { combos: [{ name: 'code', models: ['openrouter/a'] }] }), have)!
    expect(plan.providers).toEqual([expect.objectContaining({ name: 'openrouter', existing: true, keys: [{ label: 'second', secret: 'sk-second' }] })])
    expect(plan.skipped.map((x) => x.reason)).toEqual(['there', 'there'])
  })

  it('turns combos into steps, with their strategy', () => {
    const plan = planImport(file([key('deepseek', 'main'), key(node.id, 'one')], {
      providerNodes: [node],
      settings: { comboStrategy: 'round-robin', comboStrategies: { safe: { fallbackStrategy: 'fallback' } } },
      combos: [{ name: 'code', models: ['ds/chat', 'my/vendor/model', 'kr/claude'] }, { name: 'safe', models: ['deepseek/chat'] }, { name: 'gone', models: ['oc/free'] }, { name: 'web', kind: 'webFetch', models: ['firecrawl/x'] }],
    }), snapshot())!
    expect(plan.combos).toEqual([
      { name: 'code', strategy: 'round_robin', lost: 1, steps: [{ provider: 'deepseek', model: 'chat', from: 'ds/chat' }, { provider: 'my', model: 'vendor/model', from: 'my/vendor/model' }] },
      { name: 'safe', strategy: 'fallback', lost: 0, steps: [{ provider: 'deepseek', model: 'chat', from: 'deepseek/chat' }] },
    ])
    expect(plan.skipped).toEqual([{ name: 'gone', reason: 'unknown' }, { name: 'web', reason: 'tool' }])
  })
})
