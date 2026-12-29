import type { About, Block, Item, LinkState, Meeting, Snapshot, Source, Today, View } from './types'

export const HARNESS: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', dsh: 'DSH', cmd: 'Command Code' }
export const harness = (id: string) => HARNESS[id] ?? id

export const cardPath = (board: string, card: string) => `/kanban?b=${encodeURIComponent(board)}&c=${encodeURIComponent(card)}`
export const cardOf = (i: Item) => (i.key.startsWith('card:') ? i.key.slice(5) : '')

export const clock = (at: number) => new Date(at * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** The meeting that runs now or comes next today. All-day entries never get here. */
export const nextMeeting = (events: Meeting[], now: number) => events.filter((e) => e.to > now).sort((a, b) => a.from - b.from)[0]

/** What this computer may do in Orbit. Offline, only what can be sent later. */
export const mayWrite = (v: View) => (v.snapshot?.access === 'write' || v.snapshot?.access === 'words') && (v.reach === 'live' || v.reach === 'offline')

/** True when the app has a newer orbit-link than the one that runs. An old one does not say when it was built. */
export const newerLink = (a: About | null, l: LinkState | null) => !!a?.engine?.built && !!l && a.engine.built > (l.built ?? 0)

/** Problems that go away by entering the address and the Access token again. */
export const wantsSetUp = (code: string) => ['not_installed', 'missing_value', 'bad_address'].includes(code)

/** True when nothing was ever set up here, as far as the app can tell. */
export const neverSetUp = (v: View, a: About | null) => v.stuck === 'not_installed' || (!v.stuck && !!a && !a.installed)

export type Reply = { options: string[]; words: string }
/** A click on an option: it replaces the other one, or joins it where several may be picked. Again takes it back. */
export const pick = (r: Reply, o: string, multiple = false): Reply => ({ ...r, options: r.options.includes(o) ? r.options.filter((x) => x !== o) : multiple ? [...r.options, o] : [o] })
export const filled = (r: Reply) => r.options.length > 0 || r.words.trim() !== ''

/** Which of the screens the popover shows. */
export function screen(v: View): 'wait' | 'hidden' | 'stopped' | 'paused' | 'refused' | 'offline' | 'main' {
  if (v.reach === 'stopped') return 'stopped'
  if (v.reach === 'paused') return 'paused'
  if (v.reach !== 'live' && v.reach !== 'offline' && v.reach !== 'starting') return 'refused'
  if (v.hidden) return 'hidden'
  if (v.snapshot) return 'main'
  return v.reach === 'offline' ? 'offline' : 'wait'
}

export type Bar = { left: number; width: number; kind: 'meeting' | 'work' }

/** The rest of the working day as shares of its width. */
export function day(t: Today, now: number) {
  const midnight = new Date(now * 1000).setHours(0, 0, 0, 0) / 1000
  const [open, close] = [midnight + t.hours[0] * 3600, midnight + t.hours[1] * 3600]
  if (now >= close || close <= open) return null
  const at = (x: number) => ((Math.min(close, Math.max(open, x)) - open) / (close - open)) * 100
  const bars: Bar[] = t.plan.blocks.map((b: Block) => ({ left: at(b.from), width: at(b.to) - at(b.from), kind: b.event === undefined ? 'work' as const : 'meeting' as const })).filter((b) => b.width > 0)
  const planned = Math.round(t.plan.blocks.reduce((n, b) => n + (b.event === undefined ? b.to - b.from : 0), 0) / 60)
  const step = Math.max(1, Math.ceil((t.hours[1] - t.hours[0]) / 4))
  const ticks: { at: number; hour: number }[] = []
  for (let h = t.hours[0]; h <= t.hours[1]; h += step) ticks.push({ at: at(midnight + h * 3600), hour: h })
  return { bars, planned, free: Math.max(0, t.plan.free - planned), now: at(now), ticks }
}

/** Since when a widget is old: null when it is not, 0 when nothing was ever read. A source that is not set up stays `never`. */
export function stale(sources: Source[]): number | null {
  const old = sources.filter((s) => s.state === 'stale')
  if (old.length) return Math.min(...old.map((s) => s.ok_at))
  return sources.length && !sources.some((s) => s.state === 'live') ? 0 : null
}

/** The days that a new card can be due, as yyyy-mm-dd. */
export function dueDays(now = new Date(), n = 8): string[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
}

export type Line = { sign: ' ' | '+' | '-'; text: string }

/** What differs between two texts, line by line, with a little of what stands around it. */
export function diff(before: string, after: string, around = 2): (Line | null)[] {
  const a = before.trimEnd().split('\n'), b = after.trimEnd().split('\n')
  // Longest common part. link.json has a few hundred lines at most.
  const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1])
  const all: Line[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { all.push({ sign: ' ', text: a[i++] }); j++ }
    else if (i < a.length && (j === b.length || len[i + 1][j] >= len[i][j + 1])) all.push({ sign: '-', text: a[i++] })
    else all.push({ sign: '+', text: b[j++] })
  }
  const near = all.map((_, k) => all.slice(Math.max(0, k - around), k + around + 1).some((l) => l.sign !== ' '))
  const out: (Line | null)[] = []
  all.forEach((l, k) => { if (near[k]) out.push(l); else if (out.length && out.at(-1) !== null) out.push(null) })
  if (out.at(-1) === null) out.pop()
  return out
}

export const urgentFirst = (s: Snapshot) => [...s.hub.needs].sort((a, b) => Number(b.severity === 'danger') - Number(a.severity === 'danger'))

/** What of a list fits what is typed: every word has to be in it. A match at the start of a word comes first. */
export function matching<T extends { label: string; also?: string }>(items: T[], typed: string): T[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  return items
    .map((item, at) => {
      const text = ` ${item.label} ${item.also ?? ''}`.toLowerCase()
      return { item, at, fits: words.every((w) => text.includes(w)), starts: words.filter((w) => text.includes(` ${w}`)).length }
    })
    .filter((x) => x.fits)
    .sort((a, b) => b.starts - a.starts || a.at - b.at)
    .map((x) => x.item)
}
