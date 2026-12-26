import { describe, expect, it } from 'vitest'
import { DAYS, sum } from './assistants'
import type { Computer } from './types'

const now = Date.parse('2026-12-26T03:00:00Z') / 1000
const row = (day: string, tool: string, cost: number) => ({ day, tool, model: 'm', input: 1, cache_read: 2, cache_write: 3, output: 4, cost, unpriced: 0, savings: 1, cost_input: cost, cost_cache_read: 0, cost_cache_write: 0, cost_output: 0 })
const computer = (name: string, at: number, total: number, rows: Computer['rows']): Computer => ({ name, at, state: 'live', rows, tools: [{ tool: 'claude', sessions: 2 }, { tool: 'grok', sessions: 0 }], balances: [{ name: 'DeepSeek', currency: 'USD', total }], problems: [] })

describe('assistant usage', () => {
  it('adds computers together, inside the window only', () => {
    const s = sum([computer('pc', now, 3, [row('2026-12-26', 'claude', 2)]), computer('mac', now - 100, 9, [row('2026-12-26', 'claude', 1), row('2026-01-01', 'codex', 50), row('2026-12-25', 'codex', 5)])], now)
    expect(s.days).toHaveLength(DAYS)
    expect(s.days.at(-1)).toEqual({ day: '2026-12-26', cost: { claude: 3 } })
    expect(s.total).toMatchObject({ cost: 8, tokens: 30, sessions: 4, savings: 3 })
    expect(s.tools.map((x) => [x.tool, x.cost, x.sessions])).toEqual([['codex', 5, 0], ['claude', 3, 4]])
    expect(s.byType).toEqual([8, 0, 0, 0])
    expect(s.balances).toEqual([{ name: 'DeepSeek', currency: 'USD', total: 3 }])
  })
})
