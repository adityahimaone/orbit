// What the coding assistants on the owner's computers used. Orbit Link counts it there and sends
// totals only; no prompt, reply, path or project name is part of the report.
import type { Registry } from '../registry.ts'
import { HttpError } from '../util.ts'
import { parse } from './renewal.ts'

/** Orbit Link sends every 30 minutes; a computer that sleeps is simply old. */
const STALE = 3 * 3600

const COUNTS = ['input', 'cache_read', 'cache_write', 'output', 'unpriced'] as const
const MONEY = ['cost', 'savings', 'cost_input', 'cost_cache_read', 'cost_cache_write', 'cost_output'] as const
const CODES = ['t3_missing', 't3_not_running', 't3_failed', 'unreadable', 'access_needed', 'balance_failed', 'too_many']

export type UsageRow = { day: string; tool: string; model: string } & Record<(typeof COUNTS)[number] | (typeof MONEY)[number], number>
export type Usage = {
  rows: UsageRow[]
  tools: { tool: string; sessions: number }[]
  balances: { name: string; currency: string; total: number }[]
  problems: { tool: string; code: string }[]
}

/** Rebuilds the report from known fields only, so nothing else reaches the database. */
export function usageReport(v: any): Usage {
  const bad = () => new HttpError(400, 'bad_snapshot')
  const num = (n: unknown) => { if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw bad(); return n }
  const str = (s: unknown, max = 80) => { if (typeof s !== 'string' || s.length > max) throw bad(); return s }
  const list = (l: unknown, max: number) => { if (!Array.isArray(l) || l.length > max) throw bad(); return l as any[] }
  return {
    rows: list(v?.rows, 1500).map((r) => {
      if (parse(str(r?.day)) === null) throw bad()
      const row = { day: r.day, tool: str(r.tool), model: str(r.model) } as UsageRow
      for (const k of COUNTS) row[k] = Math.floor(num(r[k]))
      for (const k of MONEY) row[k] = Math.round(num(r[k]) * 1e6) / 1e6
      return row
    }),
    tools: list(v.tools, 40).map((t) => ({ tool: str(t?.tool), sessions: Math.floor(num(t.sessions)) })),
    // A balance can be below zero.
    balances: list(v.balances, 5).map((b) => {
      if (typeof b?.total !== 'number' || !Number.isFinite(b.total) || !/^[A-Z]{3}$/.test(str(b.currency))) throw bad()
      return { name: str(b.name, 40), currency: b.currency, total: b.total }
    }),
    problems: list(v.problems, 40).map((p) => {
      if (!CODES.includes(p?.code)) throw bad()
      return { tool: str(p.tool), code: p.code as string }
    }),
  }
}

export async function saveUsage(reg: Registry, tokenId: string, at: number, usage: Usage) {
  // A replayed or older report does not replace a newer one.
  await reg.db.prepare('INSERT INTO ai_hosts (token_id, at, payload) VALUES (?1, ?2, ?3) ON CONFLICT (token_id) DO UPDATE SET at = ?2, payload = ?3 WHERE ?2 >= at')
    .bind(tokenId, at, JSON.stringify(usage)).run()
}

/** One entry per computer that still has its token. */
export async function usageHosts(reg: Registry) {
  const rows = (await reg.db.prepare('SELECT t.label, h.at, h.payload FROM ai_hosts h JOIN agent_tokens t ON t.id = h.token_id WHERE t.revoked_at = 0 ORDER BY t.label').all<{ label: string; at: number; payload: string }>()).results
  return rows.map((r) => ({ name: r.label, at: r.at, state: reg.now() - r.at > STALE ? ('stale' as const) : ('live' as const), ...(JSON.parse(r.payload) as Usage) }))
}
