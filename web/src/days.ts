// Days and clock times in WIB, for the page and the Worker alike: a browser in another time
// zone still shows the owner's day.
export const OFFSET = 7 * 3600
export const ZONE = 'Asia/Jakarta'
export const dayOf = (now: number) => new Date((now + OFFSET) * 1000).toISOString().slice(0, 10)
/** The moment a day begins, in epoch seconds. */
export const midnight = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000 - OFFSET
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10)
/** Weeks begin on Monday. */
export const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7))
export const addMonths = (day: string, n: number) => {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10)
}

export type CalendarView = 'day' | 'week' | 'month'
/** The days a view shows. A month fills whole weeks. */
export function range(view: CalendarView, day: string): { from: string; days: number } {
  if (view === 'day') return { from: day, days: 1 }
  if (view === 'week') return { from: mondayOf(day), days: 7 }
  const from = mondayOf(`${day.slice(0, 7)}-01`)
  const length = (Date.parse(addMonths(day, 1)) - Date.parse(from)) / 86400_000
  return { from, days: Math.ceil(length / 7) * 7 }
}
export const move = (view: CalendarView, day: string, by: 1 | -1) => (view === 'month' ? addMonths(day, by) : addDays(day, by * (view === 'week' ? 7 : 1)))

/**
 * Puts what overlaps side by side. `least` is the shortest time a box is drawn for, so that
 * a five-minute entry stays readable and still covers nothing.
 */
export function lanes<T extends { from: number; to: number }>(list: T[], least: number): { item: T; lane: number; of: number }[] {
  const out: { item: T; lane: number; of: number }[] = []
  let group: { item: T; lane: number; of: number }[] = [], ends: number[] = []
  const close = () => { for (const g of group) g.of = ends.length; out.push(...group); group = []; ends = [] }
  for (const item of [...list].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (group.length && item.from >= Math.max(...ends)) close()
    const free = ends.findIndex((e) => e <= item.from)
    const lane = free < 0 ? ends.length : free
    ends[lane] = Math.max(item.to, item.from + least)
    group.push({ item, lane, of: 1 })
  }
  close()
  return out
}
