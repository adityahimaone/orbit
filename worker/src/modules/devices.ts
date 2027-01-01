// Tailnet devices. The data is PUSHED by the agent on the VPS (see src/agent.ts); the
// Worker never connects to the VPS or the tailnet. Two sources stay separate so one can
// fail without hiding the other.
import { clipReads, clipWrites } from '../clips.ts'
import { list } from '../env.ts'
import { type Battery, type Care, type Gpu, measured } from '../metrics.ts'
import { netView, type Spec } from '../net.ts'
import { terminalTargets, terminalWrites } from '../terminal.ts'
import { powerReads, powerTargets, powerWrites } from '../power.ts'
import { ORBIT, type Piece, SELF_DEVICE } from '../topology.ts'
import { status } from '../../../web/src/format.ts'
import type { Item, Module, Registry, Settled, State, Write } from '../registry.ts'
import { choice } from '../settings.ts'
import { body, HttpError, json } from '../util.ts'

const disk = choice('modules.devices.disk', { options: [70, 80, 85, 90, 95], default: 90, unit: 'percent' })

export type Node = {
  name: string
  /** The computer's own name, when the tailnet calls it something else. */
  host?: string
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
  spec?: Spec
  relay?: string
  exit?: boolean
  cpu_pct?: number
  uptime?: number
  gpu?: Gpu
  battery?: Battery
  temp_c?: number
  fan_rpm?: number
  mem_pressure?: Care['mem_pressure']
  reclaimable_bytes?: number
  /** When orbit-link measured the numbers. Without it they came from Tailmon, or there are none. */
  measured_at?: number
}

/** What attention reads of a device: whether it is online, its key and its disk. */
const signature = (p: unknown) => JSON.stringify((p as Node[]).map((n) => [n.name, n.host, n.online, n.key_expiry, n.disk_pct === null ? null : Math.round(n.disk_pct)]))

// Tailmon is optional: it only shows up once the agent has sent it at least once.
const sources = [
  { name: 'tailscale', interval: 60, staleAfter: 180, signature },
  { name: 'tailmon', interval: 60, staleAfter: 300, optional: true, signature },
]

/** The sources and Orbit's own readings. Enough to judge the devices, without what only the page shows. */
async function core(reg: Registry) {
  const states: State[] = []
  const byName = new Map<string, Node>()
  // Other names a device answers to. One that two devices share names neither.
  const alias = new Map<string, Node | null>()
  const find = (name: string) => byName.get(name.toLowerCase()) ?? alias.get(name.toLowerCase()) ?? undefined
  for (const s of sources) { // tailscale first, then tailmon
    const state = await reg.state(s)
    if (s.optional && !state.tried_at) continue
    const { payload, ...meta } = state
    states.push(meta)
    for (const raw of (payload as Node[] | undefined) ?? []) {
      // Old metrics must not look current.
      const n: Node = { ...raw, lat: null, lon: null, ...(state.state === 'live' ? {} : { online: null, load_avg: null, mem_pct: null, disk_pct: null }) }
      const key = n.name.toLowerCase()
      const have = find(key)
      if (!have) {
        byName.set(key, n)
        const other = n.host?.toLowerCase()
        if (other) alias.set(other, alias.has(other) ? null : n)
        continue
      }
      if (n.spec) have.spec = { ...have.spec, ...n.spec }
      have.relay ??= n.relay
      have.exit ||= n.exit
      Object.assign(have, { load_avg: n.load_avg, mem_pct: n.mem_pct, disk_pct: n.disk_pct, online: have.online ?? n.online })
    }
  }
  // Orbit's own readings win over Tailmon's, which is only kept for who still runs it.
  for (const [name, r] of await measured(reg)) {
    const n = find(name)
    if (!n) continue
    if (r.disk_pct !== undefined) n.disk_pct = r.disk_pct
    if (r.mem_pct !== undefined) n.mem_pct = r.mem_pct
    if (r.load !== undefined) n.load_avg = r.load
    if (r.mem_total || r.disk_total) n.spec = { ...n.spec, ...(r.mem_total ? { mem_total: r.mem_total } : {}), ...(r.disk_total ? { disk_total: r.disk_total } : {}) }
    Object.assign(n, { cpu_pct: r.cpu_pct, uptime: r.uptime, gpu: r.gpu, battery: r.battery, temp_c: r.temp_c, fan_rpm: r.fan_rpm, mem_pressure: r.mem_pressure, reclaimable_bytes: r.reclaimable_bytes, measured_at: r.at })
  }
  return { byName, find, states, disk_limit: await reg.setting(disk) }
}

