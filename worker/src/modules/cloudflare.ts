// Reads zones, Workers, R2 buckets and edge certificate expiry, and checks that each
// proxied hostname answers. Read only.
import { demoMode, type Env, list } from '../env.ts'
import type { Item, Module, Registry, Settled, State } from '../registry.ts'
import { choice } from '../settings.ts'
import { getJSON } from './fetch.ts'
import { CLOUDFLARE, type Piece, sourceNode } from '../topology.ts'

const API = 'https://api.cloudflare.com/client/v4'
// A Free-plan invocation may make 50 subrequests.
const MAX_HOSTS = 30

/** Days left on a certificate, or on Orbit's own token, before it asks for attention. */
const notice = choice('modules.cloudflare.cert', { options: [7, 14, 21, 30], default: 14, unit: 'days' })

export type Account = {
  zones: { id?: string; name: string; status: string }[]
  hostnames: string[]
  workers: { name: string; deployed_at?: string }[]
  buckets: string[]
  certs: { host: string; expires: number }[]
  token_expires_on?: string
}
export type Host = { name: string; status: number; cert_expires: number }

type Envelope<T> = { success: boolean; result: T; result_info?: { total_pages?: number } }

async function get<T>(reg: Registry, path: string) {
  const route = path.split('?')[0]
  let e: Envelope<T>
  try {
    e = await getJSON<Envelope<T>>(reg, API + path, reg.env.ORBIT_CF_TOKEN!)
  } catch (err) {
    throw new Error(`cloudflare ${route}: ${(err as Error).message}`)
  }
  if (!e.success) throw new Error(`cloudflare ${route}: request was not successful`)
  return e
}

async function all<T>(reg: Registry, path: string) {
  const out: T[] = []
  for (let page = 1; page <= 20; page++) {
    const e = await get<T[]>(reg, `${path}?page=${page}&per_page=50`)
    out.push(...e.result)
    if (page >= (e.result_info?.total_pages ?? 1)) break
  }
  return out
}

async function account(reg: Registry) {
  const a: Account = { zones: [], hostnames: [], workers: [], buckets: [], certs: [] }
  for (const z of await all<{ id: string; name: string; status: string }>(reg, '/zones')) {
    a.zones.push({ id: z.id, name: z.name, status: z.status })
    const zone = encodeURIComponent(z.id)
    for (const r of await all<{ name: string; type: string; proxied: boolean }>(reg, `/zones/${zone}/dns_records`)) {
      if (r.proxied && ['A', 'AAAA', 'CNAME'].includes(r.type) && !r.name.includes('*')) a.hostnames.push(r.name)
    }
    // Needs "SSL and Certificates: Read". Without it the expiry stays unknown.
    try {
      const packs = await get<{ certificates?: { hosts?: string[]; expires_on?: string }[] }[]>(reg, `/zones/${zone}/ssl/certificate_packs`)
      for (const c of packs.result.flatMap((p) => p.certificates ?? [])) {
        const expires = Math.floor(Date.parse(c.expires_on ?? '') / 1000)
        if (expires) for (const host of c.hosts ?? []) a.certs.push({ host, expires })
      }
    } catch { /* unknown */ }
  }
  a.hostnames = [...new Set(a.hostnames)].sort()
  const id = encodeURIComponent(reg.env.ORBIT_CF_ACCOUNT_ID ?? '')
  if (id) {
    for (const s of (await get<{ id: string }[]>(reg, `/accounts/${id}/workers/scripts`)).result) {
      const d = await get<{ deployments?: { created_on: string }[] }>(reg, `/accounts/${id}/workers/scripts/${encodeURIComponent(s.id)}/deployments`)
      a.workers.push({ name: s.id, deployed_at: d.result.deployments?.[0]?.created_on }) // newest first
    }
    a.buckets = (await get<{ buckets: { name: string }[] }>(reg, `/accounts/${id}/r2/buckets`)).result.buckets.map((b) => b.name)
  }
  // Account-owned tokens can not call this endpoint; then the expiry stays unknown.
  try {
    a.token_expires_on = (await get<{ expires_on?: string }>(reg, '/user/tokens/verify')).result.expires_on
  } catch { /* unknown */ }
  return a
}

/** Latest expiry among the edge certificates that cover a hostname, 0 when unknown. */
export function certExpiry(certs: Account['certs'], name: string) {
  const wildcard = '*.' + name.split('.').slice(1).join('.')
  return certs.filter((c) => c.host === name || c.host === wildcard).reduce((m, c) => Math.max(m, c.expires), 0)
}

