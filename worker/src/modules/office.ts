// Companies the owner works for, and read-only copies of their work tools. Orbit never calls
// those: they are reachable only over the office VPN, so a connector on the owner's Mac (cmd/orbit-office)
// pushes to /api/agent/office. Nothing here writes back, and no agent tool reads it.
import type { Module, Registry, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'
import { connectorErrors, type Company, type Item, isPlugin, type PluginId, plugins, slugOf, STALE_AFTER, webLink } from '../../../web/src/office.ts'

const MAX_COMPANIES = 12
export const MAX_ITEMS = 500

type PluginRow = { company: number; kind: PluginId; link: string; ok_at: number | null; tried_at: number | null; error: string; more: number; items: string | null }

async function companies(reg: Registry, only?: number): Promise<{ company: Company; items: Partial<Record<PluginId, Item[]>> }[]> {
  const [list, rows] = await Promise.all([
    reg.db.prepare('SELECT id, slug, name, note FROM office_companies WHERE ?1 IS NULL OR id = ?1 ORDER BY created_at, id').bind(only ?? null).all<Omit<Company, 'plugins'>>(),
    reg.db.prepare('SELECT p.company, p.kind, p.link, p.ok_at, p.tried_at, p.error, p.more, d.items FROM office_plugins p LEFT JOIN office_data d ON d.company = p.company AND d.kind = p.kind WHERE ?1 IS NULL OR p.company = ?1 ORDER BY p.kind').bind(only ?? null).all<PluginRow>(),
  ])
  const now = reg.now()
  return list.results.map((c) => {
    const items: Partial<Record<PluginId, Item[]>> = {}
    const own = rows.results.filter((r) => r.company === c.id && isPlugin(r.kind)).map((r) => {
      const found = (items[r.kind] = r.items ? (JSON.parse(r.items) as Item[]) : [])
      const counts: Partial<Record<Item['section'], number>> = {}
      for (const i of found) counts[i.section] = (counts[i.section] ?? 0) + 1
      return { kind: r.kind, link: r.link, ok_at: r.ok_at ?? 0, tried_at: r.tried_at ?? 0, error: r.error, more: !!r.more, counts, state: r.ok_at === null ? 'waiting' as const : now - r.ok_at > STALE_AFTER ? 'stale' as const : 'live' as const }
    })
    return { company: { ...c, plugins: own }, items }
  })
}

async function input(req: Request) {
  const b = await body(req)
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const i = { name: str(b.name), note: str(b.note) }
  if (!i.name || i.name.length > 60 || i.note.length > 200) throw new HttpError(400, 'invalid_input')
  return i
}

const found = async (reg: Registry, id: string) => {
  if (!(await reg.db.prepare('SELECT 1 FROM office_companies WHERE id = ?').bind(id).first())) throw new HttpError(404, 'not_found')
}

const ok = async (reg: Registry) => {
  await reg.changed()
  return json({ ok: true })
}

const writes: Write[] = [
  { method: 'POST', path: /^companies$/, run: async (reg, _, req) => {
    const i = await input(req)
    const { results } = await reg.db.prepare('SELECT slug FROM office_companies').all<{ slug: string }>()
    if (results.length >= MAX_COMPANIES) throw new HttpError(409, 'office_full')
    const taken = new Set(results.map((r) => r.slug))
    const base = slugOf(i.name) || 'company'
    let slug = base
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
    const row = await reg.db.prepare('INSERT INTO office_companies (slug, name, note, created_at) VALUES (?,?,?,?) RETURNING id').bind(slug, i.name, i.note, reg.now()).first<{ id: number }>()
    await reg.changed()
    return json({ ok: true, id: row!.id })
  } },
  { method: 'PUT', path: /^companies\/(\d+)$/, run: async (reg, [id], req) => {
    const i = await input(req)
    await found(reg, id)
    await reg.db.prepare('UPDATE office_companies SET name = ?, note = ? WHERE id = ?').bind(i.name, i.note, id).run()
    return ok(reg)
  } },
  // Leaving a company takes everything it ever sent with it.
  { method: 'DELETE', path: /^companies\/(\d+)$/, run: async (reg, [id]) => {
    await found(reg, id)
    await reg.db.batch(['office_data WHERE company', 'office_plugins WHERE company', 'office_companies WHERE id'].map((w) => reg.db.prepare(`DELETE FROM ${w} = ?`).bind(id)))
    return ok(reg)
  } },
  // Adding a plugin is what lets a connector write for this company at all.
  { method: 'PUT', path: /^companies\/(\d+)\/plugins\/([a-z]+)$/, run: async (reg, [id, kind], req) => {
    const { link = '' } = await body(req)
    if (!isPlugin(kind) || typeof link !== 'string') throw new HttpError(400, 'invalid_input')
    const url = link.trim() ? webLink(link.trim()) : ''
    if (url === null) throw new HttpError(400, 'invalid_input')
    await found(reg, id)
    await reg.db.prepare('INSERT INTO office_plugins (company, kind, link) VALUES (?,?,?) ON CONFLICT(company, kind) DO UPDATE SET link = excluded.link').bind(id, kind, url).run()
    return ok(reg)
  } },
  { method: 'DELETE', path: /^companies\/(\d+)\/plugins\/([a-z]+)$/, run: async (reg, [id, kind]) => {
    const [, gone] = await reg.db.batch(['office_data', 'office_plugins'].map((t) => reg.db.prepare(`DELETE FROM ${t} WHERE company = ? AND kind = ?`).bind(id, kind)))
    if (gone.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok(reg)
  } },
]

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

/** Rebuilds each item from known fields only, so nothing else from a work tool reaches the database. */
function items(kind: PluginId, v: unknown): Item[] {
  const bad = new HttpError(400, 'bad_snapshot')
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw bad
  const sections: readonly string[] = plugins[kind].sections
  return v.map((i) => {
    const ref = text(i?.ref, 80)
    if (!ref || !sections.includes(i.section)) throw bad
    return {
      section: i.section as Item['section'], ref, title: text(i.title, 200), status: text(i.status, 60), project: text(i.project, 100),
      due: typeof i.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.due) ? i.due : undefined,
      at: Number.isInteger(i.at) && i.at > 0 ? i.at : undefined,
      url: typeof i.url === 'string' ? webLink(i.url) ?? undefined : undefined,
    }
  })
}

/** One report of one plugin. The caller has checked the token. */
export async function receive(reg: Registry, b: Record<string, unknown>) {
  const { company, plugin, collected_at, error } = b
  if (!isPlugin(plugin) || typeof company !== 'string') throw new HttpError(400, 'bad_snapshot')
  const row = await reg.db.prepare('SELECT c.id, p.ok_at FROM office_companies c JOIN office_plugins p ON p.company = c.id AND p.kind = ?2 WHERE c.slug = ?1').bind(company, plugin).first<{ id: number; ok_at: number | null }>()
  if (!row) throw new HttpError(404, 'unknown_plugin')
  const now = reg.now()
  if (error !== undefined) {
    const code = (connectorErrors as readonly unknown[]).includes(error) ? (error as string) : 'bad_answer'
    await reg.db.prepare('UPDATE office_plugins SET tried_at = ?, error = ? WHERE company = ? AND kind = ?').bind(now, code, row.id, plugin).run()
  } else {
    const at = Math.floor(Date.parse(typeof collected_at === 'string' ? collected_at : '') / 1000)
    if (!at) throw new HttpError(400, 'bad_snapshot')
    const list = items(plugin, b.items)
    if ((row.ok_at ?? 0) > at) return // replayed or out of order
    await reg.db.batch([
      reg.db.prepare('INSERT INTO office_data (company, kind, items) VALUES (?,?,?) ON CONFLICT(company, kind) DO UPDATE SET items = excluded.items').bind(row.id, plugin, JSON.stringify(list)),
      // A clock ahead of ours must not make a report look fresher than it is.
      reg.db.prepare("UPDATE office_plugins SET ok_at = ?1, tried_at = ?2, error = '', more = ?5 WHERE company = ?3 AND kind = ?4").bind(Math.min(at, now), now, row.id, plugin, b.more === true ? 1 : 0),
    ])
  }
  await reg.changed()
}

export const office: Module = {
  id: 'office',
  sources: () => [],
  read: async (reg) => ({ companies: (await companies(reg)).map((c) => c.company) }),
  reads: [{ path: /^companies\/(\d+)$/, run: async (reg, [id]) => {
    const [one] = await companies(reg, Number(id))
    if (!one) throw new HttpError(404, 'not_found')
    return one
  } }],
  writes,
  attention: async () => [],
}
