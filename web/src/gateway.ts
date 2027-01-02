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
  providers: { name: string; formats: string[]; keys: number; may_train: boolean; disabled: boolean; models: { name: string; price_in?: number; price_out?: number; context?: number }[]; endpoints?: Endpoints; key_labels?: string[]; web?: boolean }[]
  combos: { name: string; strategy: string; steps: { provider: string; model: string }[]; compact: boolean }[]
  /** `hint` is the end of the key and `created_at` when it was made, for a key made on the Gateway page. */
  agent_keys: { name: string; daily_budget_usd: number; spent_today_usd: number; disabled: boolean; requests_per_minute: number; hint?: string; created_at?: number; places?: { country: string; since: number }[] }[]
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
  /** The gateway can keep the end of an agent key and when it was made. One before 0.4 refuses them. */
  key_meta?: boolean
  /** The gateway can test a provider and keep the context length of a model. One before 0.5 can not. */
  checks?: boolean
  /** Keys that need the owner, until they work again. */
  problems?: { provider: string; key: string; reason: (typeof reasons)[number]; since: number }[]
  /** Combos of which every step failed for over a minute. */
  down?: { combo: string; since: number }[]
  /** Requests without a good key in the last hour. */
  refused?: { count: number; since: number }
  /** Requests a minute for a key without a limit of its own. */
  default_rpm?: number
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
  keys?: Record<string, KeyOverride>
}
export type KeyOverride = { hash: string; combos?: string[]; require_no_training?: boolean; hint?: string; created_at?: number }
/** Prices are in USD per million tokens. A longer request than `context` goes to the other steps first. */
export type Model = { name: string; price_in?: number; price_out?: number; price_cache_read?: number; price_cache_write?: number; context?: number }
export const checkResults = ['ok', 'rejected', 'no_credit', 'limited', 'unproven', 'no_answer'] as const
/** A model the provider lists. `reference`: a number in it is not the provider's own but from OpenRouter's public list. */
export type Found = Model & { reference?: boolean }
/** What a test of a provider found. `listed` is false when it has no list of models. */
export type Checked = { at: number; listed: boolean; keys: { key: string; result: (typeof checkResults)[number]; status: number; ms: number }[]; models: Found[] }
/** A provider key, encrypted for the gateway's machine. */
export type Sealed = { label: string; sealed: string; weight?: number }
/** A switch or extra keys for a provider; with endpoints, a provider made here. */
export type ProviderOverride = {
  disabled: boolean; keys?: Sealed[]; endpoints?: Endpoints; auth?: string; session_header?: string
  models?: Model[]
  may_train?: boolean; balance?: string
}
/** `signed`: the time in the text of the change, which the report shows once it is in effect. `text`: that text, while it may not be. */
export type Change = { id: number; at: number; state: 'pending' | 'applied' | 'refused'; error: string; signed?: number; text?: string | null }
export type Draft = {
  providers: { name: string; disabled: boolean }[]
  combos: { name: string; strategy: string; steps: Step[]; compact: boolean }[]
}

