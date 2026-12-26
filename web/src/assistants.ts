import type { Computer } from './types'

/** How many days Orbit Link reports. */
export const DAYS = 90

export type Sum = { sessions: number; tokens: number; input: number; cacheRead: number; cacheWrite: number; output: number; cost: number; unpriced: number; savings: number }

const empty = (): Sum => ({ sessions: 0, tokens: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, unpriced: 0, savings: 0 })

/** Adds up what every computer reported, for the last 90 days up to `now` (UTC days). */
export function sum(computers: Computer[], now: number) {
  const days = Array.from({ length: DAYS }, (_, i) => ({ day: new Date((now - (DAYS - 1 - i) * 86400) * 1000).toISOString().slice(0, 10), cost: {} as Record<string, number> }))
  const byDay = new Map(days.map((d) => [d.day, d]))
  const tools = new Map<string, Sum>()
  const of = (tool: string) => tools.get(tool) ?? tools.set(tool, empty()).get(tool)!
  const total = empty()
  const byType = [0, 0, 0, 0]
  const balances = new Map<string, Computer['balances'][number]>()
  // Oldest report first, so that the newest balance wins.
  for (const c of [...computers].sort((a, b) => a.at - b.at)) {
    for (const r of c.rows) {
      const day = byDay.get(r.day)
      // A computer that has slept for a while still holds days that left the window.
      if (!day) continue
      day.cost[r.tool] = (day.cost[r.tool] ?? 0) + r.cost
      for (const s of [of(r.tool), total]) {
        s.input += r.input
        s.cacheRead += r.cache_read
        s.cacheWrite += r.cache_write
        s.output += r.output
        s.tokens += r.input + r.cache_read + r.cache_write + r.output
        s.cost += r.cost
        s.unpriced += r.unpriced
        s.savings += r.savings
      }
      byType[0] += r.cost_input
      byType[1] += r.cost_cache_read
      byType[2] += r.cost_cache_write
      byType[3] += r.cost_output
    }
    for (const x of c.tools) {
      if (!x.sessions) continue
      of(x.tool).sessions += x.sessions
      total.sessions += x.sessions
    }
    for (const b of c.balances) balances.set(`${b.name}|${b.currency}`, b)
  }
  return {
    days, total, byType,
    tools: [...tools].map(([tool, s]) => ({ tool, ...s })).sort((a, b) => b.cost - a.cost || b.tokens - a.tokens),
    balances: [...balances.values()],
    problems: computers.flatMap((c) => c.problems.map((p) => ({ computer: c.name, ...p }))),
  }
}
