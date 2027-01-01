// Changes that an agent asked for over MCP. An agent can only describe a change: the owner reads
// it here, types any provider key, and signs. Keys are never part of a request.
import { type GatewaySnapshot, type Overrides, type Sealed, type Step, withAdded, without } from './gateway'
import { presets } from './providers'
import type { Endpoints } from './seal.ts'

export type Op =
  | { op: 'add_provider'; name: string; endpoints: Endpoints; label: string; auth?: string; session_header?: string; balance?: string; may_train?: boolean }
  | { op: 'add_key'; provider: string; label: string }
  | { op: 'remove_key'; provider: string; label: string }
  | { op: 'remove_provider'; provider: string }
  | { op: 'set_provider'; provider: string; disabled: boolean }
  | { op: 'set_combo'; name: string; strategy: string; steps: Step[]; compact?: boolean }
  | { op: 'remove_combo'; name: string }
  | { op: 'create_agent_key'; name: string }
  | { op: 'set_agent_key'; name: string; disabled?: boolean; daily_budget_usd?: number; requests_per_minute?: number }
  | { op: 'revoke_agent_key'; name: string }

export type Asked = { id: string; agent: string; at: number; op: Op }
export type Problem = 'provider_unknown' | 'provider_exists' | 'label_taken' | 'key_unknown' | 'last_key' | 'not_web' | 'combo_unknown' | 'agent_unknown' | 'agent_exists' | 'no_sealing'
export type Applied = {
  overrides: Overrides
  problems: Record<string, Problem>
  /** Where the key of each request that needs one will go. */
  targets: Record<string, { provider: string; label: string; endpoints: Endpoints }>
}

export const needsKey = (op: Op) => op.op === 'add_provider' || op.op === 'add_key'

/** An address that none of the presets uses. A key typed for it goes somewhere Orbit does not know. */
export const strange = (endpoints: Endpoints) => {
  const known = new Set(presets.flatMap((p) => Object.values(p.endpoints).map((u) => new URL(u).host)))
  return Object.values(endpoints).some((u) => !URL.canParse(u) || !known.has(new URL(u).host))
}

/** Keys go last, so that they reach the combos made by the same signature. */
const order = (a: Asked, b: Asked) => Number(a.op.op === 'create_agent_key') - Number(b.op.op === 'create_agent_key')

/**
 * Lays the requests over what Orbit changed before. One that no longer fits is skipped and named.
 * Without `sealed` and `hashes` it only says what would happen.
 */