const sorted = (byName: Map<string, Node>) => [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, n]) => n)

/** What attention, the chart samples, the map and the desktop app look at. */
export async function glance(reg: Registry) {
  const c = await core(reg)
  return { nodes: sorted(c.byName), sources: c.states, disk_limit: c.disk_limit }
}

async function view(reg: Registry) {
  const { byName, find, states, disk_limit } = await core(reg)
  // A computer's own word about its hardware wins over what was probed from outside.
  const own = await reg.db.prepare('SELECT name, data FROM device_specs').all<{ name: string; data: string }>()
  for (const s of own.results) {
    const n = find(s.name)
    if (n) n.spec = { ...n.spec, ...JSON.parse(s.data) }
  }
  const { results } = await reg.db.prepare('SELECT name, lat, lon FROM places').all<{ name: string; lat: number; lon: number }>()
  // Under its own name last, so that it wins over one saved before the device had this name.
  const places = new Map(results.map((p) => [p.name, p]))
  for (const [name, n] of byName) {
    const p = places.get(name) ?? places.get(n.host?.toLowerCase() ?? '')
    if (p) Object.assign(n, { lat: p.lat, lon: p.lon })
  }
  return { nodes: sorted(byName), sources: states, disk_limit, power: await powerTargets(reg), terminals: await terminalTargets(reg) }
}

async function attention(reg: Registry) {
  const v = await glance(reg)
  const out: Item[] = []
  const add = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail?: string) => out.push({ key, module: 'devices', severity, code, params, detail })
  for (const s of v.sources) {
    if (s.state === 'stale' || (s.state === 'never' && s.error)) add(`devices:source:${s.source}`, 'warn', s.error ? 'source_failed' : 'agent_silent', { source: s.source }, s.error)
  }
  const important = new Set(list(reg.env.ORBIT_IMPORTANT_NODES).map((n) => n.toLowerCase()))
  for (const n of v.nodes) {
    const expiry = Date.parse(n.key_expiry ?? '')
    if (expiry && expiry / 1000 - reg.now() < 14 * 86400) add(`devices:key:${n.name}`, 'warn', 'key_expiry', { name: n.name, at: n.key_expiry! })
    if ((important.has(n.name.toLowerCase()) || important.has(n.host?.toLowerCase() ?? '')) && n.online === false) add(`devices:node:${n.name}`, 'danger', 'node_down', { name: n.name, seen: n.last_seen ?? '' })
    else if (n.disk_pct !== null && n.disk_pct >= v.disk_limit) add(`devices:disk:${n.name}`, 'danger', 'disk_high', { name: n.name, pct: Math.round(n.disk_pct) })
  }
  return out
}

/** For alerts: an item also leaves the list when the agent goes silent, which fixes nothing. */
async function settled(reg: Registry, key: string): Promise<Settled> {
  const v = await glance(reg)
  const [, kind, name] = /^devices:(source|key|node|disk):(.+)$/.exec(key) ?? []
  const live = (id: string) => v.sources.some((s) => s.source === id && s.state === 'live')
  if (kind === 'source') return live(name) ? 'ok' : 'unknown'
  const n = v.nodes.find((x) => x.name === name)
  if (!n) return live('tailscale') ? 'gone' : 'unknown'
  if (kind === 'node') return n.online === true ? 'ok' : 'unknown'
  if (kind === 'disk') return n.disk_pct !== null && n.disk_pct < v.disk_limit ? 'ok' : 'unknown'
  return live('tailscale') ? 'ok' : 'unknown'
}

