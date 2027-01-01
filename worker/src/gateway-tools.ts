// The Gateway pages as tools for agents. Reading answers at once. Every change is only a request:
// it waits on the Gateway page until the owner signs it with a passkey, and the gateway checks that
// signature itself. No provider key or agent key ever passes through here, in either direction.
import { apply, type Asked, needsKey, type Op } from '../../web/src/gateway-requests.ts'
import { type GatewayDay, type GatewaySnapshot, strategies, totalsBy } from '../../web/src/gateway.ts'
import { presets } from '../../web/src/providers.ts'
import type { Tool } from './builtin.ts'
import { record } from './audit.ts'
import type { Read, Registry, State, Write } from './registry.ts'
import { body, HttpError, json, token } from './util.ts'

/** A request nobody answered is dropped after a day, and forgotten after thirty. */
const WAIT = 86400
const KEEP = 30 * 86400
const MAX_WAITING = 40

type Row = { id: string; agent: string; at: number; op: string; state: string; change_id: number }
type View = { now: number; snapshot: GatewaySnapshot | null; days: GatewayDay[]; source: State }

const view = (reg: Registry) => reg.module('gateway')!.read(reg) as Promise<View>
const iso = (at: number) => new Date(at * 1000).toISOString()
const page = (reg: Registry) => `${reg.env.ORBIT_ORIGIN}/gateway/providers`

export async function waiting(reg: Registry): Promise<Asked[]> {
  const { results } = await reg.db.prepare(`SELECT r.id, COALESCE(a.name, r.agent) AS agent, r.at, r.op, r.state, r.change_id FROM gateway_requests r LEFT JOIN agents a ON a.id = r.agent
    WHERE r.state = 'waiting' AND r.at > ? ORDER BY r.at, r.rowid`).bind(reg.now() - WAIT).all<Row>()
  return results.map((r) => ({ id: r.id, agent: r.agent, at: r.at, op: JSON.parse(r.op) as Op }))
}

