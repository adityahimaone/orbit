import type { Endpoints } from './seal.ts'

/** What orbit-gateway reports: names and counts, never a key, a prompt or an answer. */
export type GatewayDay = {
  day: string; agent_key: string; provider: string; model: string
  requests: number; errors: number; tokens_in: number; tokens_out: number; cache_read: number; cache_write: number; cost_usd: number; unpriced: number
}
export const reasons = ['key rejected', 'out of credit', 'model not found', 'rate limited', 'provider error'] as const
export type GatewaySnapshot = {
  version: string
  /** `web` was made on the Gateway page. A gateway before 0.3 sends no endpoints or labels. */
  providers: { name: string; formats: string[]; keys: number; may_train: boolean; disabled: boolean; models: { name: string; price_in?: number; price_out?: number }[]; endpoints?: Endpoints; key_labels?: string[]; web?: boolean }[]
  combos: { name: string; strategy: string; steps: { provider: string; model: string }[]; compact: boolean }[]
  agent_keys: { name: string; daily_budget_usd: number; spent_today_usd: number; disabled: boolean; requests_per_minute: number }[]
  /** `key` is the label of a provider key, not the key. `until` is a Unix time. */
  cooling: { provider: string; key: string; model: string; reason: (typeof reasons)[number]; until: number }[]
  /** From the providers' own balance APIs, for those the config asks. */
  balances: { provider: string; key: string; currency: string; remaining: number }[]
  /** The last requests, newest first: names, counts and times, never what was said. */
  recent: GatewayRequest[]
  /** Empty until "orbit-gateway manage" allowed changes from Orbit. */
  gateway_id: string
  /** The public key new provider keys are encrypted to. Empty for a gateway that can not take them. */
  seal_key?: string
  overrides: Overrides
}

export type GatewayRequest = {
  at: number; agent_key: string; combo: string; provider: string; key: string; model: string; status: number
  tokens_in: number; tokens_out: number; cost_usd: number; priced: boolean; ttfb_ms: number; total_ms: number; attempts: number
}

export const strategies = ['fallback', 'round_robin', 'sticky', 'cheapest', 'fastest', 'smart', 'fusion'] as const
export type Strategy = (typeof strategies)[number]
export type Step = { provider: string; model: string }
/** All that Orbit may change. The gateway refuses anything else. */
export type Overrides = {
  /** When it was signed. */
  at?: number
  providers?: Record<string, ProviderOverride>
  agents?: Record<string, { disabled: boolean; daily_budget_usd: number; requests_per_minute: number }>
  combos?: Record<string, { strategy: string; steps: Step[]; compact?: boolean }>
  /** Agent keys made here. The key itself stays in the browser that made it. */
  keys?: Record<string, { hash: string; combos?: string[]; require_no_training?: boolean }>
}
/** A provider key, encrypted for the gateway's machine. */
export type Sealed = { label: string; sealed: string; weight?: number }
/** A switch or extra keys for a provider; with endpoints, a provider made here. */
export type ProviderOverride = {
  disabled: boolean; keys?: Sealed[]; endpoints?: Endpoints; auth?: string; session_header?: string
  models?: { name: string; price_in?: number; price_out?: number; price_cache_read?: number; price_cache_write?: number }[]
  may_train?: boolean; balance?: string
}
/** `signed`: the time in the text of the change, which the report shows once it is in effect. */
export type Change = { id: number; at: number; state: 'pending' | 'applied' | 'refused'; error: string; signed?: number }
export type Draft = {
  providers: { name: string; disabled: boolean }[]
  agents: { name: string; disabled: boolean; budget: string; rpm: string }[]
  combos: { name: string; strategy: string; steps: Step[]; compact: boolean }[]
  /** Keys to make and keys made here to take away. */
  made: { name: string; hash: string }[]
  revoked: string[]
}

export const draftOf = (s: GatewaySnapshot): Draft => ({
  providers: s.providers.map((p) => ({ name: p.name, disabled: p.disabled })),
  agents: s.agent_keys.map((a) => ({ name: a.name, disabled: a.disabled, budget: String(a.daily_budget_usd), rpm: String(a.requests_per_minute) })),
  combos: s.combos.map((c) => ({ name: c.name, strategy: c.strategy, steps: c.steps.map((x) => ({ ...x })), compact: c.compact })),
  made: [],
  revoked: [],
})

/**
 * The whole set of settings to sign: what Orbit changed before, plus what differs now. Null when
 * a field can not be used, `false` when nothing differs.
 */
