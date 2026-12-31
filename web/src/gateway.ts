/** What orbit-gateway reports: names and counts, never a key, a prompt or an answer. */
export type GatewayDay = {
  day: string; agent_key: string; provider: string; model: string
  requests: number; errors: number; tokens_in: number; tokens_out: number; cache_read: number; cache_write: number; cost_usd: number; unpriced: number
}
export const reasons = ['key rejected', 'out of credit', 'model not found', 'rate limited', 'provider error'] as const
export type GatewaySnapshot = {
  version: string
  providers: { name: string; formats: string[]; keys: number; may_train: boolean; disabled: boolean }[]
  combos: { name: string; strategy: string; steps: { provider: string; model: string }[] }[]
  agent_keys: { name: string; daily_budget_usd: number; spent_today_usd: number; disabled: boolean }[]
  /** `key` is the label of a provider key, not the key. `until` is a Unix time. */
  cooling: { provider: string; key: string; model: string; reason: (typeof reasons)[number]; until: number }[]
}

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
