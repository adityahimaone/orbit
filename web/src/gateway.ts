/** What orbit-gateway reports: names and counts, never a key, a prompt or an answer. */
export type GatewayDay = {
  day: string; agent_key: string; provider: string; model: string
  requests: number; errors: number; tokens_in: number; tokens_out: number; cache_read: number; cache_write: number; cost_usd: number; unpriced: number
}
export const reasons = ['key rejected', 'out of credit', 'model not found', 'rate limited', 'provider error'] as const
export type GatewaySnapshot = {
  version: string
  providers: { name: string; formats: string[]; keys: number; may_train: boolean; disabled: boolean; models: { name: string; price_in?: number; price_out?: number }[] }[]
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
  providers?: Record<string, { disabled: boolean }>
  agents?: Record<string, { disabled: boolean; daily_budget_usd: number; requests_per_minute: number }>
  combos?: Record<string, { strategy: string; steps: Step[]; compact?: boolean }>
  /** Agent keys made here. The key itself stays in the browser that made it. */
  keys?: Record<string, { hash: string; combos?: string[]; require_no_training?: boolean }>
}
export type Change = { id: number; at: number; state: 'pending' | 'applied' | 'refused'; error: string }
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
  const out: Required<Overrides> = { providers: { ...s.overrides.providers }, agents: { ...s.overrides.agents }, combos: { ...s.overrides.combos }, keys: { ...s.overrides.keys } }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  let changed = false
  for (const p of d.providers) {
    if (same(p, before.providers.find((x) => x.name === p.name))) continue
    out.providers[p.name] = { disabled: p.disabled }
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
  return changed ? out : false
}

export const changeText = (at: number, o: Overrides) => JSON.stringify({ at, ...o })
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