const bad = (why = 'invalid_input') => new HttpError(400, why)
const word = (v: unknown, max = 60) => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max || /[\n\r\t]/.test(v)) throw bad()
  return v.trim()
}
const name = (v: unknown) => { const n = word(v); if (n.includes('/')) throw bad('a_name_has_no_slash'); return n }
const flag = (v: unknown) => { if (typeof v !== 'boolean') throw bad(); return v }
const amount = (v: unknown, whole = false) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (whole && !Number.isInteger(v))) throw bad(); return v }
const address = (v: unknown) => {
  const u = word(v, 300).replace(/\/+$/, '')
  if (!URL.canParse(u) || !u.startsWith('https://') || /[?#@]/.test(u)) throw bad('the_address_must_be_plain_https')
  return u
}
const given = <T>(v: unknown, build: (v: unknown) => T) => (v === undefined ? undefined : build(v))

/** Anything that was not asked for is refused, so that a key sent by mistake goes nowhere. */
function only(a: Record<string, unknown>, fields: string[]) {
  if (Object.keys(a).some((k) => !fields.includes(k))) throw bad('unknown_argument_and_never_send_keys')
}

async function ask(reg: Registry, who: string, op: Op) {
  const v = await view(reg)
  if (!v.snapshot?.gateway_id) throw bad('the_gateway_does_not_take_changes_from_orbit_yet')
  const now = reg.now()
  const before = await waiting(reg)
  const mine = await reg.db.prepare("SELECT COUNT(*) AS n FROM gateway_requests WHERE agent = ? AND state = 'waiting' AND at > ?").bind(who, now - WAIT).first<{ n: number }>()
  if (mine!.n >= MAX_WAITING) throw new HttpError(429, 'too_many_waiting')
  const id = token(9)
  // Checked together with what already waits, so a combo can use a provider asked for a moment ago.
  const problem = apply(v.snapshot, [...before, { id, agent: who, at: now, op }]).problems[id]
  if (problem) throw bad(problem)
  await reg.db.batch([
    reg.db.prepare('DELETE FROM gateway_requests WHERE at < ?').bind(now - KEEP),
    reg.db.prepare('INSERT INTO gateway_requests (id, agent, at, op) VALUES (?,?,?,?)').bind(id, who, now, JSON.stringify(op)),
  ])
  await record(reg.db, now, `agent:${who}`, 'gateway.request_asked', `${op.op} #${id}`)
  await reg.settle(reg.module('gateway')!, 'agent')
  return {
    request: id, status: 'waiting_for_owner', link: page(reg),
    next: `Nothing changed yet. Give your user this link: they read the change there${needsKey(op) ? ', type the API key (never ask them for it here)' : ''} and sign it with their passkey. Then check gateway_requests.`,
  }
}

const str = (description: string) => ({ type: 'string', description })
const yes = (description: string) => ({ type: 'boolean', description })
const PROVIDER = str('A provider name, from gateway_status.')
const AGENT = str('An agent key name, from gateway_status.')
const read = (description: string, input: Record<string, object>, run: Tool['run']): Tool => ({ module: 'gateway', description, input, run })
const change = (description: string, input: Record<string, object>, required: string[], build: (a: Record<string, unknown>) => Op): Tool => ({
  module: 'gateway', writes: true, input, required,
  description: `${description} This only asks: the owner signs it on the Gateway page with their passkey.`,
  run: (reg, a, who) => { only(a, Object.keys(input)); return ask(reg, who, build(a)) },
})

export const gatewayTools: Record<string, Tool> = {
  gateway_status: read('Everything the Gateway pages show about the owner\'s AI gateway: providers with their addresses and key labels, combos, agent keys with budgets, resting keys, balances, and the provider presets. Never a key.', {}, async (reg) => {
    const v = await view(reg), s = v.snapshot, live = v.source.state === 'live', o = s?.overrides
    return {
      live, last_report: v.source.ok_at ? iso(v.source.ok_at) : null, takes_changes: !!s?.gateway_id, takes_keys: !!s?.seal_key,
      providers: s?.providers.map((p) => ({ name: p.name, on: !p.disabled, made_in_orbit: !!p.web, endpoints: p.endpoints, keys: p.key_labels ?? p.keys, keys_added_in_orbit: o?.providers?.[p.name]?.keys?.map((k) => k.label) ?? [], may_train: p.may_train, models: p.models.map((m) => m.name) })) ?? [],
      combos: s?.combos.map((c) => ({ ...c, made_or_changed_in_orbit: c.name in (o?.combos ?? {}) })) ?? [],
      agent_keys: s?.agent_keys.map((a) => ({ ...a, made_in_orbit: a.name in (o?.keys ?? {}) })) ?? [],
      resting: live ? s!.cooling.filter((c) => c.until > reg.now()).map((c) => ({ ...c, until: iso(c.until) })) : [],
      balances: live ? s!.balances : [],
      presets: presets.map((p) => ({ id: p.id, name: p.name, endpoints: p.endpoints })),
      import_from_9router: `The owner does this themselves, with the export file, on ${page(reg)}. Never read that file: it holds every key.`,
    }
  }),
  gateway_usage: read('Requests, errors, tokens and estimated cost of the AI gateway, grouped by model, provider, agent key or day. Costs come from configured prices, not the bill.', { days: { type: 'integer', minimum: 1, maximum: 60, description: 'Default 7.' }, by: { type: 'string', enum: ['model', 'provider', 'agent_key', 'day'], description: 'Default model.' } }, async (reg, a) => {
    const v = await view(reg)
    const days = Number.isInteger(a.days) ? Math.min(60, Math.max(1, a.days as number)) : 7
    const by = (['model', 'provider', 'agent_key', 'day'] as const).find((b) => b === a.by) ?? 'model'
    const first = iso(reg.now() - (days - 1) * 86400).slice(0, 10)
    return { since: first, by, totals: totalsBy(v.days.filter((d) => d.day >= first), (r) => r[by]), live: v.source.state === 'live' }
  }),
  gateway_recent: read('The last requests through the gateway: which key, model and provider, status, tokens, cost and time. Never what was said.', { errors_only: yes('Only failed requests.') }, async (reg, a) => {
    const v = await view(reg)
    return { requests: (v.snapshot?.recent ?? []).filter((r) => !a.errors_only || r.status >= 400).map((r) => ({ ...r, at: iso(r.at) })), live: v.source.state === 'live' }
  }),
  gateway_requests: read('What became of the gateway changes you asked for: waiting for the owner, sent to the gateway, applied, refused, dismissed or expired.', {}, async (reg, _, who) => {
    const { results } = await reg.db.prepare(`SELECT r.id, r.agent, r.at, r.op, r.change_id, CASE
        WHEN r.state = 'waiting' AND r.at <= ?2 THEN 'expired' WHEN r.state = 'sent' THEN COALESCE(CASE c.state WHEN 'applied' THEN 'applied' WHEN 'refused' THEN 'refused' END, 'sent_to_gateway') ELSE r.state END AS state
      FROM gateway_requests r LEFT JOIN gateway_changes c ON c.id = r.change_id WHERE r.agent = ?1 ORDER BY r.at DESC LIMIT 60`).bind(who, reg.now() - WAIT).all<Row>()
    return { requests: results.map((r) => ({ request: r.id, asked: iso(r.at), status: r.state, change: JSON.parse(r.op) as Op })) }
  }),
  gateway_cancel_request: { module: 'gateway', writes: true, description: 'Withdraw a change you asked for that the owner has not signed yet.', input: { request: str('The request id.') }, required: ['request'], run: async (reg, a, who) => {
    const r = await reg.db.prepare("UPDATE gateway_requests SET state = 'dismissed' WHERE id = ? AND agent = ? AND state = 'waiting'").bind(String(a.request), who).run()
    if (!r.meta.changes) return null
    await reg.settle(reg.module('gateway')!, 'agent')
    return { request: a.request, status: 'dismissed' }
  } },

  gateway_add_provider: change('Add a provider with its first API key. Give a preset id from gateway_status, or for another service a name and its https base URLs. Never pass an API key: the owner types it.', {
    preset: str('A preset id, such as "openrouter". Leave out for another service.'), name: str('Name in the gateway. Defaults to the preset id.'),
    chat_url: str('OpenAI-compatible base URL. Only without a preset.'), messages_url: str('Anthropic-compatible base URL, without /v1. Only without a preset.'),
    key_label: str('Label for the key. Default "main".'), does_not_train: yes('True only when the provider\'s terms say it does not train on prompts.'),
  }, [], (a) => {
    const p = a.preset === undefined ? undefined : presets.find((x) => x.id === a.preset)
    if (a.preset !== undefined && (!p || a.chat_url !== undefined || a.messages_url !== undefined)) throw bad('unknown_preset_or_a_preset_with_its_own_address')
    const endpoints = p ? p.endpoints : { ...(a.chat_url === undefined ? {} : { chat: address(a.chat_url) }), ...(a.messages_url === undefined ? {} : { messages: address(a.messages_url) }) }
    if (!Object.keys(endpoints).length) throw bad('give_a_preset_or_an_address')
    return { op: 'add_provider', name: name(a.name ?? p?.id), endpoints, label: name(a.key_label ?? 'main'), auth: p?.auth, session_header: p?.session_header, balance: p?.balance, ...(given(a.does_not_train, flag) ? { may_train: false } : {}) }
  }),
  gateway_add_key: change('Add another API key to a provider. Never pass the key: the owner types it.', { provider: PROVIDER, key_label: str('A new label for this key.') }, ['provider', 'key_label'], (a) => ({ op: 'add_key', provider: name(a.provider), label: name(a.key_label) })),
  gateway_remove_key: change('Remove an API key that was added in Orbit.', { provider: PROVIDER, key_label: str('Its label.') }, ['provider', 'key_label'], (a) => ({ op: 'remove_key', provider: name(a.provider), label: word(a.key_label) })),
  gateway_remove_provider: change('Remove a provider made in Orbit, with its keys and the combo steps that use it.', { provider: PROVIDER }, ['provider'], (a) => ({ op: 'remove_provider', provider: name(a.provider) })),
  gateway_set_provider: change('Switch a provider on or off.', { provider: PROVIDER, on: yes('False to stop using it.') }, ['provider', 'on'], (a) => ({ op: 'set_provider', provider: name(a.provider), disabled: !flag(a.on) })),
  gateway_set_combo: change('Create a combo, or replace one: the model name tools use, the providers it tries and in what way.', {
    name: str('Combo name, used as the model name.'), strategy: { type: 'string', enum: [...strategies], description: 'Default fallback. Fusion needs at least three steps, the last one judges.' },
    steps: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: { provider: PROVIDER, model: str('The model id at that provider.') }, required: ['provider', 'model'] }, description: 'In order.' },
    token_saver: yes('Shorten long tool output. It changes what the model reads. Default off.'),
  }, ['name', 'steps'], (a) => {
    const strategy = a.strategy ?? 'fallback'
    if (!(strategies as readonly unknown[]).includes(strategy) || !Array.isArray(a.steps) || !a.steps.length || a.steps.length > 20 || (strategy === 'fusion' && a.steps.length < 3)) throw bad('wrong_strategy_or_number_of_steps')
    const steps = a.steps.map((x: any) => { only(x ?? {}, ['provider', 'model']); return { provider: name(x?.provider), model: word(x?.model, 200) } })
    return { op: 'set_combo', name: name(a.name), strategy: strategy as string, steps, compact: given(a.token_saver, flag) ?? false }
  }),
  gateway_remove_combo: change('Remove a combo made in Orbit, or undo what Orbit changed about one of the config file.', { name: str('Combo name.') }, ['name'], (a) => ({ op: 'remove_combo', name: name(a.name) })),
  gateway_create_agent_key: change('Make a new agent key for a tool. The key is made in the owner\'s browser and shown only to them; you never see it.', { name: str('Which tool it is for, such as "laptop".') }, ['name'], (a) => ({ op: 'create_agent_key', name: name(a.name) })),
  gateway_set_agent_key: change('Set the daily budget, the request limit or the switch of an agent key.', {
    name: AGENT, on: yes('False to stop the key.'), daily_budget_usd: { type: 'number', minimum: 0, description: '0 for none. A budget needs a price for every model the key reaches.' }, requests_per_minute: { type: 'integer', minimum: 0, description: '0 for no limit.' },
  }, ['name'], (a) => {
    if (a.on === undefined && a.daily_budget_usd === undefined && a.requests_per_minute === undefined) throw bad('nothing_to_set')
    return { op: 'set_agent_key', name: name(a.name), disabled: given(a.on, (v) => !flag(v)), daily_budget_usd: given(a.daily_budget_usd, (v) => amount(v)), requests_per_minute: given(a.requests_per_minute, (v) => amount(v, true)) }
  }),
  gateway_revoke_agent_key: change('Take away an agent key that was made in Orbit. The tool using it stops working.', { name: AGENT }, ['name'], (a) => ({ op: 'revoke_agent_key', name: name(a.name) })),
}

export const requestReads: Read[] = [{ path: /^requests$/, run: async (reg) => ({ requests: await waiting(reg) }) }]

/** A no needs no passkey. */
export const requestWrites: Write[] = [
  { method: 'POST', path: /^requests\/dismiss$/, own: true, run: async (reg, _, req) => {
    const { ids } = await body(req, 4096)
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_WAITING * 2 || ids.some((i) => typeof i !== 'string' || !/^[\w-]{12}$/.test(i))) throw bad()
    await reg.db.prepare("UPDATE gateway_requests SET state = 'dismissed' WHERE state = 'waiting' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(ids)).run()
    await record(reg.db, reg.now(), 'owner', 'gateway.request_dismissed', ids.join(' ').slice(0, 500))
    return json({ ok: true })
  } },
]
