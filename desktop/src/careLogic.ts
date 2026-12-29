// The arithmetic of the pages about the computer, apart so that it can be tested.
import type { Found, Point } from './careTypes'

/** "4.2 GB". Decimal, as macOS counts. */
export function size(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n, u = 0
  while (v >= 999.5 && u < units.length - 1) { v /= 1000; u++ }
  return `${u > 1 && v < 99.95 ? v.toFixed(1) : Math.round(v)} ${units[u]}`
}

export const share = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0)

/** The points of a line in a box of 100 by 100, newest at the right. */
export function line(values: number[], most = 100): string {
  if (values.length < 2) return ''
  return values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(100 - share(v, most)).toFixed(1)}`).join(' ')
}

/** A day has 1440 points; a small chart needs fewer. Each is the average of its stretch. */
export function thin(points: Point[], key: 'cpu' | 'mem', n = 120): number[] {
  if (points.length <= n) return points.map((p) => p[key])
  return Array.from({ length: n }, (_, i) => {
    const part = points.slice(Math.floor((i * points.length) / n), Math.floor(((i + 1) * points.length) / n))
    return part.reduce((a, p) => a + p[key], 0) / part.length
  })
}

export const picked = (found: Found[], ids: Set<number>) => found.filter((f) => ids.has(f.id) && !f.busy)

/** The finds of each rule together, biggest rule first. */
export function byRule(found: Found[]): { rule: string; group: Found['group']; size: number; items: Found[] }[] {
  const all = new Map<string, Found[]>()
  for (const f of found) all.set(f.rule, [...(all.get(f.rule) ?? []), f])
  return [...all].map(([rule, items]) => ({ rule, group: items[0].group, items, size: items.reduce((a, f) => a + f.size, 0) })).sort((a, b) => b.size - a.size)
}

/** A step of the fan speed that stays within what the fan can do. */
export const step = (rpm: number, by: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round((Math.min(max, Math.max(min, rpm)) + by) / 100) * 100))

/** A curve rises with the temperature: changing one point pulls its neighbours along. */
export function bend(curve: [number, number][], at: number, by: number): [number, number][] {
  const to = Math.min(1, Math.max(0, Math.round((curve[at][1] + by) * 20) / 20))
  return curve.map(([t, s], i) => [t, i === at ? to : i < at ? Math.min(s, to) : Math.max(s, to)])
}

/** "~/Library/Caches" for a path under home. */
export const short = (path: string) => path.replace(/^\/Users\/[^/]+/, '~')

/** The notches of manual speed: from the slowest the fan can turn to the fastest, in even steps. */
export const notches = (min: number, max: number, count = 8) => Array.from({ length: count }, (_, i) => Math.round((min + ((max - min) * i) / (count - 1)) / 50) * 50)

/** The notch that a speed stands on, or the closest one. */
export const notch = (rpm: number, all: number[]) => all.reduce((best, v, i) => (Math.abs(v - rpm) < Math.abs(all[best] - rpm) ? i : best), 0)
