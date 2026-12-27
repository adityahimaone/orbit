// The switches and limits of a harness on a computer, and whether a run fits them. Every way a
// run is sent asks here: a start, a retry and a run that waited for its computer.
import { ACTIVE } from './run-state.ts'
import { HttpError } from './util.ts'

export type Limits = { machine: string; harness: string; enabled: number; day: number; at_once: number; minutes: number; turns: number; budget: number; models: string; quiet_from: string; quiet_to: string; tz: string }
export type Caps = { minutes?: number; turns?: number; budget?: number }
export type Refusal = 'harness_off' | 'day_limit' | 'at_limit' | 'model_not_allowed' | 'quiet_hours'

export const limitsOf = (db: D1Database, machine: string, harness: string) => db.prepare('SELECT * FROM harness_limits WHERE machine = ? AND harness = ?').bind(machine, harness).first<Limits>()

/** "HH:MM" of a moment in a time zone. */
function clock(now: number, tz: string) {
  try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz || 'UTC' }).format(new Date(now * 1000)) } catch { return '' }
}

/** A span that ends before it starts goes over midnight. */
export const inside = (at: string, from: string, to: string) => !!from && !!to && !!at && (from <= to ? at >= from && at < to : at >= from || at < to)

/** `self` is a run that is counted already and must not count against itself. */
export async function refusal(db: D1Database, machine: string, harness: string, model: string, now: number, self = ''): Promise<Refusal | ''> {
  const l = await limitsOf(db, machine, harness)
  if (!l) return ''
  if (!l.enabled) return 'harness_off'
  const models = JSON.parse(l.models) as string[]
  if (models.length && !models.includes(model)) return 'model_not_allowed'
  if (inside(clock(now, l.tz), l.quiet_from, l.quiet_to)) return 'quiet_hours'
  const count = async (where: string, ...args: unknown[]) => (await db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE machine = ? AND harness = ? AND id <> ? AND ${where}`).bind(machine, harness, self, ...args).first<{ n: number }>())!.n
  if (l.day && (await count('created_at > ?', now - 86_400)) >= l.day) return 'day_limit'
  if (l.at_once && (await count(`state IN ${ACTIVE} AND waiting = 0`)) >= l.at_once) return 'at_limit'
  return ''
}

/** What goes along with a run, for the computer to hold the harness to. */
export async function caps(db: D1Database, machine: string, harness: string): Promise<Caps> {
  const l = await limitsOf(db, machine, harness)
  return { ...(l?.minutes ? { minutes: l.minutes } : {}), ...(l?.turns ? { turns: l.turns } : {}), ...(l?.budget ? { budget: l.budget } : {}) }
}

const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/

export async function saveLimits(db: D1Database, machine: string, harness: string, b: Record<string, unknown>) {
  const bad = () => new HttpError(400, 'invalid_input')
  const whole = (v: unknown, max: number) => { if (v === undefined || v === 0) return 0; if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > max) throw bad(); return v as number }
  const hour = (v: unknown) => { if (v === undefined || v === '') return ''; if (typeof v !== 'string' || !HOUR.test(v)) throw bad(); return v }
  if (typeof b.enabled !== 'boolean') throw bad()
  const budget = b.budget ?? 0
  if (typeof budget !== 'number' || !(budget >= 0 && budget <= 1000)) throw bad()
  const models = b.models ?? []
  if (!Array.isArray(models) || models.length > 20 || !models.every((m) => typeof m === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,59}$/.test(m))) throw bad()
  const from = hour(b.quiet_from), to = hour(b.quiet_to)
  if (!from !== !to) throw bad()
  const tz = typeof b.tz === 'string' && b.tz.length <= 60 ? b.tz : ''
  if (from && !clock(0, tz)) throw bad()
  await db.prepare(`INSERT OR REPLACE INTO harness_limits (machine, harness, enabled, day, at_once, minutes, turns, budget, models, quiet_from, quiet_to, tz) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(machine, harness, b.enabled ? 1 : 0, whole(b.day, 1000), whole(b.at_once, 8), whole(b.minutes, 360), whole(b.turns, 500), budget, JSON.stringify(models), from, to, tz).run()
}
