// Computers that share MCP servers through Orbit Link: who they are, what they offer, and how
// a request for one of their servers gets there.
import { record } from './audit.ts'
import { demoMode } from './env.ts'
import type { Answer, Call, Offer } from './link.ts'
import { McpError } from './mcp.ts'
import type { Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Machine = { id: string; name: string; public_key: string; enabled: number; version: string; desk: string; offers: string; signed_at: number; seen_at: number; created_at: number }

const MAX_MACHINES = 8
const CLOCK = 5 * 60_000
const LIST_MS = 30_000
const CALL_MS = 40_000
/** Codes a computer may answer with. Anything else is shown as a plain failure. */
const CODES = new Set(['machine_offline', 'link_lost', 'no_answer', 'not_shared', 'server_changed', 'server_failed', 'too_large', 'too_busy', 'unauthorized'])

const stub = (reg: Registry, id: string) => reg.env.LINK?.get(reg.env.LINK.idFromName(id))

// The address of a shared server. The hash covers how the computer runs it, so a changed
// command is another address: old approvals and rules no longer count.
const ADDRESS = /^link:\/\/([a-z0-9-]+)\/([a-z0-9-]+)#([0-9a-f]{16})$/
const address = (machine: string, o: Offer) => `link://${machine}/${o.name}#${o.hash}`
export const machineOf = (url: string) => ADDRESS.exec(url)?.[1] ?? null

/** Opens the connection for a computer that proves it holds the key the owner added. */
export async function connectMachine(reg: Registry, req: Request): Promise<Response> {
  if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'websocket_only')
  const no = new HttpError(401, 'unauthorized')
  const key = req.headers.get('Orbit-Key') ?? ''
  const time = req.headers.get('Orbit-Time') ?? ''
  const signature = req.headers.get('Orbit-Signature') ?? ''
  if (!/^[\w-]{43}$/.test(key) || !/^\d{13}$/.test(time) || !/^[\w-]{86}$/.test(signature)) throw no
  const m = await reg.db.prepare('SELECT * FROM machines WHERE public_key = ?').bind(key).first<Machine>()
  if (!m || Math.abs(Number(time) - reg.deps.now()) > CLOCK) throw no
  const text = `orbit-link-1\n${reg.env.ORBIT_ORIGIN}\n${time}`
  const known = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), 'Ed25519', false, ['verify'])
  if (!(await crypto.subtle.verify('Ed25519', known, Buffer.from(signature, 'base64url'), Buffer.from(text)))) throw no
  if (!m.enabled || !(await reg.enabled('tools'))) throw new HttpError(403, 'machine_off')
  // A signature works once: the next one must be newer.
  const r = await reg.db.prepare('UPDATE machines SET signed_at = ?1 WHERE id = ?2 AND enabled = 1 AND signed_at < ?1').bind(Number(time), m.id).run()
  if (r.meta.changes !== 1) throw no
  const link = stub(reg, m.id)
  if (!link) throw new HttpError(503, 'link_missing')
  return link.fetch('https://link/connect', { headers: { Upgrade: 'websocket', 'Orbit-Machine': m.id } })
}

/** Stands in for `fetch` in the MCP client, for the addresses above. */
export const linkFetch = (reg: Registry) => (async (url: unknown, init?: RequestInit) => {
  const [, machine, server, hash] = ADDRESS.exec(String(url)) ?? []
  const rpc = JSON.parse(String(init?.body ?? '{}')) as { id?: unknown; method?: string; params?: Record<string, unknown> }
  if (!machine || (rpc.method !== 'tools/list' && rpc.method !== 'tools/call')) throw new McpError('refused')
  const m = await reg.db.prepare('SELECT enabled FROM machines WHERE id = ?').bind(machine).first<{ enabled: number }>()
  if (!m?.enabled) throw new McpError('machine_off')
  const { _meta, ...params } = rpc.params ?? {}
  const c: Call = { server, hash, method: rpc.method, params, ms: rpc.method === 'tools/call' ? CALL_MS : LIST_MS }
  const res = await stub(reg, machine)?.fetch('https://link/call', { method: 'POST', body: JSON.stringify(c) })
  const a: Answer = res ? await res.json<Answer>() : { type: 'error', code: 'machine_offline' }
  if (a.type === 'result') return Response.json({ jsonrpc: '2.0', id: rpc.id, result: a.result })
  if (a.code === 'refused') return Response.json({ jsonrpc: '2.0', id: rpc.id, error: { code: -32000, message: a.message ?? '' } })
  throw new McpError(CODES.has(a.code) ? a.code : 'failed')
}) as typeof fetch

