// orbit-gateway, the owner's own AI model gateway: what it used, what it spent and which of its
// keys are resting. It pushes counts and names only; the Worker never calls it.
import { type GatewayDay, type GatewaySnapshot, reasons } from '../../../web/src/gateway.ts'
import type { Item, Module, Registry } from '../registry.ts'
import { HttpError } from '../util.ts'
import { parse, today } from './renewal.ts'

export const SOURCE = 'gateway'
const SHOWN = 30
const KEPT = 90

const bad = () => new HttpError(400, 'bad_snapshot')
const num = (n: unknown) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw bad(); return n }
const count = (n: unknown) => Math.floor(num(n))
const str = (s: unknown, max = 120) => { if (typeof s !== 'string' || s.length > max) throw bad(); return s }
const list = (l: unknown, max: number) => { if (!Array.isArray(l) || l.length > max) throw bad(); return l as any[] }

/** Rebuilds the report from known fields only, so nothing else reaches the database. */
export function gatewayReport(v: Record<string, unknown>): { at: number; snapshot: GatewaySnapshot; days: GatewayDay[] } {
  const at = count(v.at)
  if (!at) throw bad()
  return {
    at,
    snapshot: {
      version: str(v.version, 40),
      providers: list(v.providers, 100).map((p) => ({ name: str(p?.name), formats: list(p.formats, 5).map((f) => str(f, 20)), keys: count(p.keys), may_train: p.may_train === true, disabled: p.disabled === true })),
      combos: list(v.combos, 100).map((c) => ({ name: str(c?.name), strategy: str(c.strategy, 20), steps: list(c.steps, 20).map((s) => ({ provider: str(s?.provider), model: str(s?.model) })) })),
      agent_keys: list(v.agent_keys, 100).map((k) => ({ name: str(k?.name), daily_budget_usd: num(k.daily_budget_usd), spent_today_usd: num(k.spent_today_usd), disabled: k.disabled === true })),
      cooling: list(v.cooling, 200).map((c) => {
        const until = Math.floor(Date.parse(str(c?.until, 40)) / 1000)
        const reason = reasons.find((r) => r === c.reason)
        if (!until || !reason) throw bad()
        return { provider: str(c.provider), key: str(c.key), model: str(c.model ?? ''), reason, until }
      }),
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
  return { now: reg.now(), source, snapshot: (payload ?? null) as GatewaySnapshot | null, days }
}

async function attention(reg: Registry) {
  const s = await state(reg)
  const item = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail = '') => ({ key: `gateway:${key}`, module: 'gateway', severity, code, params, detail })
  // Old keys and budgets say nothing about now, so only silence is reported then.
  if (s.state === 'stale') return [item('source', 'warn', 'agent_silent', { source: SOURCE }, s.error)]
  if (s.state !== 'live') return []
  const v = s.payload as GatewaySnapshot
  return [
    // A rate limit or a provider fault clears by itself. These two need the owner.
    ...v.cooling.filter((c) => c.until > reg.now() && (c.reason === 'key rejected' || c.reason === 'out of credit'))
      .map((c) => item(`key:${c.provider}:${c.key}`, 'warn', c.reason === 'out of credit' ? 'gateway_credit' : 'gateway_key', { name: c.provider, key: c.key })),
    ...v.agent_keys.filter((k) => !k.disabled && k.daily_budget_usd > 0 && k.spent_today_usd >= k.daily_budget_usd)
      .map((k) => item(`budget:${k.name}`, 'warn', 'gateway_budget', { name: k.name })),
  ]
}

export const gateway: Module = {
  id: 'gateway',
  // Pushed by the gateway every fifteen minutes, and hidden until it has reported once.
  sources: () => [{ name: SOURCE, interval: 900, staleAfter: 2700, optional: true, dormant: true }],
  read,
  attention,
}
