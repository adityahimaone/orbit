// The ranking and planning rules of the Today page. No clock, no database and no model:
// the same input always gives the same order, and every place in it has a stated reason.
import { addDays, dayOf, OFFSET } from '../../web/src/days.ts'
import type { Block, Effect, Item, Kind, Phase, Reason } from '../../web/src/today.ts'

export { addDays, dayOf, midnight, OFFSET } from '../../web/src/days.ts'

export type Candidate = {
  key: string
  kind: Kind
  module: string
  /** What the owner's rules match on. Stable across days. */
  pattern: string
  code?: string
  params?: Record<string, string | number>
  title?: string
  context?: string
  href: string
  severity?: 'danger' | 'warn'
  due?: string
  /** 0 to 3, as on a card. */
  priority?: number
  /** A card's column. */
  status?: string
  level?: 'urgent' | 'important'
  since: number
  minutes: number
  /** The minutes come from the timer. */
  measured?: boolean
  /** The owner wrote a size on the card. */
  sized?: boolean
  canDone: boolean
  canCard: boolean
}

export const WEIGHT: Record<Reason, number> = {
  pinned: 1000, broken: 90, agent_waiting: 75, overdue: 70, due_today: 60, urgent_mail: 55, review: 45, warning: 40, in_progress: 35,
  important_mail: 30, due_soon: 25, pull_request: 25, priority: 10, waiting_long: 10, raised: 30, lowered: -40, jev: 15,
}
/** Gaps smaller than this are no time to start something. */
export const SLOT = 15
/** The first two are a close call when they are this near. */
export const CLOSE = 10

function reasons(c: Candidate, today: string, now: number): { reason: Reason; points: number }[] {
  const out: { reason: Reason; points: number }[] = []
  const add = (reason: Reason, times = 1) => out.push({ reason, points: WEIGHT[reason] * times })
  if (c.severity === 'danger') add('broken')
  else if (c.severity === 'warn') add('warning')
  if (c.due) {
    if (c.due < today) add('overdue')
    else if (c.due === today) add('due_today')
    else if (c.due <= addDays(today, 3)) add('due_soon')
  }
  if (c.status === 'waiting_input') add('agent_waiting')
  if (c.status === 'review') add('review')
  if (c.status === 'in_progress') add('in_progress')
  if (c.kind === 'pr') add('pull_request')
  if (c.kind === 'approval') add('agent_waiting')
  if (c.level === 'urgent') add('urgent_mail')
  if (c.level === 'important') add('important_mail')
  if (c.priority) add('priority', c.priority)
  if (now - c.since > 3 * 86400) add('waiting_long')
  return out
}

export type Choices = {
  pinned: Set<string>
  hidden: Set<string>
  rules: Map<string, Effect>
  /** The item Jev put first, when it was sure. */
  jev?: string
}

/**
 * Ranks everything that is still open. A rule of the owner can hide or move a kind of thing,
 * but never hides something broken: that would turn the page into one that lies by leaving out.
 */
export function rank(all: Candidate[], choices: Choices, now: number, accepted: Set<string> | null): Item[] {
  const today = dayOf(now)
  const out: (Item & { since: number })[] = []
  for (const c of all) {
    if (choices.hidden.has(c.key)) continue
    const rule = choices.rules.get(c.pattern)
    if (rule === 'hide' && c.severity !== 'danger') continue
    const why = reasons(c, today, now)
    const add = (reason: Reason) => why.push({ reason, points: WEIGHT[reason] })
    if (rule === 'raise') add('raised')
    if (rule === 'lower') add('lowered')
    if (choices.jev === c.key) add('jev')
    const pinned = choices.pinned.has(c.key)
    if (pinned) add('pinned')
    out.push({
      key: c.key, kind: c.kind, module: c.module, code: c.code, params: c.params, title: c.title, context: c.context, href: c.href,
      severity: c.severity, minutes: c.minutes, ...(c.measured && { measured: true }), canDone: c.canDone, canCard: c.canCard, pinned, since: c.since,
      fresh: !!accepted && !accepted.has(c.key),
      score: why.reduce((n, r) => n + r.points, 0),
      reasons: why.sort((a, b) => b.points - a.points).map((r) => r.reason),
    })
  }
  return out.sort((a, b) => b.score - a.score || a.since - b.since || (a.key < b.key ? -1 : 1)).map(({ since: _, ...i }) => i)
}

/** `free` entries are shown but take no time, such as a birthday. */
export type Busy = { from: number; to: number; title: string; allDay: boolean; free?: boolean; where?: string; join?: string; link?: string }

/** Meetings with a time that fall in a window. */
const within = (busy: Busy[], from: number, to: number) => busy.filter((b) => !b.allDay && !b.free && b.to > from && b.from < to)

