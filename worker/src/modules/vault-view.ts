// The vault as Orbit shows it: folders, titles and links, and how far each device is. Only those
// are cached. The text of a note is fetched when the owner opens it and never stored, and no
// editing happens here: that stays in Living Brain.
import { McpError } from '../mcp.ts'
import type { Item, Read, Registry, Source, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'
import { credential } from './tools.ts'
import { call, type Found, NEVER, OFFICE, servers } from './context.ts'
import { SECRET } from '../../../web/src/skill.ts'
import { isStale, type VaultMap, type VaultStatus } from '../../../web/src/vaultMap.ts'

const STALE = 1800
type Payload = { connection: string; status: VaultStatus; map: VaultMap }

/** The server that can list the vault. "notes" wins, because that is its name in docs/context.md. */
async function vaultServer(reg: Registry) {
  const found = (await servers(reg)).filter((c) => c.enabled && c.map && c.status)
  return (found.find((c) => c.id === 'notes') ?? found[0]) as (Found & { map: NonNullable<Found['map']>; status: NonNullable<Found['status']> }) | undefined
}

async function required(reg: Registry) {
  const c = (await reg.enabled('tools')) ? await vaultServer(reg) : undefined
  if (!c) throw new HttpError(409, 'vault_off')
  return c
}

/** Work and private folders stay out, whatever the token on that computer allows. */
export const private_ = (path: string) => OFFICE.test(path) || path.split('/').some((p) => NEVER.has(p.toLowerCase()))

/** Drops the notes Orbit must not keep, and renumbers folders and links to match. */
function screen(raw: VaultMap): VaultMap {
  const folders: string[] = [], at = new Map<number, number>(), notes: VaultMap['notes'] = []
  raw.notes.forEach((n, i) => {
    const [slug, title, folder, domain, updated, file] = n
    const path = raw.folders[folder] ?? ''
    if (private_(`${path}/${file}`) || OFFICE.test(title)) return
    let f = folders.indexOf(path)
    if (f < 0) f = folders.push(path) - 1
    at.set(i, notes.push([slug, title, f, domain, updated, file]) - 1)
  })
  const links = raw.links.flatMap(([a, b]) => (at.has(a) && at.has(b) ? [[at.get(a)!, at.get(b)!] as [number, number]] : []))
  return { version: raw.version, taxonomy: raw.taxonomy, folders, notes, links }
}

/** Folder names and error texts pass the same screen as notes. */
function screenStatus(s: VaultStatus): VaultStatus {
  const kept = s.folders?.filter((f) => !private_(`${f.folder}/x`))
  return {
    ...s,
    ...(s.folders && { folders: kept, held_back: s.folders.reduce((n, f) => n + f.total, 0) - kept!.reduce((n, f) => n + f.total, 0) }),
    devices: s.devices.map((d) => (d.last_error && (OFFICE.test(d.last_error) || SECRET.test(d.last_error) || private_(d.last_error.replace(/["' ]+/g, '/'))) ? { ...d, last_error: 'hidden' } : d)),
  }
}

export const vaultView: Source = {
  name: 'vault_view', interval: 300, cost: 3, staleAfter: STALE, optional: true,
  due: async (reg) => !!(await reg.db.prepare("SELECT 1 FROM tools WHERE name = 'vault_map' AND gone = 0 AND NOT EXISTS (SELECT 1 FROM modules WHERE id = 'tools' AND enabled = 0)").first()),
  fetch: async (reg) => {
    const c = await required(reg)
    const secret = await credential(reg, c)
    const old = (await reg.state(vaultView)).payload as Payload | undefined
    const since = old?.connection === c.id ? old.map.version : undefined
    const [status, map] = await Promise.all([call(reg, c, c.status, secret, {}, false), call(reg, c, c.map, secret, since ? { since } : {}, false)])
    const s = status.value as VaultStatus | undefined, m = map.value as (VaultMap & { unchanged?: boolean }) | undefined
    if (status.error || map.error || !Array.isArray(s?.devices) || !m?.version || (!m.unchanged && !Array.isArray(m.notes))) throw new McpError('context_unclear')
    return { payload: { connection: c.id, status: screenStatus(s), map: m.unchanged ? old!.map : screen(m) } satisfies Payload, at: reg.now() }
  },
}

async function cached(reg: Registry) {
  const { payload, ...source } = await reg.state(vaultView)
  return { source, held: payload as Payload | undefined }
}

export const vaultReads: Read[] = [
  { path: /^vault$/, run: async (reg) => {
    const c = (await reg.enabled('tools')) ? await vaultServer(reg) : undefined
    const { source, held } = await cached(reg)
    const fits = !!c && held?.connection === c.id
    return { available: !!c, server: c?.name ?? '', can_sync: !!c?.sync, sources: [source], status: fits ? held.status : null, map: fits ? held.map : null }
  } },
  { path: /^note$/, run: async (reg, _, query) => {
    const slug = query.get('slug') ?? ''
    if (!slug || slug.length > 300 || private_(slug)) throw new HttpError(400, 'vault_note')
    const c = await required(reg)
    const r = await call(reg, c, c.read, await credential(reg, c), { id_or_slug: slug, include_backlinks: false }, true)
    const v = r.value
    if (r.error || typeof v?.markdown !== 'string' || typeof v.rel_path !== 'string') throw new HttpError(404, 'vault_note')
    if (private_(v.rel_path)) throw new HttpError(404, 'vault_note')
    const blocked = SECRET.test(v.markdown)
    return { slug, path: v.rel_path, title: String(v.title ?? slug), blocked, markdown: blocked ? '' : v.markdown }
  } },
  { path: /^search$/, run: async (reg, _, query) => {
    const q = (query.get('q') ?? '').trim().slice(0, 200)
    const c = q.length >= 3 && (await reg.enabled('tools')) ? await vaultServer(reg) : undefined
    if (!c?.search) return { hits: [] }
    const r = await call(reg, c, c.search, await credential(reg, c), { query: q, limit: 8 }, false)
    const hits = (Array.isArray(r.value?.hits) ? r.value.hits : []) as { slug: string; title: string; rel_path: string }[]
    return { hits: hits.filter((h) => !private_(h.rel_path) && !OFFICE.test(h.title)).map((h) => ({ slug: h.slug, title: h.title, path: h.rel_path })) }
  } },
]

export const vaultWrites: Write[] = [
  // It only asks devices to catch up, so it does not wait for a passkey.
  { method: 'POST', path: /^sync$/, run: async (reg, _, req) => {
    const b = await body(req)
    const c = await required(reg)
    if (!c.sync) throw new HttpError(409, 'vault_sync_off')
    const device = typeof b.device === 'string' && /^[\w.-]{1,80}$/.test(b.device) ? b.device : undefined
    const r = await call(reg, c, c.sync, await credential(reg, c), device ? { device } : {}, true)
    if (r.error) throw new HttpError(409, 'vault_sync_off')
    const asked = (v: unknown) => (Array.isArray(v) ? v.length : 0)
    return json({ ok: true, asked: asked(r.value?.triggered), queued: asked(r.value?.offline_queued) })
  } },
]

/** Conflicts and proposals wait in Living Brain; the bell says so. */
export async function vaultAttention(reg: Registry): Promise<Item[]> {
  const status = (await cached(reg)).held?.status
  // A phone sleeps with Obsidian in the background all day, so only computers are called out.
  const stale = (status?.devices ?? []).filter((d) => d.role !== 'hub' && ['macos', 'windows'].includes(d.platform) && isStale(d, reg.now() * 1000))
  const out: Item[] = stale.length ? [{ key: 'context:vault_stale', module: 'context', severity: 'warn', code: 'vault_stale', params: { count: stale.length, name: stale.map((d) => d.name).join(', ') } }] : []
  return out.concat((['conflicts', 'proposals'] as const).flatMap((k) => {
    const count = status?.[k] ?? 0
    return count ? [{ key: `context:vault_${k}`, module: 'context', severity: 'warn' as const, code: `vault_${k}`, params: { count } }] : []
  }))
}