/** Feeds the Hub charts. Stale metrics are already null in the view. */
async function samples(reg: Registry) {
  const out: Record<string, number> = {}
  let online = 0
  let known = false
  for (const n of (await glance(reg)).nodes) {
    if (n.online !== null) { known = true; if (n.online) online++ }
    if (n.disk_pct !== null) out[`disk:${n.name}`] = n.disk_pct
    if (n.mem_pct !== null) out[`mem:${n.name}`] = n.mem_pct
    if (n.cpu_pct !== undefined) out[`cpu:${n.name}`] = n.cpu_pct
  }
  if (known) out['devices.online'] = online
  return out
}

/** Devices, and the computers with Orbit Link among them. Both send what they know to Orbit. */
async function topologyPiece(reg: Registry): Promise<Piece> {
  const v = await glance(reg)
  const seen = v.sources.find((s) => s.source === 'tailscale')
  const computers = (await reg.db.prepare('SELECT id, name, host, seen_at FROM machines WHERE enabled = 1').all<{ id: string; name: string; host: string; seen_at: number }>()).results
  const nodes: NonNullable<Piece['nodes']> = v.nodes.map((n) => ({
    id: `device:${n.name.toLowerCase()}`, kind: 'device', name: n.name, icon: n.os.toLowerCase() === 'macos' ? 'apple' : n.os.toLowerCase(),
    mark: ((s) => (s === 'danger' || s === 'ok' || s === 'off' ? s : 'unknown'))(status(n, v.disk_limit)),
    at: seen?.ok_at ?? 0, stale: seen?.state === 'stale',
    href: `/devices?n=${encodeURIComponent(n.name)}`, aliases: [],
  }))
  const edges: NonNullable<Piece['edges']> = []
  for (const c of computers) {
    const names = [c.host, c.name, c.id].filter(Boolean).map((x) => x.toLowerCase())
    const at = v.nodes.findIndex((n) => [n.name, n.host].some((x) => x && names.includes(x.toLowerCase())))
    // A computer the tailnet does not list still stands on the map, with nothing said about its health.
    if (at < 0) nodes.push({ id: `device:${c.id}`, kind: 'device', name: c.name, mark: 'unknown', at: c.seen_at, href: '/tools/computers', aliases: [] })
    const node = at < 0 ? nodes[nodes.length - 1] : nodes[at]
    node.aliases!.push(`machine:${c.id}`)
    edges.push({ from: node.id, to: ORBIT, kind: 'syncs' })
  }
  // The device the VPS agent runs on reports the others and its own services.
  const self = v.nodes.find((n) => n.self)
  if (self) {
    const id = `device:${self.name.toLowerCase()}`
    edges.push({ from: 'module:devices', to: id, kind: 'depends' }, { from: id, to: ORBIT, kind: 'syncs' })
    nodes.find((n) => n.id === id)?.aliases!.push(SELF_DEVICE)
  }
  return { nodes, edges }
}

const writes: Write[] = [
  ...powerWrites,
  ...terminalWrites,
  ...clipWrites,
  { method: 'PUT', path: /^places\/([^/]+)$/, run: async (reg, [raw], req) => {
    const name = decodeURIComponent(raw).toLowerCase()
    const { lat, lon } = await body(req)
    if (typeof lat !== 'number' || typeof lon !== 'number' || Math.abs(lat) > 90 || Math.abs(lon) > 180 || name.length > 100) throw new HttpError(400, 'invalid_location')
    await reg.db.prepare('INSERT INTO places VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET lat=excluded.lat, lon=excluded.lon').bind(name, lat, lon).run()
    return json({ ok: true })
  } },
  { method: 'DELETE', path: /^places\/([^/]+)$/, run: async (reg, [raw]) => {
    const name = decodeURIComponent(raw).toLowerCase()
    const own = (await glance(reg)).nodes.find((n) => n.name.toLowerCase() === name)?.host?.toLowerCase() ?? name
    await reg.db.prepare('DELETE FROM places WHERE name IN (?, ?)').bind(name, own).run()
    return json({ ok: true })
  } },
]

export const devices: Module = {
  id: 'devices',
  sources: () => sources,
  read: view,
  reads: [{ path: /^net\/([^/]+)$/, run: (reg, [name], query) => netView(reg, decodeURIComponent(name).toLowerCase(), query.get('range') ?? '1h') }, ...powerReads, ...clipReads],
  writes,
  attention,
  settled,
  alerts: true,
  settings: [disk],
  samples,
  topology: topologyPiece,
}
