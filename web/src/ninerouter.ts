// Reading a 9Router database export (Settings, then export) in the browser. The file holds every
// key in the clear, so it is read here, and only sealed keys of the chosen providers are sent.
import type { GatewaySnapshot, Step } from './gateway.ts'
import { presets } from './providers'
import type { Endpoints } from './seal.ts'

export type Found = {
  /** The name the provider gets in the gateway. */
  name: string
  /** What 9Router calls it. */
  from: string
  endpoints: Endpoints
  auth?: string; session_header?: string; balance?: string
  /** The gateway has it already, so only keys are added. */
  existing: boolean
  /** Looks like a key of an employer, which is not ticked by itself. */
  work: boolean
  keys: { label: string; secret: string }[]
}
export type Reason = 'login' | 'tool' | 'unknown' | 'address' | 'off' | 'there'
export type Plan = {
  providers: Found[]
  combos: { name: string; strategy: string; steps: (Step & { from: string })[]; lost: number }[]
  /** Connections and combos left behind, each with why. */
  skipped: { name: string; reason: Reason }[]
}

/** Short names 9Router writes in front of a model of a built-in provider. */
const aliases: Record<string, string> = { deepseek: 'ds', commandcode: 'cmc', 'xiaomi-tokenplan': 'xmtp', 'xiaomi-mimo': 'mimo', sambanova: 'samba', 'cloudflare-ai': 'cf' }
/** Web search and page fetch services, which are not model providers. */
const tools = ['jina-reader', 'firecrawl', 'tavily', 'brave-search', 'serper', 'exa', 'searxng', 'searchapi', 'youcom', 'linkup']

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const rows = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, any>[]
/** A name without the slash that separates provider from model, short enough to read. */
const clean = (s: string, fallback: string) => s.replace(/[/\n\r\t]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || fallback
const trim = (url: string) => url.replace(/\/+$/, '')

/** The address of a node made by hand in 9Router, as the gateway wants it. */
function nodeEndpoints(node: Record<string, any>): Endpoints | null {
  let url = trim(text(node.baseUrl))
  if (!url.startsWith('https://')) return null
  if (node.type === 'anthropic-compatible') return { messages: url.replace(/\/messages$/, '').replace(/\/v1$/, '') }
  url = url.replace(/\/(chat\/completions|responses)$/, '')
  return node.apiType === 'responses' ? { responses: url } : { chat: url }
}

function builtin(id: string, data: Record<string, any>): { name: string; endpoints: Endpoints; auth?: string; session_header?: string; balance?: string } | null {
  if (id === 'cloudflare-ai') {
    const account = text(data.accountId)
    return /^[a-zA-Z0-9]+$/.test(account) ? { name: id, endpoints: { chat: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1` } } : null
  }
  const p = presets.find((x) => x.id === id)
  if (!p) return null
  const region = text(data.region)
  if (id === 'xiaomi-tokenplan' && region && region !== 'sgp') {
    return /^[a-z]+$/.test(region) ? { name: `${id}-${region}`, endpoints: { chat: `https://token-plan-${region}.xiaomimimo.com/v1` } } : null
  }
  return { name: id, endpoints: p.endpoints, auth: p.auth, session_header: p.session_header, balance: p.balance }
}

const same = (a: Endpoints, b?: Endpoints) => !!b && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([f, url]) => b[f as keyof Endpoints] === url)

export function planImport(json: string, s: GatewaySnapshot): Plan | null {
  let file: any
  try { file = JSON.parse(json) } catch { return null }
  if (!file || !Array.isArray(file.providerConnections)) return null
  const nodes = new Map(rows(file.providerNodes).map((n) => [text(n.id), n]))
  const plan: Plan = { providers: [], combos: [], skipped: [] }
  const skip = (name: string, reason: Reason) => { if (!plan.skipped.some((x) => x.name === name && x.reason === reason)) plan.skipped.push({ name, reason }) }
  /** What 9Router writes in front of a model, and the provider it becomes here. */
  const prefixes = new Map<string, string>()

  for (const c of rows(file.providerConnections)) {
    const id = text(c.provider), data = (c.providerSpecificData ?? {}) as Record<string, any>
    const node = nodes.get(id)
    const from = clean(text(node?.name) || id, id)
    const label = clean(text(c.name) || text(c.email), 'key')
    const row = `${from} (${label})`
    if (c.authType !== 'apikey') { skip(row, 'login'); continue }
    if (tools.includes(id)) { skip(row, 'tool'); continue }
    const secret = text(c.apiKey)
    if (c.isActive === false || !secret) { skip(row, 'off'); continue }

    let target: ReturnType<typeof builtin>
    if (node) {
      const endpoints = nodeEndpoints(node)
      if (!endpoints) { skip(from, 'address'); continue }
      target = { name: clean(text(node.prefix) || from, 'provider'), endpoints }
    } else target = builtin(id, data)
    if (!target) { skip(row, 'unknown'); continue }

    // The same name with another address must not get these keys.
    let name = target.name
    const taken = (n: string) => {
      const have = s.providers.find((p) => p.name === n)
      const planned = plan.providers.find((p) => p.name === n)
      return (!!have && !same(target!.endpoints, have.endpoints)) || (!!planned && !same(target!.endpoints, planned.endpoints))
    }
    for (let i = 2; taken(name); i++) name = `${target.name}-${i}`
    for (const prefix of node ? [text(node.prefix)] : [id, aliases[id]]) if (prefix && !prefixes.has(prefix)) prefixes.set(prefix, name)

    const have = s.providers.find((p) => p.name === name)
    let found = plan.providers.find((p) => p.name === name)
    // A key of the same label is already there: importing twice adds nothing.
    if (have?.key_labels?.includes(label) && !found?.keys.some((k) => k.label === label)) { skip(row, 'there'); continue }
    if (!found) {
      found = { ...target, name, from, existing: !!have, work: /office|kantor|\bwork\b/i.test(`${from} ${name}`), keys: [] }
      plan.providers.push(found)
    }
    let unique = label
    const used = (l: string) => found!.keys.some((k) => k.label === l) || !!have?.key_labels?.includes(l)
    for (let i = 2; used(unique); i++) unique = `${label}-${i}`
    found.keys.push({ label: unique, secret })
  }

  // Steps can also point at a provider that was imported before.
  for (const p of s.providers) if (!prefixes.has(p.name)) prefixes.set(p.name, p.name)
  const strategyOf = (name: string) => (text(file.settings?.comboStrategies?.[name]?.fallbackStrategy) || text(file.settings?.comboStrategy)) === 'round-robin' ? 'round_robin' : 'fallback'
  for (const c of rows(file.combos)) {
    const name = clean(text(c.name), '')
    if (!name) continue
    if (c.kind && c.kind !== 'llm') { skip(name, 'tool'); continue }
    if (s.combos.some((x) => x.name === name)) { skip(name, 'there'); continue }
    const models = (Array.isArray(c.models) ? c.models : []) as unknown[]
    const steps = models.flatMap((m) => {
      const full = text(m), cut = full.indexOf('/')
      const provider = cut > 0 ? prefixes.get(full.slice(0, cut)) : undefined
      return provider && cut < full.length - 1 ? [{ provider, model: full.slice(cut + 1), from: full }] : []
    }).slice(0, 20)
    if (!steps.length) { skip(name, 'unknown'); continue }
    plan.combos.push({ name, strategy: strategyOf(name), steps, lost: models.length - steps.length })
  }
  return plan
}
