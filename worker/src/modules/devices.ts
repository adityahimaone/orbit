// Tailnet devices. The data is PUSHED by the agent on the VPS (see src/agent.ts); the
// Worker never connects to the VPS or the tailnet. Two sources stay separate so one can
// fail without hiding the other.
import { list } from '../env.ts'
import type { Item, Module, Registry, State, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'

export type Node = {
  name: string
  os: string
  online: boolean | null
  last_seen?: string
  key_expiry?: string
  load_avg: string | null
  mem_pct: number | null
  disk_pct: number | null
  lat: number | null
  lon: number | null
  self: boolean
}

// Tailmon is optional: it only shows up once the agent has sent it at least once.
const sources = [
  { name: 'tailscale', interval: 60, staleAfter: 180 },
  { name: 'tailmon', interval: 60, staleAfter: 300, optional: true },
]

async function view(reg: Registry) {
  const states: State[] = []
  const byName = new Map<string, Node>()
  for (const s of sources) { // tailscale first, then tailmon
    const state = await reg.state(s)
    if (s.optional && !state.tried_at) continue
    const { payload, ...meta } = state
    states.push(meta)
    for (const raw of (payload as Node[] | undefined) ?? []) {
      // Old metrics must not look current.
      const n: Node = { ...raw, lat: null, lon: null, ...(state.state === 'live' ? {} : { online: null, load_avg: null, mem_pct: null, disk_pct: null }) }
      const key = n.name.toLowerCase()
      const have = byName.get(key)
      if (!have) { byName.set(key, n); continue }
      Object.assign(have, { load_avg: n.load_avg, mem_pct: n.mem_pct, disk_pct: n.disk_pct, online: have.online ?? n.online })
    }
  }
  const { results } = await reg.db.prepare('SELECT name, lat, lon FROM places').all<{ name: string; lat: number; lon: number }>()
  for (const p of results) Object.assign(byName.get(p.name) ?? {}, { lat: p.lat, lon: p.lon })
  const nodes = [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, n]) => n)
  return { nodes, sources: states }
}

async function attention(reg: Registry) {
  const v = await view(reg)
  const out: Item[] = []
  const add = (key: string, severity: Item['severity'], title: string, detail: string) => out.push({ key, module: 'devices', severity, title, detail })
  for (const s of v.sources) {
    if (s.state === 'stale' || (s.state === 'never' && s.error)) add(`devices:source:${s.source}`, 'warn', `Sumber ${s.source} tidak memberi data baru`, s.error ?? 'Agent di VPS tidak mengirim data')
  }
  const important = new Set(list(reg.env.ORBIT_IMPORTANT_NODES).map((n) => n.toLowerCase()))
  for (const n of v.nodes) {
    const expiry = Date.parse(n.key_expiry ?? '')
    if (expiry && expiry / 1000 - reg.now() < 14 * 86400) add(`devices:key:${n.name}`, 'warn', `Kunci Tailscale ${n.name} hampir habis`, `Kedaluwarsa ${n.key_expiry}`)
    if (important.has(n.name.toLowerCase()) && n.online === false) add(`devices:node:${n.name}`, 'danger', `${n.name} mati`, `Terakhir terlihat ${n.last_seen ?? '—'}`)
    else if (n.disk_pct !== null && n.disk_pct >= 90) add(`devices:disk:${n.name}`, 'danger', `Disk ${n.name} ${n.disk_pct.toFixed(0)}%`, 'Di atas ambang 90%')
  }
  return out
}

/** Feeds the Hub charts. Stale metrics are already null in the view. */
async function samples(reg: Registry) {
  const out: Record<string, number> = {}
  let online = 0
  let known = false
  for (const n of (await view(reg)).nodes) {
    if (n.online !== null) { known = true; if (n.online) online++ }
    if (n.disk_pct !== null) out[`disk:${n.name}`] = n.disk_pct
    if (n.mem_pct !== null) out[`mem:${n.name}`] = n.mem_pct
  }
  if (known) out['devices.online'] = online
  return out
}

const writes: Write[] = [
  { method: 'PUT', path: /^places\/([^/]+)$/, run: async (reg, [raw], req) => {
    const name = decodeURIComponent(raw).toLowerCase()
    const { lat, lon } = await body(req)
    if (typeof lat !== 'number' || typeof lon !== 'number' || Math.abs(lat) > 90 || Math.abs(lon) > 180 || name.length > 100) throw new HttpError(400, 'lokasi tidak valid')
    await reg.db.prepare('INSERT INTO places VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET lat=excluded.lat, lon=excluded.lon').bind(name, lat, lon).run()
    return json({ ok: true })
  } },
  { method: 'DELETE', path: /^places\/([^/]+)$/, run: async (reg, [raw]) => {
    await reg.db.prepare('DELETE FROM places WHERE name = ?').bind(decodeURIComponent(raw).toLowerCase()).run()
    return json({ ok: true })
  } },
]

export const devices: Module = {
  id: 'devices',
  sources: () => sources,
  read: view,
  writes,
  attention,
  samples,
}
