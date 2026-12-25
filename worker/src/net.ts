// The connection chart: what the VPS agent's pings found. It says how the VPS reaches a
// device, not how your phone does.
import { HttpError } from './util.ts'
import type { Registry } from './registry.ts'

export type Spec = { cpu?: string; cores?: number; mem_total?: number; disk_total?: number; os?: string; gpu?: string }
/** `ms` has -1 where there was no answer. */
export type Pings = Record<string, { ms: number[]; via: string }>
export type Hour = Record<string, { min: number; med: number; p95: number; lost: number; n: number }>

const MINUTES = 48 * 3600
const HOURS = 90 * 86400
const VIA = new Set(['direct', 'derp', 'peer'])
const WATCH = 60

const clip = (v: unknown, max = 120) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined)
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined)

/** Only known fields, so nothing else reaches the database. */
export function spec(v: any): Spec | undefined {
  if (!v || typeof v !== 'object') return undefined
  const out: Spec = { cpu: clip(v.cpu), cores: count(v.cores), mem_total: count(v.mem_total), disk_total: count(v.disk_total), os: clip(v.os), gpu: clip(v.gpu) }
  const known = Object.entries(out).filter(([, x]) => x !== undefined)
  return known.length ? Object.fromEntries(known) : undefined
}

/** The host name as the tailnet would show it. */
export const host = (v: unknown) => clip(v, 100)?.toLowerCase().replace(/\.(local|lan|home)$/, '')

export function parseNet(v: any): { at: number; nodes: Pings } {
  const bad = new HttpError(400, 'bad_snapshot')
  const names = Object.keys(v?.nodes ?? {})
  if (!count(v?.at) || !names.length || names.length > 50) throw bad
  const nodes: Pings = {}
  for (const name of names) {
    const t = v.nodes[name]
    if (name.length > 100 || !Array.isArray(t?.ms) || t.ms.length > 120 || !t.ms.every((m: unknown) => Number.isInteger(m) && (m as number) >= -1 && (m as number) <= 60_000)) throw bad
    nodes[name] = { ms: t.ms, via: VIA.has(t.via) ? t.via : '' }
  }
  return { at: v.at, nodes }
}

export function summarize(rows: Pings[]): Hour {
  const all: Record<string, number[]> = {}
  for (const row of rows) for (const [name, t] of Object.entries(row)) (all[name] ??= []).push(...t.ms)
  return Object.fromEntries(Object.entries(all).map(([name, ms]) => {
    const heard = ms.filter((m) => m >= 0).sort((a, b) => a - b)
    const at = (q: number) => heard[Math.min(heard.length - 1, Math.floor(q * heard.length))] ?? -1
    return [name, { min: at(0), med: at(0.5), p95: at(0.95), lost: ms.length - heard.length, n: ms.length }]
  }))
}

/** Adds one push to its minute, and turns minutes older than two days into hours. */
export async function saveNet(reg: Registry, net: ReturnType<typeof parseNet>) {
  const now = reg.now()
  const at = Math.floor(Math.min(net.at, now) / 60) * 60
  if (at < now - 3600) return
  const have = await reg.db.prepare('SELECT data FROM net_minutes WHERE at = ?').bind(at).first<{ data: string }>()
  const data: Pings = have ? JSON.parse(have.data) : {}
  for (const [name, t] of Object.entries(net.nodes)) data[name] = { ms: [...(data[name]?.ms ?? []), ...t.ms].slice(-24), via: t.via || data[name]?.via || '' }
  await reg.db.prepare('INSERT INTO net_minutes VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = excluded.data').bind(at, JSON.stringify(data)).run()
  await rollUp(reg, now)
}

/** At most a few hours at a time, so a long pause can not make one push slow. */
async function rollUp(reg: Registry, now: number) {
  const before = Math.floor((now - MINUTES) / 3600) * 3600
  const oldest = await reg.db.prepare('SELECT at FROM net_minutes ORDER BY at LIMIT 1').first<{ at: number }>()
  if (!oldest || oldest.at >= before) return
  const from = Math.floor(oldest.at / 3600) * 3600
  const to = Math.min(before, from + 3 * 3600)
  const { results } = await reg.db.prepare('SELECT at, data FROM net_minutes WHERE at >= ? AND at < ?').bind(from, to).all<{ at: number; data: string }>()
  const hours = new Map<number, Pings[]>()
  for (const r of results) {
    const hour = Math.floor(r.at / 3600) * 3600
    hours.set(hour, [...(hours.get(hour) ?? []), JSON.parse(r.data)])
  }
  await reg.db.batch([
    ...[...hours].map(([hour, rows]) => reg.db.prepare('INSERT INTO net_hours VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = excluded.data').bind(hour, JSON.stringify(summarize(rows)))),
    reg.db.prepare('DELETE FROM net_minutes WHERE at < ?').bind(to),
    reg.db.prepare('DELETE FROM net_hours WHERE at < ?').bind(now - HOURS),
  ])
}

/** Somebody is looking, so the agent sends more often for a while. Written at most every half minute. */
export const watch = (reg: Registry) => reg.db.prepare("INSERT INTO meta VALUES ('watch', ?1) ON CONFLICT(key) DO UPDATE SET value = ?1 WHERE meta.value < ?1 - 30").bind(reg.now()).run()

export async function watched(reg: Registry) {
  const row = await reg.db.prepare("SELECT value FROM meta WHERE key = 'watch'").first<{ value: number }>()
  return !!row && Number(row.value) > reg.now() - WATCH
}

const RANGES = { '1h': 3600, '6h': 6 * 3600, '48h': MINUTES, '90d': HOURS } as const

/** One device. Points are [time, median, 95th percentile, lost, sent]. */
export async function netView(reg: Registry, name: string, range: string) {
  const span = RANGES[range as keyof typeof RANGES]
  if (!span) throw new HttpError(400, 'bad_range')
  await watch(reg)
  const now = reg.now()
  const table = range === '90d' ? 'net_hours' : 'net_minutes'
  const { results } = await reg.db.prepare(`SELECT at, data FROM ${table} WHERE at >= ? ORDER BY at`).bind(now - span).all<{ at: number; data: string }>()
  const live = range === '1h'
  const points: number[][] = []
  let via = ''
  for (const r of results) {
    const data = JSON.parse(r.data)
    const key = Object.keys(data).find((k) => k.toLowerCase() === name)
    if (!key) continue
    via = data[key].via ?? via
    if (table === 'net_hours') { const h = data[key]; points.push([r.at, h.med, h.p95, h.lost, h.n]); continue }
    const ms: number[] = data[key].ms
    // The last hour shows every ping; longer ranges one point a minute.
    if (live) ms.forEach((m, i) => points.push([r.at + Math.floor((i * 60) / Math.max(ms.length, 12)), m, m, m < 0 ? 1 : 0, 1]))
    else { const s = summarize([{ x: { ms, via: '' } }]).x; points.push([r.at, s.med, s.p95, s.lost, s.n]) }
  }
  return { range, via, points, now }
}
