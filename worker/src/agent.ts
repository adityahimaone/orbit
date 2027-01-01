// The only thing the VPS agent can do: replace the devices and services snapshots. It
// authenticates with its own revocable token, whose scopes say which of the two it may
// write (and, in production, a Cloudflare Access service token).
import type { Services, Timer, Unit } from './modules/apps.ts'
import { report, SOURCE as AI } from './modules/costs.ts'
import { gatewayReport, saveDays, SOURCE as GATEWAY } from './modules/gateway.ts'
import { hello, pair, receive } from './modules/office.ts'
import { saveUsage, usageReport } from './modules/assistants.ts'
import type { Node } from './modules/devices.ts'
import { parseNet, saveNet, spec, watched } from './net.ts'
import { counts, type Counts, saveCheck, summary } from './modules/vault.ts'
import { BUCKET, type Registry, ROW_SQL, type SourceRow } from './registry.ts'
import { ingest } from './security/store.ts'
import { store } from './unit-usage.ts'
import { body, HttpError, json, sha256 } from './util.ts'

const MAX_BODY = 256 * 1024
// Ninety days of rows.
const MAX_USAGE = 768 * 1024
const MAX_NODES = 200

const text = (v: unknown, max = 100) => (typeof v === 'string' && v.length <= max ? v : undefined)
const pct = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 100 ? v : null)

/** Rebuilds each node from known fields only, so nothing else reaches the database. */
function nodes(v: unknown): Node[] {
  const bad = new HttpError(400, 'bad_snapshot')
  if (!Array.isArray(v) || v.length > MAX_NODES) throw bad
  return v.map((n) => {
    const name = text(n?.name)
    if (!name) throw bad
    return {
      name, host: text(n.host), os: text(n.os) ?? '', online: typeof n.online === 'boolean' ? n.online : null,
      last_seen: text(n.last_seen, 40), key_expiry: text(n.key_expiry, 40),
      load_avg: text(n.load_avg, 40) ?? null, mem_pct: pct(n.mem_pct), disk_pct: pct(n.disk_pct),
      lat: null, lon: null, self: n.self === true,
      spec: spec(n.spec), relay: text(n.relay, 40) || undefined, exit: n.exit === true || undefined,
    }
  })
}

const NAME = /^[\w@.-]{1,80}$/
const MAX_UNITS = 40
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null)

/** Same rule for units and timers: known fields only, so no log line or command can slip in. */
function services(p: { units?: unknown; timers?: unknown; host?: any }): Services {
  const bad = new HttpError(400, 'bad_snapshot')
  const each = <T>(v: unknown, build: (x: any) => T): T[] => {
    if (!Array.isArray(v) || v.length > MAX_UNITS) throw bad
    return v.map((x) => {
      if (typeof x?.name !== 'string' || !NAME.test(x.name) || !text(x.active, 20)) throw bad
      return build(x)
    })
  }
  return {
    units: each(p.units, (u): Unit => ({ name: u.name, active: u.active, sub: text(u.sub, 40) ?? '', since: num(u.since), restarts: num(u.restarts), memory: num(u.memory),
      cpu_ns: num(u.cpu_ns), tasks: num(u.tasks), io_read: num(u.io_read), io_write: num(u.io_write), net_in: num(u.net_in), net_out: num(u.net_out) })),
    timers: each(p.timers, (t): Timer => ({ name: t.name, active: t.active, result: text(t.result, 40) ?? '', last: num(t.last), next: num(t.next) })),
    host: p.host && typeof p.host === 'object' ? { cpu_busy: num(p.host.cpu_busy), cpu_total: num(p.host.cpu_total), mem_used: num(p.host.mem_used), mem_total: num(p.host.mem_total) } : null,
  }
}

