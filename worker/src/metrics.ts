// How busy and full each device is, as said by orbit-link: about its own computer, and about
// the Linux servers it looks at over ssh. No other app is needed for this.
import { host } from './net.ts'
import type { Registry } from './registry.ts'

export type Gpu = { util_pct: number; temp_c: number; mem_used: number; mem_total: number }
export type Battery = { pct: number; charging: boolean }
/** What only Orbit Desktop reads on a Mac, sent along by orbit-link. */
export type Care = { temp_c?: number; fan_rpm?: number; mem_pressure?: 'normal' | 'warning' | 'critical'; reclaimable_bytes?: number }
export type Reading = Care & { host: string; cpu_pct?: number; mem_pct?: number; disk_pct?: number; load?: string; uptime?: number; mem_total?: number; disk_total?: number; gpu?: Gpu; battery?: Battery }

const MAX = 13
/** A computer that stops sending must not keep looking measured. */
const FRESH = 180

const num = (v: unknown, max = Number.MAX_SAFE_INTEGER) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined)
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

/** Only known fields within their ranges. The first reading is the computer itself. */
export function readings(v: unknown): Reading[] | null {
  if (!Array.isArray(v) || !v.length || v.length > MAX) return null
  const out: Reading[] = []
  for (const r of v) {
    const name = host(r?.host)
    if (!name) return null
    const g = r.gpu, b = r.battery
    const gpu = g && num(g.util_pct, 100) !== undefined && num(g.temp_c, 150) !== undefined && num(g.mem_used) !== undefined && num(g.mem_total) !== undefined ? { util_pct: g.util_pct, temp_c: g.temp_c, mem_used: g.mem_used, mem_total: g.mem_total } : undefined
    const battery = b && num(b.pct, 100) !== undefined ? { pct: b.pct, charging: b.charging === true } : undefined
    out.push(clean({
      host: name, cpu_pct: num(r.cpu_pct, 100), mem_pct: num(r.mem_pct, 100), disk_pct: num(r.disk_pct, 100),
      load: typeof r.load === 'string' && /^\d{1,4}(\.\d{1,2})?$/.test(r.load) ? r.load : undefined,
      uptime: num(r.uptime), mem_total: num(r.mem_total), disk_total: num(r.disk_total), gpu, battery,
      temp_c: num(r.temp_c, 150), fan_rpm: num(r.fan_rpm, 20_000), reclaimable_bytes: num(r.reclaimable_bytes),
      mem_pressure: ['normal', 'warning', 'critical'].includes(r.mem_pressure) ? r.mem_pressure : undefined,
    }))
  }
  return out
}

export const saveMetrics = (reg: { db: D1Database; now: number }, machine: string, list: Reading[]) =>
  reg.db.prepare('INSERT INTO device_metrics VALUES (?,?,?) ON CONFLICT(machine) DO UPDATE SET data = excluded.data, at = excluded.at').bind(machine, JSON.stringify(list), reg.now).run()

export type Measured = Reading & { at: number }

/** Fresh readings by device name, lower case. A computer is also known by its name in Orbit. */
export async function measured(reg: Registry): Promise<Map<string, Measured>> {
  const { results } = await reg.db.prepare('SELECT m.name, d.data, d.at FROM device_metrics d JOIN machines m ON m.id = d.machine WHERE m.enabled = 1 AND d.at > ? ORDER BY d.at')
    .bind(reg.now() - FRESH).all<{ name: string; data: string; at: number }>()
  const out = new Map<string, Measured>()
  const own = new Set<string>()
  for (const row of results) {
    ;(JSON.parse(row.data) as Reading[]).forEach((r, i) => {
      // What a computer says about itself wins over another one's look at it over ssh.
      if (i > 0 && own.has(r.host)) return
      for (const key of i === 0 ? [r.host, row.name.toLowerCase()] : [r.host]) {
        if (i === 0) own.add(key)
        out.set(key, { ...r, at: row.at })
      }
    })
  }
  return out
}