export const online = async (reg: Registry, m: Pick<Machine, 'id' | 'enabled'>) => {
  if (!m.enabled) return false
  if (demoMode(reg.env)) return true
  try { return (await (await stub(reg, m.id)!.fetch('https://link/state')).json<{ online: boolean }>()).online } catch { return false }
}

export async function listMachines(reg: Registry, connections: { id: string; url: string }[]) {
  const { results } = await reg.db.prepare('SELECT * FROM machines ORDER BY name').all<Machine>()
  return Promise.all(results.map(async (m) => ({
    id: m.id, name: m.name, enabled: !!m.enabled, version: m.version, desk: m.desk, seen_at: m.seen_at, created_at: m.created_at, online: await online(reg, m),
    servers: (JSON.parse(m.offers) as Offer[]).map((o) => {
      const c = used(connections, m.id, o.name)
      return { ...o, connection: c?.id ?? null, changed: !!c && c.url !== address(m.id, o) }
    }),
  })))
}

const used = <T extends { url: string }>(all: T[], machine: string, server: string) => all.find((c) => c.url.startsWith(`link://${machine}/${server}#`))

async function one(reg: Registry, id: string) {
  const m = await reg.db.prepare('SELECT * FROM machines WHERE id = ?').bind(id).first<Machine>()
  if (!m) throw new HttpError(404, 'not_found')
  return m
}

const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '')
const hangUp = (reg: Registry, id: string) => stub(reg, id)?.fetch('https://link/close').then(() => {}, () => {})
const ID = '([a-z0-9][a-z0-9-]{0,39})'
const ok = () => json({ ok: true })