/** A decoy token was presented: somebody is trying what they found. */
export async function tripped(reg: Registry, bearer: string) {
  const hash = sha256(bearer)
  const wire = await reg.db.prepare('SELECT label FROM sec_tripwires WHERE token_hash = ?').bind(hash).first<{ label: string }>()
  if (!wire) return
  await reg.db.prepare('UPDATE sec_tripwires SET hit_at = ? WHERE token_hash = ?').bind(reg.now(), hash).run()
  await ingest(reg.db, reg.now(), { check: 'tripwire', kind: 'orbit', target: 'orbit', ok: true, complete: false, error: '', tool: 'orbit', maxAge: 10 * 365 * 86400,
    findings: [{ key: hash.slice(0, 12), kind: 'tripwire', severity: 'critical', title: 'tripwire', location: wire.label, fix: '', advisory: '', cve: '', package: '', port: 0, epss: null, kev: 0, scope: '' }] })
  // A finding, not a check: it has no freshness to keep.
  await reg.db.prepare("DELETE FROM sec_coverage WHERE check_id = 'tripwire'").run()
  const module = reg.module('security')
  if (module && (await reg.enabled('security'))) await reg.settle(module, 'agent')
}

const bearerOf = (req: Request) => /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get('Authorization') ?? '')?.[1]
type TokenRow = { id: string; scopes: string; used_at: number | null }
const tokenSQL = 'SELECT id, scopes, used_at FROM agent_tokens WHERE token_hash = ? AND revoked_at = 0'

async function checkToken(reg: Registry, bearer: string | undefined, row: TokenRow | null | undefined, scope: string) {
  if (!row) {
    if (bearer) await tripped(reg, bearer)
    throw new HttpError(401, 'unauthorized')
  }
  if (!row.scopes.split(',').includes(scope)) throw new HttpError(403, 'missing_scope')
  return row.id
}

export async function authAgent(reg: Registry, req: Request, scope: string) {
  const bearer = bearerOf(req)
  return checkToken(reg, bearer, bearer ? await reg.db.prepare(tokenSQL).bind(sha256(bearer)).first<TokenRow>() : null, scope)
}

/** When a token was last used, to about ten minutes. It pushes every minute, and each write counts. */
const TOUCH = 600
export const touch = (reg: Registry, id: string) => reg.db.prepare(`UPDATE agent_tokens SET used_at = ?1 WHERE id = ?2 AND (used_at IS NULL OR used_at < ?1 - ${TOUCH})`).bind(reg.now(), id).run()

/**
 * What every push reads before it writes, in one round trip: the token, the module switches,
 * the cron mark and the stored rows of the module's pushed sources. The Free plan allows 10 ms
 * of CPU a request, and each call to D1 costs some of it, so a push that asked for these one by
 * one ran out. The rows and the switches are kept in the request's memo, so `row` and `enabled`
 * do not ask again.
 */
async function start(reg: Registry, req: Request, scope: string, sources: string[]) {
  const bearer = bearerOf(req)
  if (!bearer) return { id: await checkToken(reg, bearer, null, scope), usedAt: null, cronAt: 0 }
  const [token, off, cron, ...rows] = await reg.db.batch<Record<string, unknown>>([
    reg.db.prepare(tokenSQL).bind(sha256(bearer)),
    reg.db.prepare('SELECT id FROM modules WHERE enabled = 0'),
    reg.db.prepare("SELECT value FROM meta WHERE key = 'cron'"),
    ...sources.map((s) => reg.db.prepare(ROW_SQL).bind(s)),
  ])
  const found = token.results[0] as TokenRow | undefined
  const id = await checkToken(reg, bearer, found, scope)
  void reg.memo('off', async () => new Set(off.results.map((r) => r.id as string)))
  sources.forEach((s, i) => void reg.memo(`source:${s}`, async () => (rows[i].results[0] as SourceRow | undefined) ?? null))
  return { id, usedAt: found!.used_at, cronAt: Number(cron.results[0]?.value ?? 0) }
}

/**
 * Whether a stored report needs its module's items worked out again now. That reads most of
 * what the module shows, and it is most of a push's CPU. It is needed when the source was not
 * live and clean before (an item about it may be open), when what attention reads changed, and
 * once per chart slot, so that the charts keep a point. The cron tick looks again at every
 * tenth minute, so what changes with time alone is not missed.
 */
