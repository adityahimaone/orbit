import { describe, expect, it } from 'vitest'
import { catalog, markOf, presetOf, removable, withoutCombo } from './gateway-catalog'
import type { GatewaySnapshot } from './gateway'
import { marks } from './ui/providerMarks'
import { presets } from './providers'

const provider = (name: string, url: string, more: Partial<GatewaySnapshot['providers'][number]> = {}) =>
  ({ name, formats: ['chat'], keys: 1, may_train: true, disabled: false, models: [], endpoints: url ? { chat: url } : undefined, ...more })

const snapshot = (more: Partial<GatewaySnapshot> = {}): GatewaySnapshot => ({
  version: '0.3.0', providers: [provider('deepseek', 'https://api.deepseek.com'), provider('mine', 'https://llm.example.com/v1'), provider('openai', 'https://llm.example.com/v1', { disabled: true })],
  combos: [], agent_keys: [], cooling: [], balances: [], recent: [], gateway_id: 'g', overrides: {}, ...more,
})

describe('the provider catalog', () => {
  it('knows a provider by its address, not by a borrowed name', () => {
    expect(presetOf(provider('work', 'https://api.deepseek.com/'))?.id).toBe('deepseek')
    expect(presetOf(provider('openai', 'https://llm.example.com/v1'))).toBeUndefined()
    expect(presetOf(provider('openrouter-2', ''))?.id).toBe('openrouter')
  })

  it('splits custom from well known and offers the missing ones', () => {
    const { custom, known } = catalog(snapshot(), 100, true)
    expect(custom.map((c) => [c.name, c.state])).toEqual([['mine', 'connected'], ['openai', 'off']])
    expect(known[0]).toMatchObject({ name: 'deepseek', title: 'DeepSeek', state: 'connected', has: true })
    expect(known.some((c) => c.preset === 'deepseek' && !c.has)).toBe(false)
    expect(known.find((c) => c.preset === 'openrouter')).toMatchObject({ has: false, state: 'none' })
    // A name in use can not be offered again under the same name.
    expect(known.some((c) => c.name === 'openai')).toBe(false)
  })

  it('says nothing is connected from an old report, and searches by name', () => {
    expect(catalog(snapshot(), 100, false).custom[0].state).toBe('unknown')
    expect(catalog(snapshot(), 100, true, 'seek').known.map((c) => c.name)).toEqual(['deepseek'])
  })

  it('has a mark for most presets', () => {
    expect(presets.filter((p) => !marks[markOf(p.id)]).map((p) => p.id)).toEqual([])
  })
})

describe('taking a combo away', () => {
  const s = snapshot({ overrides: { combos: { a: { strategy: 'fallback', steps: [] }, b: { strategy: 'fallback', steps: [] } }, keys: { one: { hash: 'h', combos: ['a'] }, two: { hash: 'i', combos: ['a', 'b'] } } } })

  it('is only for combos made in Orbit', () => {
    expect(removable(s, 'a')).toBe(true)
    expect(removable(s, 'config-one')).toBe(false)
  })

  it('takes a key with it that would otherwise reach every combo', () => {
    const o = withoutCombo(s, 'a')
    expect(Object.keys(o.combos!)).toEqual(['b'])
    expect(o.keys).toEqual({ two: { hash: 'i', combos: ['b'] } })
  })
})