/** What is left of the working window after the meetings. */
export function freeSlots(from: number, to: number, busy: Busy[]) {
  const out: [number, number][] = []
  let at = from
  for (const b of within(busy, from, to).sort((a, b) => a.from - b.from)) {
    if (b.from - at >= SLOT * 60) out.push([at, b.from])
    at = Math.max(at, b.to)
  }
  if (to - at >= SLOT * 60) out.push([at, to])
  return out
}

/**
 * Puts items into the free hours, best first. Something goes into the first gap that holds all
 * of it; only what is longer than every gap is split. What is left over is named, not squeezed in.
 */
export function plan(items: Item[], busy: Busy[], from: number, to: number) {
  const slots = freeSlots(from, to, busy)
  const free = slots.reduce((n, [a, b]) => n + Math.floor((b - a) / 60), 0)
  const blocks: Block[] = within(busy, from, to).map((b) => ({ from: b.from, to: b.to, event: b.title }))
  const overflow: string[] = []
  let need = 0
  for (const item of items) {
    need += item.minutes
    const size = item.minutes * 60
    const whole = slots.findIndex(([a, b]) => b - a >= size)
    if (whole >= 0) {
      const [a] = slots[whole]
      blocks.push({ from: a, to: a + size, key: item.key })
      slots[whole][0] = a + size
      continue
    }
    const longest = Math.max(0, ...slots.map(([a, b]) => b - a))
    const left = slots.reduce((n, [a, b]) => n + (b - a >= SLOT * 60 ? b - a : 0), 0)
    if (size <= longest || left < size) {
      overflow.push(item.key)
      continue
    }
    let rest = size
    for (const s of slots) {
      if (!rest) break
      if (s[1] - s[0] < SLOT * 60) continue
      const take = Math.min(rest, s[1] - s[0])
      blocks.push({ from: s[0], to: s[0] + take, key: item.key, part: true })
      s[0] += take
      rest -= take
    }
  }
  return { blocks: blocks.sort((a, b) => a.from - b.from), overflow, free, need }
}

/** Morning until noon, evening once the working day is over. */
export function phaseOf(now: number, end: number): Phase {
  const hour = Math.floor(((now + OFFSET) % 86400) / 3600)
  return hour >= end || hour < 4 ? 'evening' : hour < 12 ? 'morning' : 'day'
}

/** A label such as `30m` or `2h` on a card says how long it takes. */
export function estimate(labels: string[], fallback: number) {
  for (const l of labels) {
    const m = /^(\d{1,3}(?:\.\d)?)\s*(m|h)$/i.exec(l.trim())
    if (m) return Math.min(480, Math.max(5, Math.round(Number(m[1]) * (m[2].toLowerCase() === 'h' ? 60 : 1))))
  }
  return fallback
}

/** What the timer has to know of a thing: a review of a card is other work than the card. */
export const sortOf = (c: Pick<Candidate, 'kind' | 'pattern' | 'status'>) => `${c.status === 'review' || c.status === 'waiting_input' ? 'review ' : ''}${c.pattern || c.kind}`

/** Finished things of one sort before their time counts more than the setting. */
export const MEASURED = 3

/** The usual minutes per sort. The middle one is taken, so a single long day changes nothing. */
export function measured(sessions: { key: string; kind: string; minutes: number; done: number }[]) {
  const things = new Map<string, { kind: string; minutes: number; done: boolean }>()
  for (const s of sessions) {
    const id = `${s.kind} ${s.key}`, was = things.get(id)
    things.set(id, { kind: s.kind, minutes: s.minutes + (was?.minutes ?? 0), done: !!s.done || !!was?.done })
  }
  const sorts = new Map<string, number[]>()
  for (const x of things.values()) if (x.done) sorts.set(x.kind, [...(sorts.get(x.kind) ?? []), x.minutes])
  return new Map([...sorts].filter(([, all]) => all.length >= MEASURED).map(([kind, all]) => {
    all.sort((a, b) => a - b)
    const middle = (all[(all.length - 1) >> 1] + all[all.length >> 1]) / 2
    return [kind, Math.min(480, Math.max(5, Math.round(middle / 5) * 5))] as const
  }))
}

/** Days with the same kind of choice before Orbit asks whether it should be a rule. */
export const HABIT = 3
export const HABIT_DAYS = 14

export function habits(marks: { pattern: string; action: string; day: string }[], decided: Set<string>): { pattern: string; effect: Effect; days: number }[] {
  const seen = new Map<string, Set<string>>()
  for (const m of marks) {
    const effect = m.action === 'tomorrow' || m.action === 'later' ? 'lower' : m.action === 'pin' ? 'raise' : null
    if (!effect || !m.pattern || decided.has(m.pattern)) continue
    const key = `${effect} ${m.pattern}`
    seen.set(key, (seen.get(key) ?? new Set()).add(m.day))
  }
  return [...seen].filter(([, days]) => days.size >= HABIT).map(([key, days]) => {
    const [effect, pattern] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)]
    return { pattern, effect: effect as Effect, days: days.size }
  })
}
