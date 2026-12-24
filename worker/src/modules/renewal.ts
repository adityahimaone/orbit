// Manually entered subscription and domain renewal dates. Writes only to Orbit's own
// database and never pays anything.
import type { Item, Module, Registry, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'

type Row = { id: number; name: string; due: string; cycle: string; amount: string }

/** Today in the owner's time zone (WIB). */
const today = (now: number) => new Date((now + 7 * 3600) * 1000).toISOString().slice(0, 10)

const parse = (d: string) => {
  const t = Date.parse(`${d}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(t) && new Date(t).toISOString().startsWith(d) ? t : null
}

/** Moves a date one cycle ahead, clamping to the end of shorter months. */
export function next(due: string, cycle: string): string | null {
  const months = cycle === 'monthly' ? 1 : cycle === 'yearly' ? 12 : 0
  const t = parse(due)
  if (!months || t === null) return null
  const d = new Date(t)
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10)
}

async function items(reg: Registry) {
  const { results } = await reg.db.prepare('SELECT id, name, due, cycle, amount FROM renewals ORDER BY due, id').all<Row>()
  const t = parse(today(reg.now()))!
  return results.map((r) => ({ ...r, days: Math.round(((parse(r.due) ?? t) - t) / 86_400_000) }))
}

async function input(req: Request) {
  const b = await body(req)
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const i = { name: str(b.name), due: str(b.due), cycle: str(b.cycle), amount: str(b.amount) }
  if (!i.name || i.name.length > 100 || i.amount.length > 40 || parse(i.due) === null || !['once', 'monthly', 'yearly'].includes(i.cycle)) {
    throw new HttpError(400, 'isian tidak valid')
  }
  return i
}

const done = (r: D1Result) => {
  if (r.meta.changes !== 1) throw new HttpError(404, 'tidak ditemukan')
  return json({ ok: true })
}

const writes: Write[] = [
  { method: 'POST', path: /^items$/, run: async (reg, _, req) => {
    const i = await input(req)
    await reg.db.prepare('INSERT INTO renewals (name, due, cycle, amount) VALUES (?,?,?,?)').bind(i.name, i.due, i.cycle, i.amount).run()
    return json({ ok: true })
  } },
  { method: 'PUT', path: /^items\/(\d+)$/, run: async (reg, [id], req) => {
    const i = await input(req)
    return done(await reg.db.prepare('UPDATE renewals SET name = ?, due = ?, cycle = ?, amount = ? WHERE id = ?').bind(i.name, i.due, i.cycle, i.amount, id).run())
  } },
  { method: 'POST', path: /^items\/(\d+)\/renew$/, run: async (reg, [id]) => {
    const r = await reg.db.prepare('SELECT due, cycle FROM renewals WHERE id = ?').bind(id).first<Row>()
    if (!r) throw new HttpError(404, 'tidak ditemukan')
    const due = next(r.due, r.cycle)
    if (!due) throw new HttpError(400, 'item sekali bayar tidak bisa diperpanjang')
    // Matching the old date stops a double click from skipping a cycle.
    return done(await reg.db.prepare('UPDATE renewals SET due = ? WHERE id = ? AND due = ?').bind(due, id, r.due).run())
  } },
  { method: 'DELETE', path: /^items\/(\d+)$/, run: async (reg, [id]) => done(await reg.db.prepare('DELETE FROM renewals WHERE id = ?').bind(id).run()) },
]

export const renewal: Module = {
  id: 'renewal',
  sources: () => [{ name: 'renewal', interval: 3600, staleAfter: 3 * 3600, fetch: async (reg) => ({ payload: await items(reg), at: reg.now() }) }],
  read: async (reg) => ({ items: await items(reg) }),
  writes,
  attention: async (reg) => (await items(reg)).filter((i) => i.days <= 7).map((i): Item => {
    const [severity, title] = i.days < 0 ? (['danger', `${i.name} lewat ${-i.days} hari`] as const)
      : i.days === 0 ? (['danger', `${i.name} jatuh tempo hari ini`] as const)
      : (['warn', `${i.name} jatuh tempo ${i.days} hari lagi`] as const)
    return { key: `renewal:${i.id}:${i.due}`, module: 'renewal', severity, title, detail: `Input manual, ${i.due}` }
  }),
}
