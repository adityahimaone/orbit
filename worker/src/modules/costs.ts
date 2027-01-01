// What the owner pays: subscriptions from the Renewal dates, and AI usage that the VPS agent
// reads from 9Router and Orbit Link counts on the owner's computers. The Worker asks no AI
// provider about anything.
import type { Module, Registry } from '../registry.ts'
import { money } from '../money.ts'
import { HttpError } from '../util.ts'
import { parse, today } from './renewal.ts'
import { usageHosts } from './assistants.ts'

export const SOURCE = 'ai-usage'

export type AIUsage = {
  days: { day: string; requests: number; tokens: number; cost: number }[]
  models: { model: string; provider: string; requests: number; input: number; output: number; cost: number }[]
}

/** Rebuilds the agent's report from known fields only, so nothing else reaches the database. */
export function report(v: { days?: unknown; models?: unknown }): AIUsage {
  const bad = () => new HttpError(400, 'bad_snapshot')
  const num = (n: unknown) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw bad(); return n }
  const count = (n: unknown) => Math.floor(num(n))
  const str = (s: unknown) => { if (typeof s !== 'string' || s.length > 80) throw bad(); return s }
  const list = (l: unknown, max: number) => { if (!Array.isArray(l) || l.length > max) throw bad(); return l as any[] }
  return {
    days: list(v.days, 31).map((d) => {
      if (parse(str(d?.day)) === null) throw bad()
      return { day: d.day, requests: count(d.requests), tokens: count(d.tokens), cost: num(d.cost) }
    }),
    // Go sends no list at all when nothing was used.
    models: list(v.models ?? [], 20).map((m) => ({ model: str(m?.model), provider: str(m?.provider), requests: count(m.requests), input: count(m.input), output: count(m.output), cost: num(m.cost) })),
  }
}

type Row = { id: number; name: string; due: string; cycle: 'once' | 'monthly' | 'yearly'; amount: string }
type Totals = Record<string, number>

/**
 * `average` is what one month costs with yearly charges spread out. `next` is what falls due in
 * the next calendar month. Currencies are never converted or added together.
 */
export function totals(rows: Row[], now: number) {
  const first = new Date(`${today(now).slice(0, 7)}-01T00:00:00Z`)
  first.setUTCMonth(first.getUTCMonth() + 1)
  const month = first.toISOString().slice(0, 7)
  const average: Totals = {}, next: Totals = {}
  let unread = 0
  const items = rows.map((r) => {
    const price = money(r.amount)
    // A yearly or one-off date counts when it falls in that month; a monthly one once it has started.
    const due = r.cycle === 'monthly' ? r.due.slice(0, 7) <= month : r.cycle === 'yearly' ? r.due.slice(5, 7) === month.slice(5) && r.due.slice(0, 7) <= month : r.due.slice(0, 7) === month
    const monthly = price && r.cycle !== 'once' ? price.value / (r.cycle === 'yearly' ? 12 : 1) : null
    if (!price) unread++
    else {
      if (monthly !== null) average[price.currency] = (average[price.currency] ?? 0) + monthly
      if (due) next[price.currency] = (next[price.currency] ?? 0) + price.value
    }
    return { id: r.id, name: r.name, cycle: r.cycle, due: r.due, amount: r.amount, currency: price?.currency ?? null, monthly }
  })
  return { month, average, next, unread, items }
}

async function read(reg: Registry) {
  // Switching Renewal off hides its entries here too.
  const rows = (await reg.enabled('renewal'))
    ? (await reg.db.prepare('SELECT id, name, due, cycle, amount FROM renewals ORDER BY name, id').all<Row>()).results
    : []
  const { payload, ...ai } = await reg.state(costs.sources(reg.env)[0])
  return { now: reg.now(), ...totals(rows, reg.now()), ai, usage: (payload ?? null) as AIUsage | null, computers: await usageHosts(reg) }
}

export const costs: Module = {
  id: 'costs',
  // Pushed by the agent every five minutes, and hidden until it has reported once.
  // Attention only asks whether the report is late or failed, never what it says.
  sources: () => [{ name: SOURCE, interval: 300, staleAfter: 1200, optional: true, dormant: true, signature: () => '' }],
  read,
  attention: async (reg) => {
    const s = await reg.state(costs.sources(reg.env)[0])
    if (s.state !== 'stale' && !(s.state === 'never' && s.error)) return []
    return [{ key: 'costs:source', module: 'costs', severity: 'warn', code: 'source_failed', params: { source: SOURCE }, detail: s.error }]
  },
}
