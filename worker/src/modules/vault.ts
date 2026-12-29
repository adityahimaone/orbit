// Health of the owner's Bitwarden vault, as numbers only. The owner's own computer counts them
// (cmd/orbit-link/vault.go); Orbit can not read the vault and has no field for anything else.
import type { Item, Module, Registry, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'
import { ITEM, vaultLink } from '../../../web/src/vault.ts'
import { addMonths, parse, today } from './renewal.ts'
import { type Piece, sourceNode } from '../topology.ts'

const COUNTS = ['total', 'reused', 'weak', 'old', 'no_totp', 'plain_http', 'leaked'] as const
export type Counts = Record<Exclude<(typeof COUNTS)[number], 'leaked'>, number> & { leaked: number | null }

const DAY = 86400
const source = { name: 'bitwarden', interval: 30 * DAY, staleAfter: 30 * DAY, optional: true }

/** One unknown field or one text refuses the whole report, so a mistake can not leak a name. */
export function counts(v: Record<string, unknown>): Counts {
  const { collected_at: _, ...rest } = v
  const total = rest.total as number
  const good = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= Math.min(total, 100_000)
  if (Object.keys(rest).length !== COUNTS.length || !COUNTS.every((k) => good(rest[k]) || (k === 'leaked' && rest[k] === null))) throw new HttpError(400, 'bad_snapshot')
  return rest as Counts
}

export const saveCheck = (reg: Registry, at: number, c: Counts) =>
  reg.db.prepare(`INSERT OR REPLACE INTO vault_checks (at, ${COUNTS.join(', ')}) VALUES (?${',?'.repeat(COUNTS.length)})`).bind(at, ...COUNTS.map((k) => c[k])).run()

type Check = Counts & { at: number }
type Rotation = { id: number; url: string; label: string; due: string; every: number }

export const METRICS = ['leaked', 'reused', 'weak', 'old', 'plain_http', 'no_totp'] as const
/** The fix list, in the order to work through it. */
export const STEPS = ['leaked', 'reused', 'weak', 'plain_http', 'no_totp'] as const
/** Months until the next rotation; 0 is a single reminder. */
export const EVERY = [0, 3, 6, 12]
const LEAKS_COMMAND = 'orbit-link vault --leaks'

const pick = <T extends string>(list: readonly T[], v: string): T => {
  if (!(list as readonly string[]).includes(v)) throw new HttpError(404, 'not_found')
  return v as T
}

const latest = (reg: Registry) => reg.db.prepare('SELECT * FROM vault_checks ORDER BY at DESC LIMIT 1').first<Check>()
/** A check without --leaks says nothing about leaks, so the last one that looked still counts. */
const latestLeaks = (reg: Registry) => reg.db.prepare('SELECT at, leaked AS value FROM vault_checks WHERE leaked IS NOT NULL ORDER BY at DESC LIMIT 1').first<{ at: number; value: number }>()

async function rotations(reg: Registry) {
  const { results } = await reg.db.prepare('SELECT id, url, label, due, every FROM vault_rotations ORDER BY due, id').all<Rotation>()
  const now = parse(today(reg.now()))!
  return results.map((r) => ({ ...r, days: Math.round((parse(r.due)! - now) / 86_400_000) }))
}

async function read(reg: Registry) {
  const [history, leaks, targets, steps, state, ...firsts] = await Promise.all([
    reg.db.prepare('SELECT * FROM vault_checks ORDER BY at DESC LIMIT 60').all<Check>(),
    latestLeaks(reg),
    reg.db.prepare('SELECT metric, value FROM vault_targets').all<{ metric: string; value: number }>(),
    reg.db.prepare('SELECT step, done_at, count_then FROM vault_steps').all<{ step: string; done_at: number; count_then: number | null }>(),
    reg.state(source),
    // Progress is measured from the first number ever sent, also after it left the last 60.
    ...METRICS.map((m) => reg.db.prepare(`SELECT ${m} AS value FROM vault_checks WHERE ${m} IS NOT NULL ORDER BY at LIMIT 1`).first<{ value: number }>()),
  ])
  return {
    checks: history.results.reverse(),
    leaks,
    first: Object.fromEntries(METRICS.map((m, i) => [m, firsts[i]?.value ?? null])),
    targets: Object.fromEntries(targets.results.map((t) => [t.metric, t.value])),
    steps: Object.fromEntries(steps.results.map((s) => [s.step, { done_at: s.done_at, count_then: s.count_then }])),
    rotations: await rotations(reg),
    sources: state.tried_at ? [state] : [],
  }
}

async function attention(reg: Registry): Promise<Item[]> {
  const items: Item[] = []
  const add = (key: string, severity: Item['severity'], code: string, params: Item['params'], detail?: string) => items.push({ key: `vault:${key}`, module: 'vault', severity, code, params, detail })
  for (const r of await rotations(reg)) {
    if (r.days <= 7) add(`rotate:${r.id}:${r.due}`, r.days < 0 ? 'danger' : 'warn', r.days < 0 ? 'vault_rotate_overdue' : r.days === 0 ? 'vault_rotate_today' : 'vault_rotate_due', { name: r.label, count: Math.abs(r.days) })
  }
  const last = await latest(reg)
  if (!last) return items
  const leaks = await latestLeaks(reg)
  const days = (at: number) => Math.floor((reg.now() - at) / DAY)
  if (leaks && leaks.value > 0) add('leaked', 'danger', 'vault_leaked', { count: leaks.value })
  if (!leaks) add('leakcheck', 'warn', 'vault_leaks_never', {}, LEAKS_COMMAND)
  else if (days(leaks.at) > 30) add('leakcheck', 'warn', 'vault_leaks_old', { count: days(leaks.at) }, LEAKS_COMMAND)
  const state = await reg.state(source)
  if (state.state === 'stale') add('old', 'warn', 'vault_old', { count: days(state.ok_at) })
  return items
}

/** A reminder takes an item's ID or address, the owner's own words and a date. Any other field is refused. */
async function rotation(req: Request) {
  const b = await body(req)
  if (Object.keys(b).some((k) => !['item', 'label', 'due', 'every'].includes(k))) throw new HttpError(400, 'invalid_input')
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const item = str(b.item)
  const url = vaultLink(ITEM.test(item) ? `https://vault.bitwarden.com/#/vault?itemId=${item}` : item)
  if (!url) throw new HttpError(400, 'not_vault_link')
  const r = { url, label: str(b.label), due: str(b.due), every: b.every }
  if (!r.label || r.label.length > 40 || parse(r.due) === null || !EVERY.includes(r.every as number)) throw new HttpError(400, 'invalid_input')
  // Not a proof, only a stop for the two most likely slips: a user name that is a mail address, and a site address.
  if (/@|:\/\/|www\./i.test(r.label)) throw new HttpError(400, 'label_not_private')
  return r as { url: string; label: string; due: string; every: number }
}

const one = (r: D1Result) => {
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
  return json({ ok: true })
}

/** The same item twice would remind twice. */
const unique = async (run: Promise<D1Result>) => {
  try { return await run } catch (e) {
    if (String(e).includes('UNIQUE')) throw new HttpError(409, 'item_known')
    throw e
  }
}

const writes: Write[] = [
  { method: 'PUT', path: /^targets\/(\w+)$/, run: async (reg, [name], req) => {
    const metric = pick(METRICS, name)
    const { value } = await body(req)
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 100_000) throw new HttpError(400, 'invalid_input')
    await reg.db.prepare('INSERT INTO vault_targets VALUES (?,?) ON CONFLICT(metric) DO UPDATE SET value=excluded.value').bind(metric, value).run()
    return json({ ok: true })
  } },
  { method: 'PUT', path: /^steps\/(\w+)$/, run: async (reg, [name], req) => {
    const step = pick(STEPS, name)
    const { done } = await body(req)
    if (typeof done !== 'boolean') throw new HttpError(400, 'invalid_input')
    const then = step === 'leaked' ? (await latestLeaks(reg))?.value : (await latest(reg))?.[step]
    await (done
      ? reg.db.prepare('INSERT OR REPLACE INTO vault_steps VALUES (?,?,?)').bind(step, reg.now(), then ?? null)
      : reg.db.prepare('DELETE FROM vault_steps WHERE step = ?').bind(step)).run()
    return json({ ok: true })
  } },
  { method: 'POST', path: /^rotations$/, run: async (reg, _, req) => {
    const r = await rotation(req)
    await unique(reg.db.prepare('INSERT INTO vault_rotations (url, label, due, every) VALUES (?,?,?,?)').bind(r.url, r.label, r.due, r.every).run())
    return json({ ok: true })
  } },
  { method: 'PUT', path: /^rotations\/(\d+)$/, run: async (reg, [id], req) => {
    const r = await rotation(req)
    return one(await unique(reg.db.prepare('UPDATE vault_rotations SET url = ?, label = ?, due = ?, every = ? WHERE id = ?').bind(r.url, r.label, r.due, r.every, id).run()))
  } },
  { method: 'POST', path: /^rotations\/(\d+)\/done$/, run: async (reg, [id]) => {
    const r = await reg.db.prepare('SELECT due, every FROM vault_rotations WHERE id = ?').bind(id).first<Rotation>()
    if (!r) throw new HttpError(404, 'not_found')
    // Counted from today, the day of the change. Matching the old date makes a double click do nothing more.
    return one(await (r.every
      ? reg.db.prepare('UPDATE vault_rotations SET due = ? WHERE id = ? AND due = ?').bind(addMonths(parse(today(reg.now()))!, r.every), id, r.due)
      : reg.db.prepare('DELETE FROM vault_rotations WHERE id = ?').bind(id)).run())
  } },
  { method: 'DELETE', path: /^rotations\/(\d+)$/, run: async (reg, [id]) => one(await reg.db.prepare('DELETE FROM vault_rotations WHERE id = ?').bind(id).run()) },
]

/** For the planned browser extension: the latest numbers and their age, and nothing the owner typed. */
export async function summary(reg: Registry) {
  const [last, leaks, state] = await Promise.all([latest(reg), latestLeaks(reg), reg.state(source)])
  return {
    checked_at: last?.at ?? null,
    stale: state.state !== 'live',
    leaks_checked_at: leaks?.at ?? null,
    counts: last ? { total: last.total, reused: last.reused, weak: last.weak, old: last.old, plain_http: last.plain_http, no_totp: last.no_totp, leaked: leaks?.value ?? null } : null,
  }
}

/** Only the counts come in, so this says no more than that a report has arrived. */
async function topology(reg: Registry): Promise<Piece> {
  const state = await reg.state(source)
  if (!state.tried_at) return {}
  return {
    nodes: [{ id: 'account:bitwarden', kind: 'account', name: 'Bitwarden', href: '/passwords', ...sourceNode(state) }],
    edges: [{ from: 'module:vault', to: 'account:bitwarden', kind: 'depends' }],
  }
}

export const vault: Module = { id: 'vault', category: 'security', sources: () => [source], read, attention, settled: async () => 'ok', writes, topology }