/** `sync` reads the tools of a connection; `max` is how many connections there may be. */
export const machineWrites = (sync: (reg: Registry, id: string) => Promise<void>, max: number): Write[] => [
  // Adding or switching on a computer opens a path to it, so both need a new passkey login.
  { method: 'POST', path: /^machines$/, own: true, lock: 'link.add', fresh: true, run: async (reg, _, req) => {
    const b = await body(req)
    const name = typeof b.name === 'string' ? b.name.trim() : ''
    const key = typeof b.key === 'string' ? b.key.trim() : ''
    const id = slug(name)
    if (!id || name.length > 60 || !/^[\w-]{43}$/.test(key)) throw new HttpError(400, 'invalid_input')
    const { results } = await reg.db.prepare('SELECT id, public_key FROM machines').all<Machine>()
    if (results.length >= MAX_MACHINES) throw new HttpError(409, 'too_many_machines')
    if (results.some((m) => m.id === id)) throw new HttpError(409, 'name_taken')
    if (results.some((m) => m.public_key === key)) throw new HttpError(409, 'machine_known')
    await record(reg.db, reg.now(), 'owner', 'tools.machine_added', `${id}, key ${sha256(key).slice(0, 12)}`)
    await reg.db.prepare('INSERT INTO machines (id, name, public_key, created_at) VALUES (?,?,?,?)').bind(id, name, key, reg.now()).run()
    return json({ ok: true, id })
  } },
  { method: 'POST', path: new RegExp(`^machines/${ID}/on$`), own: true, lock: 'link.on', fresh: true, run: async (reg, [id]) => {
    await one(reg, id)
    await reg.db.prepare('UPDATE machines SET enabled = 1 WHERE id = ?').bind(id).run()
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^machines/${ID}/off$`), own: true, run: async (reg, [id]) => {
    await one(reg, id)
    await reg.db.prepare('UPDATE machines SET enabled = 0 WHERE id = ?').bind(id).run()
    await hangUp(reg, id)
    return ok()
  } },
  // The desktop app shows what is in Orbit without signing in, so allowing it needs the passkey. Taking it back does not.
  { method: 'PUT', path: new RegExp(`^machines/${ID}/desk$`), own: true, lock: 'link.desk', fresh: true, run: async (reg, [id], req) => {
    const { access } = await body(req)
    if (access !== 'read' && access !== 'write' && access !== 'words') throw new HttpError(400, 'invalid_input')
    await one(reg, id)
    await record(reg.db, reg.now(), 'owner', 'tools.machine_desk', `${id}: ${access}`)
    await reg.db.prepare('UPDATE machines SET desk = ? WHERE id = ?').bind(access, id).run()
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^machines/${ID}/desk$`), own: true, run: async (reg, [id]) => {
    await one(reg, id)
    await record(reg.db, reg.now(), 'owner', 'tools.machine_desk', `${id}: off`)
    await reg.db.prepare("UPDATE machines SET desk = '' WHERE id = ?").bind(id).run()
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^machines/${ID}$`), own: true, run: async (reg, [id]) => {
    await one(reg, id)
    if (await reg.db.prepare('SELECT 1 FROM connections WHERE url LIKE ?').bind(`link://${id}/%`).first()) throw new HttpError(409, 'machine_in_use')
    await record(reg.db, reg.now(), 'owner', 'tools.machine_removed', id)
    // Its apps go with it: a computer added later under this name must not get them.
    const apps = 'SELECT agent FROM app_links WHERE machine = ?'
    await reg.db.batch([
      reg.db.prepare(`DELETE FROM approvals WHERE agent IN (${apps})`).bind(id),
      reg.db.prepare(`DELETE FROM agents WHERE id IN (${apps})`).bind(id),
      reg.db.prepare('DELETE FROM app_links WHERE machine = ?').bind(id),
      reg.db.prepare('DELETE FROM machines WHERE id = ?').bind(id),
    ])
    await hangUp(reg, id)
    return ok()
  } },
  // Starts using a server that the computer shares, or accepts that it is run differently now.
  { method: 'POST', path: new RegExp(`^machines/${ID}/servers/${ID}$`), own: true, run: async (reg, [id, server], req) => {
    const m = await one(reg, id)
    const o = (JSON.parse(m.offers) as Offer[]).find((x) => x.name === server)
    if (!o) throw new HttpError(404, 'not_found')
    // What was on screen is what gets accepted.
    if ((await body(req)).hash !== o.hash) throw new HttpError(409, 'tool_changed')
    const { results } = await reg.db.prepare('SELECT id, url FROM connections').all<{ id: string; url: string }>()
    const url = address(id, o)
    const old = used(results, id, server)
    if (old) {
      if (old.url !== url) await reg.db.batch([reg.db.prepare('UPDATE connections SET url = ? WHERE id = ?').bind(url, old.id), startOver(reg, old.id)])
      await sync(reg, old.id)
      return json({ ok: true, id: old.id })
    }
    if (results.length >= max) throw new HttpError(409, 'too_many_connections')
    const name = [server, slug(`${server}-${id}`)].find((n) => !results.some((c) => c.id === n))
    if (!name) throw new HttpError(409, 'name_taken')
    await reg.db.prepare('INSERT INTO connections (id, name, url, created_at) VALUES (?,?,?,?)').bind(name, name, url, reg.now()).run()
    await sync(reg, name)
    return json({ ok: true, id: name })
  } },
]

/** Another address is another server: approvals start again, blocks stay. */
export const startOver = (reg: Registry, connection: string) =>
  reg.db.prepare("UPDATE tools SET approved = NULL, seen = '', policy = CASE policy WHEN 'block' THEN 'block' ELSE 'ask' END WHERE connection = ?").bind(connection)
