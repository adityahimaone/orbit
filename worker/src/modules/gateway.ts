// orbit-gateway, the owner's own AI model gateway: what it used, what it spent and which of its
// keys are resting. It pushes counts and names only; the Worker never calls it.
import { type GatewayDay, type GatewaySnapshot, type Overrides, reasons } from '../../../web/src/gateway.ts'
import { checkReads, checkWrites } from '../gateway-checks.ts'
import { control, controlReads, controlWrites } from '../gateway-control.ts'
import { requestReads, requestWrites, waiting } from '../gateway-tools.ts'
import type { Item, Module, Registry } from '../registry.ts'
import { HttpError } from '../util.ts'
import { parse, today } from './renewal.ts'

export const SOURCE = 'gateway'
const SHOWN = 60
const KEPT = 90

const bad = () => new HttpError(400, 'bad_snapshot')
const num = (n: unknown) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw bad(); return n }
const count = (n: unknown) => Math.floor(num(n))
const str = (s: unknown, max = 120) => { if (typeof s !== 'string' || s.length > max) throw bad(); return s }
const list = (l: unknown, max: number) => { if (!Array.isArray(l) || l.length > max) throw bad(); return l as any[] }

const map = <T>(v: unknown, max: number, build: (x: any) => T) => {
  if (v === undefined) return undefined
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length > max) throw bad()
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [str(k), build(x)]))
}
const steps = (l: unknown) => list(l, 20).map((s) => ({ provider: str(s?.provider), model: str(s?.model) }))
const endpoints = (v: any) => {
  if (v === undefined || v === null) return undefined
  return Object.fromEntries((['chat', 'messages', 'responses'] as const).filter((f) => v[f] !== undefined).map((f) => [f, str(v[f], 300)]))
}
const optional = <T>(v: unknown, build: (v: unknown) => T) => (v === undefined ? undefined : build(v))
const providerOverride = (p: any) => ({
  disabled: p?.disabled === true,
  // Sealed keys only: they are kept so that the next change can carry them on.
  keys: optional(p?.keys, (l) => list(l, 50).map((k) => ({ label: str(k?.label), sealed: str(k.sealed, 4000), weight: optional(k.weight, count) }))),
  endpoints: endpoints(p?.endpoints), auth: optional(p?.auth, (a) => str(a, 20)), session_header: optional(p?.session_header, (h) => str(h)),
  models: optional(p?.models, (l) => list(l, 200).map((m) => ({ name: str(m?.name), price_in: optional(m.price_in, num), price_out: optional(m.price_out, num), price_cache_read: optional(m.price_cache_read, num), price_cache_write: optional(m.price_cache_write, num), context: optional(m.context, count) }))),
  may_train: optional(p?.may_train, (x) => x === true), balance: optional(p?.balance, (x) => str(x, 20)),
})
const overrides = (v: any): Overrides => ({
  at: optional(v?.at, count),
  providers: map(v?.providers, 100, providerOverride),
  agents: map(v?.agents, 100, (a) => ({ disabled: a?.disabled === true, daily_budget_usd: num(a?.daily_budget_usd), requests_per_minute: count(a.requests_per_minute) })),
  combos: map(v?.combos, 100, (c) => ({ strategy: str(c?.strategy, 20), steps: steps(c.steps), compact: c.compact === undefined ? undefined : c.compact === true })),
  keys: map(v?.keys, 100, (k) => ({ hash: str(k?.hash, 64), combos: k.combos === undefined ? undefined : list(k.combos, 100).map((x) => str(x)), require_no_training: k.require_no_training === true, hint: optional(k.hint, (h) => str(h, 4)), created_at: optional(k.created_at, count) })),
})