export const draftOf = (s: GatewaySnapshot): Draft => ({
  providers: s.providers.map((p) => ({ name: p.name, disabled: p.disabled })),
  combos: s.combos.map((c) => ({ name: c.name, strategy: c.strategy, steps: c.steps.map((x) => ({ ...x })), compact: c.compact })),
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
  for (const c of d.combos) {
    if (same(c, before.combos.find((x) => x.name === c.name))) continue
    const steps = c.steps.map((x) => ({ provider: x.provider, model: x.model.trim() }))
    if (!c.name.trim() || c.name.includes('/') || !steps.length || steps.some((x) => !x.provider || !x.model) || (c.strategy === 'fusion' && steps.length < 3)) return null
    out.combos[c.name] = { strategy: c.strategy, steps, compact: c.compact }
    changed = true
  }
  reachNewCombos(s, out)
  return changed ? out : false
}

/** With this one combo changed or added. */
export function withCombo(s: GatewaySnapshot, combo: Draft['combos'][number]) {
  const draft = draftOf(s)
  const combos = draft.combos.some((c) => c.name === combo.name) ? draft.combos.map((c) => (c.name === combo.name ? combo : c)) : [...draft.combos, combo]
  return overridesFrom(s, { ...draft, combos })
}

/** With this provider switched on or off. */
export const withSwitch = (s: GatewaySnapshot, provider: string, on: boolean) => {
  const draft = draftOf(s)
  return overridesFrom(s, { ...draft, providers: draft.providers.map((p) => (p.name === provider ? { ...p, disabled: !on } : p)) })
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

/**
 * With the models of a provider as picked from what it lists: those not picked go, and one it does
 * not list stays. A price typed by hand gives way to the provider's own, not to a reference.
 */
export function withModels(s: GatewaySnapshot, provider: string, found: Found[], picked: string[]): Overrides {
  const out = copy(s)
  const had = out.providers[provider]
  const mine = had?.models ?? []
  const now = s.providers.find((p) => p.name === provider)
  const models = [
    ...mine.filter((m) => !found.some((f) => f.name === m.name)),
    ...found.filter((f) => picked.includes(f.name)).map(({ reference, ...f }) => {
      const old = [...mine, ...(now?.models ?? [])].find((m) => m.name === f.name)
      return reference && old ? { ...f, ...old } : { ...old, ...f }
    }),
  ]
  out.providers[provider] = { ...had, disabled: had?.disabled ?? !!now?.disabled, models }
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

export type KeyEdit = { name: string; disabled: boolean; budget: number; rpm: number; combos: string[]; made?: { hash: string; hint: string; at: number } }

/** An agent key made, given a new secret (`made`) or changed. One of the config file only takes its switch and limits. */
export function withKey(s: GatewaySnapshot, k: KeyEdit): Overrides {
  const out = copy(s)
  const had = out.keys[k.name]
  // The combos are always listed: the gateway only takes a budget on a key that lists them.
  if (had || k.made) out.keys[k.name] = { ...had, hash: had?.hash ?? '', ...(k.made && { hash: k.made.hash }), combos: k.combos, ...(k.made && s.key_meta && { hint: k.made.hint, created_at: k.made.at }) }
  if (out.agents[k.name] || k.disabled || k.budget || k.rpm || !k.made) out.agents[k.name] = { disabled: k.disabled, daily_budget_usd: k.budget, requests_per_minute: k.rpm }
  return out
}

export function withoutKey(s: GatewaySnapshot, name: string): Overrides {
  const out = copy(s)
  delete out.keys[name]
  delete out.agents[name]
  return out
}

/** The first model of these combos without both prices. A budget on a key that reaches it would be refused. */
export function unpriced(s: GatewaySnapshot, combos: string[]) {
  for (const c of s.combos) {
    if (!combos.includes(c.name)) continue
    const step = c.steps.find((x) => {
      const m = s.providers.find((p) => p.name === x.provider)?.models.find((y) => y.name === x.model)
      return m?.price_in === undefined || m.price_out === undefined
    })
    if (step) return `${step.provider}/${step.model}`
  }
}

/** The report does not show the last change yet, and the change did not fail. */
export const settling = (s: GatewaySnapshot, last: Change | null) =>
  !!last && last.state !== 'refused' && (last.state === 'pending' || !!last.signed) && (s.overrides.at ?? 0) < (last.signed ?? Infinity)

/**
 * The report as it will be once `next` is in effect. What was signed shows at once, and the next
 * change is made on top of it instead of waiting for the gateway.
 */
export function previewed(s: GatewaySnapshot, next: Overrides): GatewaySnapshot {
  const was = s.overrides
  const gone = (now: object | undefined, before: object | undefined, name: string) => name in (before ?? {}) && !(name in (now ?? {}))
  const fileLabels = (p: GatewaySnapshot['providers'][number]) => (p.key_labels ?? []).filter((l) => !was.providers?.[p.name]?.keys?.some((k) => k.label === l))
  const providers = s.providers.filter((p) => !p.web || next.providers?.[p.name]).map((p) => {
    const o = next.providers?.[p.name]
    if (!o) return p
    const key_labels = [...fileLabels(p), ...(o.keys ?? []).map((k) => k.label)]
    return { ...p, disabled: o.disabled, ...(p.key_labels && { key_labels, keys: key_labels.length }), models: p.web ? o.models ?? [] : [...p.models.filter((m) => !o.models?.some((x) => x.name === m.name)), ...(o.models ?? [])] }
  })
  for (const [name, o] of Object.entries(next.providers ?? {})) {
    if (!o.endpoints || providers.some((p) => p.name === name)) continue
    const key_labels = (o.keys ?? []).map((k) => k.label)
    providers.push({ name, formats: Object.keys(o.endpoints), keys: key_labels.length, key_labels, may_train: o.may_train !== false, disabled: o.disabled, models: o.models ?? [], endpoints: o.endpoints, web: true })
  }
  const combos = s.combos.filter((c) => !gone(next.combos, was.combos, c.name)).map((c) => ({ ...c, ...next.combos?.[c.name], compact: next.combos?.[c.name]?.compact ?? c.compact }))
  for (const [name, c] of Object.entries(next.combos ?? {})) if (!combos.some((x) => x.name === name)) combos.push({ name, ...c, compact: !!c.compact })
  const agent_keys = s.agent_keys.filter((a) => !gone(next.keys, was.keys, a.name))
  for (const name of Object.keys(next.keys ?? {})) if (!agent_keys.some((a) => a.name === name)) agent_keys.push({ name, daily_budget_usd: 0, spent_today_usd: 0, disabled: false, requests_per_minute: 0 })
  return {
    ...s, providers, combos, overrides: next,
    agent_keys: agent_keys.map((a) => ({ ...a, ...next.agents?.[a.name], hint: next.keys?.[a.name]?.hint ?? a.hint, created_at: next.keys?.[a.name]?.created_at ?? a.created_at })),
  }
}

/** The report with the last change laid over it when it does not show it yet. */
export function settled(s: GatewaySnapshot, last: Change | null): GatewaySnapshot {
  return last?.text && settling(s, last) ? previewed(s, JSON.parse(last.text) as Overrides) : s
}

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