export function needsLook(reg: Registry, source: string, old: SourceRow | null, payload: unknown) {
  const def = reg.source(source)?.source
  if (!def || !old || old.ok_at === null || old.payload === null || old.error) return true
  if (reg.now() - old.ok_at > def.staleAfter) return true
  if (Math.floor(old.tried_at / BUCKET) !== Math.floor(reg.now() / BUCKET)) return true
  if (!def.signature) return old.payload !== JSON.stringify(payload)
  return def.signature(JSON.parse(old.payload)) !== def.signature(payload)
}

type Part = { collected_at?: unknown; error?: unknown }

/** An error the agent reported, or the collection time and the validated payload. */
function part<P extends Part>(reg: Registry, source: string, p: P, build: (p: P) => unknown) {
  if (typeof p?.error === 'string') return { source, error: p.error }
  const at = Math.floor(Date.parse(text(p?.collected_at, 40) ?? '') / 1000)
  if (!at) throw new HttpError(400, 'bad_snapshot')
  // A clock ahead of ours must not make a snapshot look fresher than it is.
  return { source, at: Math.min(at, reg.now()), payload: build(p) }
}

async function push(reg: Registry, req: Request, moduleId: string, scope: string, parts: (b: Record<string, unknown>) => ReturnType<typeof part>[],
  /** Extra rows that attention reads, so they are written before it is worked out. */
  keep?: () => Promise<unknown>, reply?: () => Promise<object>,
  /** A report that follows the last one sooner than this many seconds is not stored. */
  gap = 0) {
  const module = reg.module(moduleId)!
  const pushed = module.sources(reg.env).filter((s) => !s.fetch).map((s) => s.name)
  const { id, usedAt, cronAt } = await start(reg, req, scope, pushed)
  if (!(await reg.enabled(moduleId))) throw new HttpError(403, 'module_off')
  // Validate everything before writing anything.
  let look = false
  const writes = parts(await body(req, MAX_BODY))
  if (!writes.length) throw new HttpError(400, 'bad_snapshot')
  for (const w of writes) {
    if ('error' in w) { await reg.failed(w.source, w.error!, 'agent'); look = true; continue }
    const old = await reg.row(w.source)
    if ((old?.ok_at ?? 0) > w.at) continue // replayed or out of order
    if (gap && old?.ok_at && !old.error && w.at - old.ok_at < gap) continue
    look ||= needsLook(reg, w.source, old, w.payload)
    await reg.succeed(w.source, w.payload, w.at, 'agent')
  }
  await keep?.()
  if (usedAt === null || usedAt < reg.now() - TOUCH) await touch(reg, id)
  if (look) await reg.settle(module, 'agent')
  return json({ ok: true, cron_at: cronAt, ...(await reply?.()) })
}

export function pushDevices(reg: Registry, req: Request) {
  let net: ReturnType<typeof parseNet> | undefined
  return push(reg, req, 'devices', 'devices', (b) => {
    if (b.net !== undefined) net = parseNet(b.net)
    return (['tailscale', 'tailmon'] as const).filter((k) => b[k] !== undefined).map((k) => part(reg, k, b[k] as Part & { nodes?: unknown }, (p) => nodes(p.nodes)))
  // While someone watches the charts the agent reports every 10 s. The pings are kept each
  // time; the device list once a minute, like always.
  }, async () => { if (net) await saveNet(reg, net) }, async () => ({ watch: await watched(reg) }), 50)
}

export async function pushServices(reg: Registry, req: Request) {
  // The report before this one: rates come from the difference of the two. Taken once the
  // token is checked, from the row the push already read.
  let before: ReturnType<Registry['row']> | undefined
  let sent: ReturnType<typeof part> | undefined
  return push(reg, req, 'apps', 'services',
    (b) => {
      before = reg.row('services')
      return b.services === undefined ? [] : [(sent = part(reg, 'services', b.services as Part & { units?: unknown; timers?: unknown }, services))]
    },
    async () => {
      if (!sent || !('payload' in sent)) return
      const old = await before
      const now = sent.payload as Services
      const prev = old?.payload && old.ok_at ? { at: old.ok_at, ...(JSON.parse(old.payload) as Services) } : null
      await store(reg.db, reg.now(), prev, { at: sent.at!, units: now.units, host: now.host })
    })
}

