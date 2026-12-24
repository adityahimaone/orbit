// The only thing the VPS agent can do: replace the devices snapshot. It authenticates
// with its own revocable token (and, in production, a Cloudflare Access service token).
import type { Node } from './modules/devices.ts'
import type { Registry } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

const MAX_BODY = 256 * 1024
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
      name, os: text(n.os) ?? '', online: typeof n.online === 'boolean' ? n.online : null,
      last_seen: text(n.last_seen, 40), key_expiry: text(n.key_expiry, 40),
      load_avg: text(n.load_avg, 40) ?? null, mem_pct: pct(n.mem_pct), disk_pct: pct(n.disk_pct),
      lat: null, lon: null, self: n.self === true,
    }
  })
}

export async function authAgent(reg: Registry, req: Request) {
  const bearer = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get('Authorization') ?? '')?.[1]
  const row = bearer && (await reg.db.prepare('SELECT id FROM agent_tokens WHERE token_hash = ? AND revoked_at = 0').bind(sha256(bearer)).first<{ id: string }>())
  if (!row) throw new HttpError(401, 'unauthorized')
  return row.id
}

export async function pushDevices(reg: Registry, req: Request) {
  const id = await authAgent(reg, req)
  const module = reg.module('devices')!
  if (!(await reg.enabled('devices'))) throw new HttpError(403, 'module_off')
  const b = await body(req, MAX_BODY)
  const parts = (['tailscale', 'tailmon'] as const).filter((k) => b[k] !== undefined)
  if (!parts.length) throw new HttpError(400, 'bad_snapshot')
  // Validate everything before writing anything.
  const writes = parts.map((source) => {
    const p = b[source] as { collected_at?: unknown; nodes?: unknown; error?: unknown }
    if (typeof p?.error === 'string') return { source, error: p.error }
    const at = Math.floor(Date.parse(text(p?.collected_at, 40) ?? '') / 1000)
    // A clock ahead of ours must not make a snapshot look fresher than it is.
    if (!at) throw new HttpError(400, 'bad_snapshot')
    return { source, at: Math.min(at, reg.now()), nodes: nodes(p.nodes) }
  })
  for (const w of writes) {
    if ('error' in w) { await reg.failed(w.source, w.error!, 'agent'); continue }
    const old = await reg.db.prepare('SELECT ok_at FROM source_state WHERE source = ?').bind(w.source).first<{ ok_at: number | null }>()
    if ((old?.ok_at ?? 0) > w.at) continue // replayed or out of order
    await reg.succeed(w.source, w.nodes, w.at, 'agent')
  }
  await reg.db.prepare('UPDATE agent_tokens SET used_at = ? WHERE id = ?').bind(reg.now(), id).run()
  await reg.settle(module, 'agent')
  return json({ ok: true })
}