async function hosts(reg: Registry): Promise<Host[]> {
  let names = list(reg.env.ORBIT_EXTRA_HOSTS)
  let certs: Account['certs'] = []
  if (reg.env.ORBIT_CF_TOKEN) {
    const s = await reg.state(sources(reg.env)[0])
    if (s.state === 'never') throw new Error('hostname list not loaded yet')
    const a = s.payload as Account
    names = names.concat(a.hostnames)
    certs = a.certs
  }
  names = [...new Set(names)].sort().slice(0, MAX_HOSTS)
  const out: Host[] = []
  for (let i = 0; i < names.length; i += 6) {
    out.push(...(await Promise.all(names.slice(i, i + 6).map(async (name) => {
      let status = 0
      try {
        status = (await reg.deps.fetch(`https://${name}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) })).status
      } catch { /* no answer */ }
      return { name, status, cert_expires: certExpiry(certs, name) }
    }))))
  }
  return out
}

function demoAccount(now: number): Account {
  return {
    zones: [{ name: 'example.dev', status: 'active' }],
    hostnames: ['orbit.example.dev', 'notes.example.dev', 'old.example.dev'],
    workers: [{ name: 'portfolio', deployed_at: new Date((now - 3 * 86400) * 1000).toISOString() }, { name: 'cpns', deployed_at: new Date((now - 12 * 86400) * 1000).toISOString() }],
    buckets: ['backups'],
    certs: [],
  }
}

function demoHosts(now: number): Host[] {
  return [{ name: 'orbit.example.dev', status: 302, cert_expires: now + 61 * 86400 }, { name: 'notes.example.dev', status: 200, cert_expires: now + 9 * 86400 }, { name: 'old.example.dev', status: 0, cert_expires: 0 }]
}

function sources(env: Env) {
  const demo = demoMode(env)
  const out = []
  if (demo || env.ORBIT_CF_TOKEN) {
    out.push({ name: 'cloudflare', interval: 300, cost: 20, staleAfter: 900, diff: dnsChanges, fetch: async (reg: Registry) => ({ payload: demo ? demoAccount(reg.now()) : await account(reg), at: reg.now() }) })
  }
  if (demo || env.ORBIT_CF_TOKEN || list(env.ORBIT_EXTRA_HOSTS).length) {
    out.push({ name: 'uptime', interval: 120, cost: MAX_HOSTS, staleAfter: 360, fetch: async (reg: Registry) => ({ payload: demo ? demoHosts(reg.now()) : await hosts(reg), at: reg.now() }) })
  }
  return out
}

/** Proxied hostnames that appeared or disappeared since the last fetch. */
function dnsChanges(before: unknown, after: unknown) {
  const old = new Set((before as Account).hostnames)
  const now = new Set((after as Account).hostnames)
  const event = (action: string, target: string, level: 'info' | 'warn') => ({ kind: 'dns' as const, action, target, level, status: 'ok' as const })
  return [
    ...[...now].filter((h) => !old.has(h)).map((h) => event('dns.added', h, 'info')),
    ...[...old].filter((h) => !now.has(h)).map((h) => event('dns.removed', h, 'warn')),
  ]
}

/** Drops data from sources that are not live, so old values never look current. */
async function view(reg: Registry) {
  let account: Account | null = null
  let hosts: Host[] = []
  const states: State[] = []
  for (const s of sources(reg.env)) {
    const { payload, ...meta } = await reg.state(s)
    states.push(meta)
    if (meta.state !== 'live') continue
    if (s.name === 'cloudflare') account = payload as Account
    else hosts = payload as Host[]
  }
  return { account, hosts, sources: states, cert_notice: await reg.setting(notice) }
}

/** A hostname that the Apps module watches raises its item there, with a cause. Not twice. */
const inApps = async (reg: Registry) =>
  (await reg.enabled('apps')) ? (await reg.db.prepare('SELECT url FROM monitors WHERE enabled = 1').all<{ url: string }>()).results.map((r) => new URL(r.url).hostname) : []

const broken = (h: Host) => !h.status || h.status >= 500

async function attention(reg: Registry) {
  const v = await view(reg)
  const out: Item[] = []
  const add = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail?: string) => out.push({ key: `cloudflare:${key}`, module: 'cloudflare', severity, code, params, detail })
  for (const s of v.sources) {
    if (s.state === 'stale' || (s.state === 'never' && s.error)) add(`source:${s.source}`, 'warn', 'source_failed', { source: s.source }, s.error)
  }
  const days = (at: number) => Math.trunc((at - reg.now()) / 86400)
  const watched = await inApps(reg)
  for (const h of v.hosts) {
    if (broken(h)) {
      if (!watched.includes(h.name)) add(`down:${h.name}`, 'danger', 'host_down', { name: h.name, status: h.status })
    } else if (h.cert_expires && days(h.cert_expires) < v.cert_notice) add(`cert:${h.name}`, days(h.cert_expires) < 3 ? 'danger' : 'warn', 'cert_expiry', { name: h.name, count: days(h.cert_expires) })
  }
  const expires = Date.parse(v.account?.token_expires_on ?? '') / 1000
  if (expires && days(expires) < v.cert_notice) add('token', 'warn', 'token_expiry', { count: days(expires) })
  return out
}

/** For alerts: an item also leaves the list when a source stops, which fixes nothing. */
async function settled(reg: Registry, key: string): Promise<Settled> {
  const v = await view(reg)
  const [, kind, name] = /^cloudflare:(source|down|cert|token):?(.*)$/.exec(key) ?? []
  const live = (id: string) => v.sources.some((s) => s.source === id && s.state === 'live')
  if (kind === 'source') return live(name) ? 'ok' : 'unknown'
  if (kind === 'token') return live('cloudflare') ? 'ok' : 'unknown'
  if (!live('uptime')) return 'unknown'
  const h = v.hosts.find((x) => x.name === name)
  if (!h) return 'gone'
  if (kind === 'down') return !broken(h) ? 'ok' : (await inApps(reg)).includes(name) ? 'gone' : 'unknown'
  return broken(h) || !h.cert_expires ? 'unknown' : 'ok'
}

async function topologyPiece(reg: Registry): Promise<Piece> {
  const source = sources(reg.env).find((s) => s.name === 'cloudflare')
  if (!source) return {}
  return {
    nodes: [{ id: CLOUDFLARE, kind: 'account', name: 'Cloudflare', href: '/cloudflare', ...sourceNode(await reg.state(source)) }],
    edges: [{ from: 'module:cloudflare', to: CLOUDFLARE, kind: 'depends' }],
  }
}

export const cloudflare: Module = {
  topology: topologyPiece,
  id: 'cloudflare',
  sources,
  read: view,
  attention,
  settled,
  settings: [notice],
  samples: async (reg): Promise<Record<string, number>> => {
    const { hosts } = await view(reg)
    return hosts.length ? { 'hosts.up': hosts.filter((h) => h.status > 0 && h.status < 500).length } : {}
  },
}
