// Companies the owner works for, and read-only copies of their work tools. Orbit never calls
// those: they are reachable only over the office VPN, so a connector on the owner's Mac (cmd/orbit-office)
// pushes to /api/agent/office. Nothing here writes back, and no agent tool reads it.
import { randomInt } from 'node:crypto'
import { record } from '../audit.ts'
import type { Module, Registry, Write } from '../registry.ts'
import { body, HttpError, json, sha256, token } from '../util.ts'
import { connectorErrors, type Company, contentOf, type Item, isPlugin, keyOf, type PluginId, plugins, slugOf, STALE_AFTER, type Step, steps, upNext, webLink } from '../../../web/src/office.ts'

const MAX_COMPANIES = 12
export const MAX_ITEMS = 500
const MAX_TEXT = 2000
const LEAD = 140
const CODE_LASTS = 600
// Without letters and digits that look alike. 12 of them are 59 bits.
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

type PluginRow = { company: number; kind: PluginId; link: string; ok_at: number | null; tried_at: number | null; error: string; more: number; step: Step; content_at: number; content_sent: number; items: string | null }

async function companies(reg: Registry, only?: number): Promise<{ company: Company; items: Partial<Record<PluginId, Item[]>> }[]> {
  const [list, rows] = await Promise.all([
    reg.db.prepare('SELECT id, slug, name, note, seen_at, (SELECT MAX(created_at) FROM agent_tokens t WHERE t.company = office_companies.id AND t.revoked_at = 0) AS paired_at FROM office_companies WHERE ?1 IS NULL OR id = ?1 ORDER BY created_at, id').bind(only ?? null).all<Omit<Company, 'plugins'>>(),
    reg.db.prepare('SELECT p.company, p.kind, p.link, p.ok_at, p.tried_at, p.error, p.more, p.step, p.content_at, p.content_sent, d.items FROM office_plugins p LEFT JOIN office_data d ON d.company = p.company AND d.kind = p.kind WHERE ?1 IS NULL OR p.company = ?1 ORDER BY p.kind').bind(only ?? null).all<PluginRow>(),
  ])
  const now = reg.now()
  return list.results.map((c) => {
    const items: Partial<Record<PluginId, Item[]>> = {}
    const own = rows.results.filter((r) => r.company === c.id && isPlugin(r.kind)).map((r) => {
      const found = (items[r.kind] = r.items ? (JSON.parse(r.items) as Item[]) : [])
      const counts: Partial<Record<Item['section'], number>> = {}
      for (const i of found) counts[i.section] = (counts[i.section] ?? 0) + 1
      return { kind: r.kind, link: r.link, ok_at: r.ok_at ?? 0, tried_at: r.tried_at ?? 0, error: r.error, more: !!r.more, counts, step: r.step, content_at: r.content_at, content: contentOf(r, c.seen_at), state: r.ok_at === null ? 'waiting' as const : now - r.ok_at > STALE_AFTER ? 'stale' as const : 'live' as const }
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
    await reg.db.batch(['office_data WHERE company', 'office_texts WHERE company', 'office_codes WHERE company', 'office_plugins WHERE company', 'office_companies WHERE id'].map((w) => reg.db.prepare(`DELETE FROM ${w} = ?`).bind(id)).concat(revoke(reg, id)))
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
    const [, , gone] = await reg.db.batch(['office_data', 'office_texts', 'office_plugins'].map((t) => reg.db.prepare(`DELETE FROM ${t} WHERE company = ? AND kind = ?`).bind(id, kind)))
    if (gone.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok(reg)
  } },
  // Letting words of the office out needs a new passkey login. Taking that back does not.
  { method: 'PUT', path: /^companies\/(\d+)\/plugins\/([a-z]+)\/content$/, lock: 'office.content', fresh: true, run: async (reg, [id, kind]) => {
    await change(reg, id, kind, 'office.content_on')
    await reg.db.prepare('UPDATE office_plugins SET content_at = ? WHERE company = ? AND kind = ? AND content_at = 0').bind(reg.now(), id, kind).run()
    return ok(reg)
  } },
  // Also removes what was already sent, all in one step.
  { method: 'DELETE', path: /^companies\/(\d+)\/plugins\/([a-z]+)\/content$/, run: async (reg, [id, kind]) => {
    await change(reg, id, kind, 'office.content_off')
    await reg.db.batch([
      'UPDATE office_plugins SET content_at = 0, content_sent = 0 WHERE company = ? AND kind = ?',
      "UPDATE office_data SET items = (SELECT json_group_array(json_remove(value, '$.title', '$.lead')) FROM json_each(office_data.items)) WHERE company = ? AND kind = ?",
      'DELETE FROM office_texts WHERE company = ? AND kind = ?',
    ].map((q) => reg.db.prepare(q).bind(id, kind)))
    return ok(reg)
  } },
  // The code becomes a token on the computer that runs the command, so making one needs a new passkey login.
  { method: 'POST', path: /^companies\/(\d+)\/code$/, lock: 'office.code', fresh: true, run: async (reg, [id]) => {
    await found(reg, id)
    const code = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
    const expires_at = reg.now() + CODE_LASTS
    await reg.db.prepare('INSERT INTO office_codes VALUES (?,?,?) ON CONFLICT(company) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at').bind(id, sha256(code), expires_at).run()
    return json({ code: code.replace(/(.{4})(?=.)/g, '$1-'), expires_at })
  } },
]

const revoke = (reg: Registry, company: number | string) => reg.db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE company = ? AND revoked_at = 0').bind(reg.now(), company)

/** Written before the change, so that a permission is never given without a trace. */
async function change(reg: Registry, id: string, kind: string, action: string) {
  const c = await reg.db.prepare('SELECT c.slug FROM office_companies c JOIN office_plugins p ON p.company = c.id WHERE c.id = ? AND p.kind = ?').bind(id, kind).first<{ slug: string }>()
  if (!c) throw new HttpError(404, 'not_found')
  await record(reg.db, reg.now(), 'owner', action, `${c.slug}/${kind}`)
}

/** Trades a one-time code for a token that writes for one company. The computer connected before is cut off. */
export async function pair(reg: Registry, code: unknown) {
  const typed = typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
  // Deleting is what uses it up, so two computers can not both win.
  const row = await reg.db.prepare('DELETE FROM office_codes WHERE code_hash = ? AND expires_at > ? RETURNING company').bind(sha256(typed), reg.now()).first<{ company: number }>()
  const c = row && (await reg.db.prepare('SELECT id, slug FROM office_companies WHERE id = ?').bind(row.company).first<{ id: number; slug: string }>())
  if (!c) throw new HttpError(403, 'office_code')
  await record(reg.db, reg.now(), 'agent', 'office.paired', c.slug)
  const secret = token()
  await reg.db.batch([
    revoke(reg, c.id),
    reg.db.prepare("INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes, company) VALUES (?,?,?,?,'office',?)").bind(token(9), `office ${c.slug}`, sha256(secret), reg.now(), c.id),
    reg.db.prepare('UPDATE office_companies SET seen_at = ? WHERE id = ?').bind(reg.now(), c.id),
  ])
  await reg.changed()
  return { company: c.slug, token: secret }
}

/** The connector runs. Says how it reaches each tool, and gets what each plugin may send. */
export async function hello(reg: Registry, b: Record<string, unknown>, only: number | null) {
  const c = await reg.db.prepare('SELECT id, seen_at FROM office_companies WHERE slug = ?').bind(typeof b.company === 'string' ? b.company : '').first<{ id: number; seen_at: number }>()
  if (!c || (only !== null && only !== c.id)) throw new HttpError(404, 'unknown_company')
  const { results } = await reg.db.prepare('SELECT kind, link, step, content_at FROM office_plugins WHERE company = ?').bind(c.id).all<{ kind: PluginId; link: string; step: string; content_at: number }>()
  const said = (b.steps && typeof b.steps === 'object' ? b.steps : {}) as Record<string, unknown>
  const moved = results.filter((p) => (steps as readonly unknown[]).includes(said[p.kind]) && said[p.kind] !== p.step)
  const now = reg.now()
  // It comes every minute, and each write counts.
  if (moved.length || now - c.seen_at >= 240) {
    await reg.db.batch([
      reg.db.prepare('UPDATE office_companies SET seen_at = ? WHERE id = ?').bind(now, c.id),
      ...moved.map((p) => reg.db.prepare('UPDATE office_plugins SET step = ? WHERE company = ? AND kind = ?').bind(said[p.kind] as string, c.id, p.kind)),
    ])
    await reg.changed()
  }
  return { plugins: Object.fromEntries(results.map((p) => [p.kind, { link: p.link, content: p.content_at > 0 }])) }
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

/** Rebuilds each item from known fields only, so nothing else from a work tool reaches the database. Without `content` the words are dropped here too, whatever the connector sent. */
function items(kind: PluginId, v: unknown, content: boolean): { list: Item[]; texts: Record<string, string> } {
  const bad = new HttpError(400, 'bad_snapshot')
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw bad
  const sections: readonly string[] = plugins[kind].sections
  const texts: Record<string, string> = {}
  const list = v.map((i) => {
    const ref = text(i?.ref, 80)
    if (!ref || !sections.includes(i.section)) throw bad
    const words = content ? text(i.text, MAX_TEXT) : undefined
    const item: Item = {
      section: i.section, ref, title: content ? text(i.title, 200) : undefined, lead: words?.replace(/\s+/g, ' ').slice(0, LEAD), status: text(i.status, 60), project: text(i.project, 100),
      due: typeof i.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(i.due) ? i.due : undefined,
      at: Number.isInteger(i.at) && i.at > 0 ? i.at : undefined,
      url: typeof i.url === 'string' ? webLink(i.url) ?? undefined : undefined,
    }
    if (words) texts[keyOf(item)] = words
    return item
  })
  return { list, texts }
}

/** One report of one plugin. The caller has checked the token. */
export async function receive(reg: Registry, b: Record<string, unknown>, only: number | null) {
  const { company, plugin, collected_at, error } = b
  if (!isPlugin(plugin) || typeof company !== 'string') throw new HttpError(400, 'bad_snapshot')
  const row = await reg.db.prepare('SELECT c.id, p.ok_at, p.content_at FROM office_companies c JOIN office_plugins p ON p.company = c.id AND p.kind = ?2 WHERE c.slug = ?1').bind(company, plugin).first<{ id: number; ok_at: number | null; content_at: number }>()
  if (!row || (only !== null && only !== row.id)) throw new HttpError(404, 'unknown_plugin')
  const now = reg.now()
  if (error !== undefined) {
    const code = (connectorErrors as readonly unknown[]).includes(error) ? (error as string) : 'bad_answer'
    await reg.db.prepare('UPDATE office_plugins SET tried_at = ?, error = ? WHERE company = ? AND kind = ?').bind(now, code, row.id, plugin).run()
  } else {
    const at = Math.floor(Date.parse(typeof collected_at === 'string' ? collected_at : '') / 1000)
    if (!at) throw new HttpError(400, 'bad_snapshot')
    const allowed = row.content_at > 0
    const { list, texts } = items(plugin, b.items, allowed)
    if ((row.ok_at ?? 0) > at) return // replayed or out of order
    // Each statement asks for the permission again: it can have been taken back since it was read above.
    const still = `FROM office_plugins WHERE company = ?1 AND kind = ?2 AND (content_at > 0) = ${allowed ? 1 : 0}`
    const save = (table: string, column: string, v: unknown) => reg.db.prepare(`INSERT INTO ${table} (company, kind, ${column}) SELECT ?1, ?2, ?3 ${still} ON CONFLICT(company, kind) DO UPDATE SET ${column} = excluded.${column}`).bind(row.id, plugin, JSON.stringify(v))
    await reg.db.batch([
      save('office_data', 'items', list),
      ...(allowed ? [save('office_texts', 'texts', texts)] : []),
      // A clock ahead of ours must not make a report look fresher than it is.
      reg.db.prepare(`UPDATE office_plugins SET ok_at = ?3, tried_at = ?4, error = '', more = ?5, content_sent = ?6 WHERE company = ?1 AND kind = ?2 AND (content_at > 0) = ${allowed ? 1 : 0}`)
        .bind(row.id, plugin, Math.min(at, now), now, b.more === true ? 1 : 0, allowed && b.content === true ? 1 : 0),
    ])
  }
  await reg.changed()
}

export const office: Module = {
  id: 'office',
  sources: () => [],
  read: async (reg) => {
    // A day more than the browser asks for, because its day can already be the next one.
    const day = new Date(reg.now() * 1000).toISOString().slice(0, 10)
    return { companies: (await companies(reg)).map((c) => ({ ...c.company, next: upNext(c.items, day, 4) })) }
  },
  reads: [{ path: /^companies\/(\d+)$/, run: async (reg, [id]) => {
    const [one] = await companies(reg, Number(id))
    if (!one) throw new HttpError(404, 'not_found')
    return one
  } }, { path: /^companies\/(\d+)\/plugins\/([a-z]+)\/text$/, run: async (reg, [id, kind], query) => {
    const row = await reg.db.prepare('SELECT j.value AS text FROM office_texts t, json_each(t.texts) j WHERE t.company = ? AND t.kind = ? AND j.key = ?').bind(id, kind, query.get('key') ?? '').first<{ text: string }>()
    if (!row) throw new HttpError(404, 'not_found')
    return row
  } }],
  writes,
  attention: async () => [],
}