/** Rebuilds the report from known fields only, so nothing else reaches the database. */
export function gatewayReport(v: Record<string, unknown>): { at: number; snapshot: GatewaySnapshot; days: GatewayDay[] } {
  const at = count(v.at)
  if (!at) throw bad()
  return {
    at,
    snapshot: {
      version: str(v.version, 40),
      providers: list(v.providers, 100).map((p) => ({ name: str(p?.name), formats: list(p.formats, 5).map((f) => str(f, 20)), keys: count(p.keys), may_train: p.may_train === true, disabled: p.disabled === true,
        models: list(p.models ?? [], 200).map((m) => ({ name: str(m?.name), price_in: optional(m.price_in, num), price_out: optional(m.price_out, num), context: optional(m.context, count) })),
        endpoints: endpoints(p.endpoints), key_labels: optional(p.key_labels, (l) => list(l, 100).map((x) => str(x))), web: p.web === true,
      })),
      recent: list(v.recent ?? [], 100).map((r) => ({
        at: count(r?.at), agent_key: str(r.agent_key), combo: str(r.combo), provider: str(r.provider), key: str(r.key), model: str(r.model), status: count(r.status),
        tokens_in: count(r.tokens_in), tokens_out: count(r.tokens_out), cost_usd: num(r.cost_usd), priced: r.priced === true, ttfb_ms: count(r.ttfb_ms), total_ms: count(r.total_ms), attempts: count(r.attempts),
      })),
      combos: list(v.combos, 100).map((c) => ({ name: str(c?.name), strategy: str(c.strategy, 20), steps: steps(c.steps), compact: c.compact === true })),
      agent_keys: list(v.agent_keys, 100).map((k) => ({ name: str(k?.name), daily_budget_usd: num(k.daily_budget_usd), spent_today_usd: num(k.spent_today_usd), disabled: k.disabled === true, requests_per_minute: count(k.requests_per_minute ?? 0), hint: optional(k.hint, (h) => str(h, 4)), created_at: optional(k.created_at, count),
        places: optional(k.places, (l) => list(l, 250).map((p) => ({ country: str(p?.country, 2), since: count(p.since) }))) })),
      cooling: list(v.cooling, 200).map((c) => {
        const until = Math.floor(Date.parse(str(c?.until, 40)) / 1000)
        const reason = reasons.find((r) => r === c.reason)
        if (!until || !reason) throw bad()
        return { provider: str(c.provider), key: str(c.key), model: str(c.model ?? ''), reason, until }
      }),
      // A gateway before 0.2 sends none of these.
      balances: list(v.balances ?? [], 100).map((b) => {
        if (typeof b?.remaining !== 'number' || !Number.isFinite(b.remaining)) throw bad()
        return { provider: str(b.provider), key: str(b.key), currency: str(b.currency, 5), remaining: b.remaining }
      }),
      gateway_id: str(v.gateway_id ?? '', 64),
      seal_key: optional(v.seal_key, (k) => str(k, 100)),
      key_meta: v.key_meta === true,
      checks: v.checks === true,
      problems: optional(v.problems, (l) => list(l, 200).map((p) => {
        const reason = reasons.find((r) => r === p?.reason)
        if (!reason) throw bad()
        return { provider: str(p.provider), key: str(p.key), reason, since: count(p.since) }
      })),
      down: optional(v.down, (l) => list(l, 100).map((d) => ({ combo: str(d?.combo), since: count(d.since) }))),
      refused: optional(v.refused, (r: any) => ({ count: count(r?.count), since: count(r.since) })),
      default_rpm: optional(v.default_rpm, count),
      overrides: overrides(v.overrides),
    },
    // Go sends null when nothing was used.
    days: list(v.days ?? [], 2000).map((d) => {
      if (parse(str(d?.day, 10)) === null) throw bad()
      return {
        day: d.day, agent_key: str(d.agent_key), provider: str(d.provider), model: str(d.model),
        requests: count(d.requests), errors: count(d.errors), tokens_in: count(d.tokens_in), tokens_out: count(d.tokens_out),
        cache_read: count(d.cache_read), cache_write: count(d.cache_write), cost_usd: num(d.cost_usd), unpriced: count(d.unpriced),
      }
    }),
  }
}

const since = (now: number, days: number) => today(now - (days - 1) * 86400)

/**
 * Only rows that moved are written, since D1 counts each one. A day only grows, so an older
 * report that arrives late changes nothing.
 */