export const pushAI = (reg: Registry, req: Request) => push(reg, req, 'costs', 'ai', (b) =>
  (b.ai === undefined ? [] : [part(reg, AI, b.ai as Part & { days?: unknown; models?: unknown }, report)]))

/** Sent by orbit-gateway: its providers, keys and resting keys, and the totals of the last two days. */
export function pushGateway(reg: Registry, req: Request) {
  let days: ReturnType<typeof gatewayReport>['days'] = []
  return push(reg, req, 'gateway', 'gateway', (b) => {
    const r = gatewayReport(b)
    days = r.days
    // A clock ahead of ours must not make a snapshot look fresher than it is.
    return [{ source: GATEWAY, at: Math.min(r.at, reg.now()), payload: r.snapshot }]
  }, () => saveDays(reg, days))
}

/** Sent by Orbit Link on the owner's computer: totals of what the coding assistants used. */
export async function pushUsage(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'ai')
  if (!(await reg.enabled('costs'))) throw new HttpError(403, 'module_off')
  const v = (await body(req, MAX_USAGE)).usage as { collected_at?: unknown } | undefined
  const at = Math.floor(Date.parse(text(v?.collected_at, 40) ?? '') / 1000)
  if (!at) throw new HttpError(400, 'bad_snapshot')
  await saveUsage(reg, id, Math.min(at, reg.now()), usageReport(v))
  await touch(reg, id)
  return json({ ok: true })
}

/** Sent by hand from the owner's own computer, with a token that can do nothing else. */
export async function pushVault(reg: Registry, req: Request) {
  let sent: ReturnType<typeof part> | undefined
  return push(reg, req, 'vault', 'vault', (b) => {
    const v = b.vault as Part & Record<string, unknown>
    if (Object.keys(b).join() !== 'vault' || typeof v !== 'object' || v === null || 'error' in v) throw new HttpError(400, 'bad_snapshot')
    return [(sent = part(reg, 'bitwarden', v, counts))]
  }, async () => { if (sent && 'payload' in sent) await saveCheck(reg, sent.at!, sent.payload as Counts) })
}

/**
 * Read-only numbers for the planned browser extension. Its token has a scope of its own that
 * sends nothing, so losing it gives away counts and nothing more.
 */
export async function sendVault(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'vault-read')
  if (!(await reg.enabled('vault'))) throw new HttpError(403, 'module_off')
  await touch(reg, id)
  return json(await summary(reg))
}

// Descriptions make an office report larger than the others.
const MAX_OFFICE = 768 * 1024

async function officeAgent(reg: Registry, req: Request, max?: number) {
  const id = await authAgent(reg, req, 'office')
  if (!(await reg.enabled('office'))) throw new HttpError(403, 'module_off')
  const only = (await reg.db.prepare('SELECT company FROM agent_tokens WHERE id = ?').bind(id).first<{ company: number | null }>())!.company
  return { id, only, sent: await body(req, max) }
}

/** The office connector: one plugin of one company per request. Its token can do nothing else. */
export async function pushOffice(reg: Registry, req: Request) {
  const { id, only, sent } = await officeAgent(reg, req, MAX_OFFICE)
  await receive(reg, sent, only)
  await touch(reg, id)
  return json({ ok: true })
}

/** The connector says that it runs, and learns which plugins there are and what each may send. */
export async function helloOffice(reg: Registry, req: Request) {
  const { id, only, sent } = await officeAgent(reg, req)
  const answer = await hello(reg, sent, only)
  await touch(reg, id)
  return json(answer)
}

/** Trades a one-time code for a token. Behind Cloudflare Access like every agent path, and limited by the caller. */
export async function pairOffice(reg: Registry, req: Request) {
  if (!(await reg.enabled('office'))) throw new HttpError(403, 'module_off')
  return json(await pair(reg, (await body(req)).code))
}