export function apply(snapshot: GatewaySnapshot, asked: Asked[], sealed: Record<string, Sealed> = {}, hashes: Record<string, string> = {}): Applied {
  const s: GatewaySnapshot = { ...snapshot, providers: [...snapshot.providers], combos: [...snapshot.combos], agent_keys: [...snapshot.agent_keys] }
  const problems: Applied['problems'] = {}, targets: Applied['targets'] = {}
  const provider = (name: string) => s.providers.find((p) => p.name === name)
  const mine = (name: string) => s.overrides.providers?.[name]?.keys ?? []
  const agent = (name: string) => s.agent_keys.some((a) => a.name === name)
  const newAgent = (name: string) => ({ name, daily_budget_usd: 0, spent_today_usd: 0, disabled: false, requests_per_minute: 0 })

  const one = ({ id, op }: Asked): Problem | void => {
    switch (op.op) {
      case 'add_provider': {
        if (!s.seal_key) return 'no_sealing'
        if (provider(op.name)) return 'provider_exists'
        const { op: _, name, label, ...rest } = op
        s.overrides = withAdded(s, { [name]: { ...rest, disabled: false, keys: [sealed[id] ?? { label, sealed: '' }] } })
        s.providers.push({ name, formats: Object.keys(op.endpoints), keys: 1, may_train: op.may_train !== false, disabled: false, models: [], endpoints: op.endpoints, key_labels: [label], web: true })
        targets[id] = { provider: name, label, endpoints: op.endpoints }
        return
      }
      case 'add_key': {
        const p = provider(op.provider)
        if (!p) return 'provider_unknown'
        if (!s.seal_key || !p.endpoints) return 'no_sealing'
        if (p.key_labels?.includes(op.label)) return 'label_taken'
        s.overrides = withAdded(s, { [p.name]: { disabled: p.disabled, keys: [sealed[id] ?? { label: op.label, sealed: '' }] } })
        s.providers = s.providers.map((x) => (x === p ? { ...p, keys: p.keys + 1, key_labels: [...(p.key_labels ?? []), op.label] } : x))
        targets[id] = { provider: p.name, label: op.label, endpoints: p.endpoints }
        return
      }
      case 'remove_key': {
        const p = provider(op.provider)
        if (!p) return 'provider_unknown'
        // Only a key added in Orbit can be taken away from here.
        if (!mine(p.name).some((k) => k.label === op.label)) return 'key_unknown'
        if (p.web && mine(p.name).length === 1) return 'last_key'
        s.overrides = without(s, p.name, op.label)
        s.providers = s.providers.map((x) => (x === p ? { ...p, keys: p.keys - 1, key_labels: p.key_labels?.filter((l) => l !== op.label) } : x))
        return
      }
      case 'remove_provider': {
        const p = provider(op.provider)
        if (!p) return 'provider_unknown'
        if (!p.web) return 'not_web'
        const had = Object.keys(s.overrides.combos ?? {})
        s.overrides = without(s, p.name)
        s.providers = s.providers.filter((x) => x !== p)
        s.combos = s.combos.filter((c) => !had.includes(c.name) || c.name in s.overrides.combos!)
        return
      }
      case 'set_provider': {
        const p = provider(op.provider)
        if (!p) return 'provider_unknown'
        s.overrides = { ...s.overrides, providers: { ...s.overrides.providers, [p.name]: { ...s.overrides.providers?.[p.name], disabled: op.disabled } } }
        s.providers = s.providers.map((x) => (x === p ? { ...p, disabled: op.disabled } : x))
        return
      }
      case 'set_combo': {
        if (op.steps.some((x) => !provider(x.provider))) return 'provider_unknown'
        const { op: _, name, ...combo } = op
        s.overrides = withAdded(s, {}, { [name]: combo })
        s.combos = [...s.combos.filter((c) => c.name !== name), { name, strategy: op.strategy, steps: op.steps, compact: !!op.compact }]
        return
      }
      case 'remove_combo': {
        // A combo of the config file stays; what Orbit changed about one can be undone.
        if (!(op.name in (s.overrides.combos ?? {}))) return 'combo_unknown'
        const combos = { ...s.overrides.combos }
        delete combos[op.name]
        const keys = { ...s.overrides.keys }
        for (const [name, k] of Object.entries(keys)) {
          if (!k.combos?.includes(op.name)) continue
          const left = k.combos.filter((c) => c !== op.name)
          // A key left without a combo would reach every one, so it goes too.
          if (left.length) keys[name] = { ...k, combos: left }
          else delete keys[name]
        }
        s.overrides = { ...s.overrides, combos, keys }
        s.combos = s.combos.filter((c) => c.name !== op.name)
        return
      }
      case 'create_agent_key': {
        if (agent(op.name)) return 'agent_exists'
        s.overrides = { ...s.overrides, keys: { ...s.overrides.keys, [op.name]: { hash: hashes[id] ?? '', combos: s.combos.map((c) => c.name) } } }
        s.agent_keys.push(newAgent(op.name))
        return
      }
      case 'set_agent_key': {
        const now = s.agent_keys.find((a) => a.name === op.name)
        if (!now) return 'agent_unknown'
        const next = { disabled: op.disabled ?? now.disabled, daily_budget_usd: op.daily_budget_usd ?? now.daily_budget_usd, requests_per_minute: op.requests_per_minute ?? now.requests_per_minute }
        s.overrides = { ...s.overrides, agents: { ...s.overrides.agents, [op.name]: next } }
        s.agent_keys = s.agent_keys.map((a) => (a === now ? { ...now, ...next } : a))
        return
      }
      case 'revoke_agent_key': {
        // A key written in the config file can only be taken away there.
        if (!(op.name in (s.overrides.keys ?? {}))) return 'agent_unknown'
        const keys = { ...s.overrides.keys }, agents = { ...s.overrides.agents }
        delete keys[op.name]
        delete agents[op.name]
        s.overrides = { ...s.overrides, keys, agents }
        s.agent_keys = s.agent_keys.filter((a) => a.name !== op.name)
      }
    }
  }

  for (const r of [...asked].sort(order)) {
    const problem = one(r)
    if (problem) problems[r.id] = problem
  }
  return { overrides: s.overrides, problems, targets }
}