export async function saveDays(reg: Registry, days: GatewayDay[]) {
  const put = reg.db.prepare(`INSERT INTO gateway_days (day, agent_key, provider, model, requests, errors, tokens_in, tokens_out, cache_read, cache_write, cost_usd, unpriced)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (day, agent_key, provider, model) DO UPDATE SET
    requests=excluded.requests, errors=excluded.errors, tokens_in=excluded.tokens_in, tokens_out=excluded.tokens_out,
    cache_read=excluded.cache_read, cache_write=excluded.cache_write, cost_usd=excluded.cost_usd, unpriced=excluded.unpriced
    WHERE excluded.requests >= requests AND (excluded.requests, excluded.errors, excluded.tokens_in, excluded.tokens_out, excluded.cost_usd)
      IS NOT (requests, errors, tokens_in, tokens_out, cost_usd)`)
  await reg.db.batch([
    ...days.map((d) => put.bind(d.day, d.agent_key, d.provider, d.model, d.requests, d.errors, d.tokens_in, d.tokens_out, d.cache_read, d.cache_write, d.cost_usd, d.unpriced)),
    reg.db.prepare('DELETE FROM gateway_days WHERE day < ?').bind(since(reg.now(), KEPT)),
  ])
}

const state = (reg: Registry) => reg.state(gateway.sources(reg.env)[0])

async function read(reg: Registry) {
  const { payload, ...source } = await state(reg)
  const days = (await reg.db.prepare('SELECT * FROM gateway_days WHERE day >= ? ORDER BY day').bind(since(reg.now(), SHOWN)).all<GatewayDay>()).results
  return { now: reg.now(), source, snapshot: (payload ?? null) as GatewaySnapshot | null, days, control: await control(reg) }
}

/** Little enough that it will run out soon. */
const LOW: Record<string, number> = { USD: 1, CNY: 7 }

/** Refused requests in an hour: a tool with an old key, or someone trying. */
const MANY = 30
/** How long a country that is new for a key stays in the bell. */
const NEWS = 2 * 86400

/** This much of a daily budget is worth a word before it is gone. */
const NEAR = 0.8

async function attention(reg: Registry) {
  const s = await state(reg)
  const item = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail = '') => ({ key: `gateway:${key}`, module: 'gateway', severity, code, params, detail })
  // What an agent asked for waits whatever the state of the report.
  const asked = await waiting(reg)
  const asks = asked.length ? [item('requests', 'warn', 'gateway_request', { count: asked.length, name: asked[asked.length - 1].agent })] : []
  // Old keys and budgets say nothing about now, so only silence is reported then.
  if (s.state === 'stale') return [...asks, item('source', 'warn', 'agent_silent', { source: SOURCE }, s.error)]
  if (s.state !== 'live') return asks
  const v = s.payload as GatewaySnapshot
  return [
    ...asks,
    ...(v.down ?? []).map((d) => item(`down:${d.combo}`, 'danger', 'gateway_down', { name: d.combo })),
    // A rate limit or a provider fault clears by itself. These two need the owner. A gateway before
    // 0.5 only tells of them while the key rests.
    ...(v.problems ?? v.cooling.filter((c) => c.until > reg.now())).filter((c) => c.reason === 'key rejected' || c.reason === 'out of credit')
      .map((c) => item(`key:${c.provider}:${c.key}`, 'warn', c.reason === 'out of credit' ? 'gateway_credit' : 'gateway_key', { name: c.provider, key: c.key })),
    ...v.agent_keys.filter((k) => !k.disabled && k.daily_budget_usd > 0 && k.spent_today_usd >= k.daily_budget_usd * NEAR)
      .map((k) => item(`budget:${k.name}`, 'warn', k.spent_today_usd >= k.daily_budget_usd ? 'gateway_budget' : 'gateway_budget_near', { name: k.name })),
    ...v.agent_keys.flatMap((k) => (k.places ?? []).slice(1).filter((p) => p.since > reg.now() - NEWS)
      .map((p) => item(`place:${k.name}:${p.country}`, 'warn', 'gateway_place', { name: k.name, country: p.country }))),
    ...((v.refused?.count ?? 0) >= MANY ? [item('refused', 'warn', 'gateway_refused', { name: 'gateway' })] : []),
    ...(v.balances ?? []).filter((b) => b.remaining < (LOW[b.currency] ?? 0))
      .map((b) => item(`balance:${b.provider}:${b.key}:${b.currency}`, 'warn', 'gateway_low', { name: b.provider, key: b.key })),
  ]
}

export const gateway: Module = {
  id: 'gateway',
  // Pushed by the gateway every fifteen minutes, and hidden until it has reported once.
  sources: () => [{ name: SOURCE, interval: 900, staleAfter: 2700, optional: true, dormant: true }],
  read,
  reads: [...controlReads, ...checkReads, ...requestReads],
  writes: [...controlWrites, ...checkWrites, ...requestWrites],
  attention,
}
