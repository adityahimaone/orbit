// What the provider pages list: every provider of the gateway, and the well-known ones it does
// not have yet, as 9Router shows them.
import { type GatewaySnapshot, type Overrides } from './gateway'
import { type Preset, presets } from './providers'
import type { Endpoints } from './seal.ts'

export type Provider = GatewaySnapshot['providers'][number]

const urls = (e: Endpoints = {}) => Object.values(e).map((u) => u.replace(/\/+$/, ''))

/**
 * The well-known service a provider talks to. Its address decides; the name only for an older
 * gateway that sends none, so that a stranger's server can not borrow a logo by its name.
 */
export function presetOf(p: Pick<Provider, 'name' | 'endpoints'>): Preset | undefined {
  const mine = urls(p.endpoints)
  if (mine.length) return presets.find((x) => urls(x.endpoints).some((u) => mine.includes(u)))
  return presets.find((x) => p.name === x.id || new RegExp(`^${x.id}-\\d+$`).test(p.name))
}

/** The mark of a preset: two Xiaomi plans and the GLM plan share their maker's. */
export const markOf = (preset?: string) => preset?.replace(/^xiaomi-.*/, 'xiaomi').replace(/^glm-.*/, 'glm').replace(/^ollama.*/, 'ollama') ?? ''

export type State = 'connected' | 'resting' | 'off' | 'unknown' | 'none'
export type Card = { name: string; title: string; preset?: string; keys: number; state: State; formats: string[]; has: boolean }

const words = (s: string) => s.toLowerCase()

/**
 * `custom`: providers at an address of their own. `known`: the well-known ones, those the gateway
 * has first. With an old report (`live` false) nothing is called connected.
 */
export function catalog(s: GatewaySnapshot, now: number, live: boolean, search = '') {
  const card = (p: Provider): Card => {
    const preset = presetOf(p)
    const resting = s.cooling.some((c) => c.provider === p.name && c.until > now)
    return {
      name: p.name, title: preset && p.name === preset.id ? preset.name : p.name, preset: preset?.id, keys: p.keys, formats: p.formats, has: true,
      state: p.disabled ? 'off' : !live ? 'unknown' : !p.keys ? 'none' : resting ? 'resting' : 'connected',
    }
  }
  const have = s.providers.map(card)
  const missing: Card[] = presets.filter((x) => !have.some((c) => c.preset === x.id || c.name === x.id))
    .map((x) => ({ name: x.id, title: x.name, preset: x.id, keys: 0, state: 'none', formats: Object.keys(x.endpoints), has: false }))
  const q = words(search.trim())
  const found = (c: Card) => !q || words(c.title).includes(q) || words(c.name).includes(q)
  return { custom: have.filter((c) => !c.preset && found(c)), known: [...have.filter((c) => c.preset), ...missing].filter(found) }
}

/** A combo made in Orbit can be taken away; one written in the config file of the gateway can not. */
export const removable = (s: GatewaySnapshot, combo: string) => !!s.overrides.combos?.[combo]

export function withoutCombo(s: GatewaySnapshot, name: string): Overrides {
  const combos = { ...s.overrides.combos }
  delete combos[name]
  const keys = { ...s.overrides.keys }
  for (const [n, k] of Object.entries(keys)) {
    if (!k.combos?.includes(name)) continue
    // A key with no combo left would reach all of them, so it goes too.
    const left = k.combos.filter((c) => c !== name)
    if (left.length) keys[n] = { ...k, combos: left }
    else delete keys[n]
  }
  return { providers: { ...s.overrides.providers }, agents: { ...s.overrides.agents }, combos, keys }
}