export function overridesFrom(s: GatewaySnapshot, d: Draft): Overrides | null | false {
  const before = draftOf(s)
  const out: Required<Omit<Overrides, 'at'>> = { providers: { ...s.overrides.providers }, agents: { ...s.overrides.agents }, combos: { ...s.overrides.combos }, keys: { ...s.overrides.keys } }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  let changed = false
  for (const p of d.providers) {
    if (same(p, before.providers.find((x) => x.name === p.name))) continue
    out.providers[p.name] = { ...out.providers[p.name], disabled: p.disabled }
    changed = true
  }
  for (const a of d.agents) {
    if (same(a, before.agents.find((x) => x.name === a.name))) continue
    const budget = Number(a.budget || 0), rpm = Number(a.rpm || 0)
    if (!Number.isFinite(budget) || budget < 0 || !Number.isInteger(rpm) || rpm < 0) return null
    out.agents[a.name] = { disabled: a.disabled, daily_budget_usd: budget, requests_per_minute: rpm }
    changed = true
  }
  for (const c of d.combos) {
    if (same(c, before.combos.find((x) => x.name === c.name))) continue
    const steps = c.steps.map((x) => ({ provider: x.provider, model: x.model.trim() }))
    if (!c.name.trim() || c.name.includes('/') || !steps.length || steps.some((x) => !x.provider || !x.model) || (c.strategy === 'fusion' && steps.length < 3)) return null
    out.combos[c.name] = { strategy: c.strategy, steps, compact: c.compact }
    changed = true
  }
  for (const k of d.made) {
    // The gateway only takes a budget on a key that lists its combos.
    out.keys[k.name] = { hash: k.hash, combos: d.combos.map((c) => c.name) }
    changed = true
  }
  for (const name of d.revoked) {
    delete out.keys[name]
    delete out.agents[name]
    changed = true
  }
  reachNewCombos(s, out)
  return changed ? out : false
}

/** A key made here that could use every combo can use the new ones too, unless it has a budget. */
function reachNewCombos(s: GatewaySnapshot, o: Required<Omit<Overrides, 'at'>>) {
  const before = s.combos.map((c) => c.name)
  const added = Object.keys(o.combos).filter((n) => !before.includes(n))
  if (!added.length) return
  for (const [name, k] of Object.entries(o.keys)) {
    const agent = s.agent_keys.find((a) => a.name === name)
    if (k.combos?.length && before.every((c) => k.combos!.includes(c)) && !(o.agents[name]?.daily_budget_usd ?? agent?.daily_budget_usd)) {
      o.keys[name] = { ...k, combos: [...new Set([...k.combos, ...added])] }
    }
  }
}

const copy = (s: GatewaySnapshot): Required<Omit<Overrides, 'at'>> =>
  ({ providers: { ...s.overrides.providers }, agents: { ...s.overrides.agents }, combos: { ...s.overrides.combos }, keys: { ...s.overrides.keys } })

/** New providers and keys, and new combos, on top of what Orbit changed before. */
export function withAdded(s: GatewaySnapshot, providers: Record<string, ProviderOverride>, combos: NonNullable<Overrides['combos']> = {}): Overrides {
  const out = copy(s)
  for (const [name, p] of Object.entries(providers)) {
    const had = out.providers[name]
    // A provider of the config file keeps its own switch and keys; only keys are added.
    const now = s.providers.find((x) => x.name === name)
    out.providers[name] = had || now ? { ...(had ?? { disabled: now!.disabled }), keys: [...(had?.keys ?? []), ...(p.keys ?? [])] } : p
  }
  Object.assign(out.combos, combos)
  reachNewCombos(s, out)
  return out
}

/** Takes away a key added here, or a whole provider made here with the steps that used it. */
export function without(s: GatewaySnapshot, provider: string, label?: string): Overrides {
  const out = copy(s)
  const p = out.providers[provider]
  if (!p) return out
  if (label !== undefined) {
    out.providers[provider] = { ...p, keys: p.keys?.filter((k) => k.label !== label) }
    return out
  }
  delete out.providers[provider]
  const gone: string[] = []
  for (const [name, c] of Object.entries(out.combos)) {
    const steps = c.steps.filter((x) => x.provider !== provider)
    if (steps.length === c.steps.length) continue
    if (steps.length >= (c.strategy === 'fusion' ? 3 : 1)) out.combos[name] = { ...c, steps }
    else {
      delete out.combos[name]
      gone.push(name)
    }
  }
  for (const [name, k] of Object.entries(out.keys)) {
    if (!k.combos?.some((c) => gone.includes(c))) continue
    // A key with no combo left would reach all of them, so it goes too.
    const left = k.combos.filter((c) => !gone.includes(c))
    if (left.length) out.keys[name] = { ...k, combos: left }
    else delete out.keys[name]
  }
  return out
}

/** A change is still on its way: another one now would be made without it. */
export const settling = (s: GatewaySnapshot, last: Change | null) =>
  last?.state === 'pending' || (last?.state === 'applied' && !!last.signed && (s.overrides.at ?? 0) < last.signed)

export const changeText = (at: number, o: Overrides) => JSON.stringify({ ...o, at })
/** What the passkey signs, as internal/control in orbit-gateway builds it. */
export const challengeText = (gateway: string, textHash: string) => `orbit-gateway-change-1\n${gateway}\n${textHash}`

export type Total = { name: string; requests: number; errors: number; tokens: number; cost: number; unpriced: number }

/** Adds day rows up under one of their names, the most expensive and then the busiest first. */
export function totalsBy(rows: GatewayDay[], key: (r: GatewayDay) => string): Total[] {
  const out = new Map<string, Total>()
  for (const r of rows) {
    const name = key(r)
    const t = out.get(name) ?? { name, requests: 0, errors: 0, tokens: 0, cost: 0, unpriced: 0 }
    t.requests += r.requests
    t.errors += r.errors
    t.tokens += r.tokens_in + r.tokens_out
    t.cost += r.cost_usd
    t.unpriced += r.unpriced
    out.set(name, t)
  }
  return [...out.values()].sort((a, b) => b.cost - a.cost || b.requests - a.requests || a.name.localeCompare(b.name))
}
