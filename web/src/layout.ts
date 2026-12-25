export type WidgetCols = 1 | 2 | 3 | 4
export type WidgetRows = 1 | 2
export type Widget = { id: string; w: WidgetCols; h: WidgetRows; hidden: boolean }

export type SizePreset = { w: WidgetCols; h: WidgetRows; key: 's' | 'm' | 'w' | 'full' | 't' | 'l' | 'xl' }

export const WIDGET_SIZES: readonly SizePreset[] = [
  { w: 1, h: 1, key: 's' },
  { w: 2, h: 1, key: 'm' },
  { w: 3, h: 1, key: 'w' },
  { w: 4, h: 1, key: 'full' },
  { w: 1, h: 2, key: 't' },
  { w: 2, h: 2, key: 'l' },
  { w: 4, h: 2, key: 'xl' },
]

// A widget offers only the sizes it has enough data to fill. See docs/adr/0006.
const EVERY = ['s', 'm', 'l']
const EXTRA: Record<string, string[]> = {
  issues: ['w', 'full', 'xl'], runs: ['w', 'full', 'xl'], logs: ['w', 'full', 'xl'],
  disk: ['w', 'full'], activity: ['w', 'full'], vault: ['w', 'full'], databases: ['w', 'full'], jev: ['w', 'full'],
  apps: ['t'], github: ['t'], mail: ['t'], tls: ['t'], next: ['t'], bars: ['t'], memory: ['t'],
}
export const sizesOf = (id: string): SizePreset[] => WIDGET_SIZES.filter((s) => EVERY.includes(s.key) || EXTRA[id]?.includes(s.key))

/** The size itself, or the nearest one this widget offers. Height counts more than width. */
export function nearest(id: string, w: WidgetCols, h: WidgetRows): SizePreset {
  const far = (s: SizePreset) => Math.abs(s.w - w) + 2 * Math.abs(s.h - h)
  return sizesOf(id).reduce((best, s) => (far(s) < far(best) ? s : best))
}

export function setSize(x: Widget, w: WidgetCols, h: WidgetRows): Widget {
  return { ...x, w, h }
}

const validCols = (v: unknown): WidgetCols => (v === 2 || v === 3 || v === 4 ? v : 1)
const validRows = (v: unknown): WidgetRows => (v === 2 ? 2 : 1)

/** Merges a saved layout with the known widgets, dropping unknown ids and sizes that are no longer offered. */
export function restore(saved: string | null, defaults: readonly Widget[]): Widget[] {
  let list: Widget[] = []
  try {
    const parsed = JSON.parse(saved ?? '[]')
    if (Array.isArray(parsed)) {
      list = parsed
        .filter((p) => defaults.some((d) => d.id === p?.id))
        .map((p) => {
          const { w, h } = nearest(p.id, validCols(p.w), validRows(p.h))
          return { id: p.id, w, h, hidden: !!p.hidden }
        })
    }
  } catch { /* start fresh */ }
  const missing = defaults.filter((d) => !list.some((x) => x.id === d.id))
  // Newly added visible defaults (such as the issues widget) surface at the front so users see them right away.
  const lead = missing.filter((d) => !d.hidden).map((d) => ({ ...d }))
  const tail = missing.filter((d) => d.hidden).map((d) => ({ ...d }))
  return [...lead, ...list, ...tail]
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = list.slice()
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}
