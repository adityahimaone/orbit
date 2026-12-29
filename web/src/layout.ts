export type WidgetCols = 1 | 2 | 3 | 4
export type WidgetRows = 1 | 2 | 3
/** A piece of a widget that its settings can switch off. Source and sync time are not one: they always show. */
export type Part = 'value' | 'note' | 'chart' | 'list' | 'devices'
export type Widget = { id: string; w: WidgetCols; h: WidgetRows; hidden: boolean; title?: string; label?: string; off?: Part[] }
export const NAME_MAX = 40

export type SizePreset = { w: WidgetCols; h: WidgetRows; key: 's' | 'm' | 'w' | 'full' | 't' | 'l' | 'xl' | 'huge' }

export const WIDGET_SIZES: readonly SizePreset[] = [
  { w: 1, h: 1, key: 's' },
  { w: 2, h: 1, key: 'm' },
  { w: 3, h: 1, key: 'w' },
  { w: 4, h: 1, key: 'full' },
  { w: 1, h: 2, key: 't' },
  { w: 2, h: 2, key: 'l' },
  { w: 4, h: 2, key: 'xl' },
  { w: 4, h: 3, key: 'huge' },
]

// A widget offers only the sizes it has enough data to fill. See docs/adr/0006.
const EVERY = ['s', 'm', 'l']
const EXTRA: Record<string, string[]> = {
  issues: ['w', 'full', 'xl'], runs: ['w', 'full', 'xl'], logs: ['w', 'full', 'xl'],
  disk: ['w', 'full'], activity: ['w', 'full'], vault: ['w', 'full'], databases: ['w', 'full'], jev: ['w', 'full'],
  apps: ['t'], github: ['t'], mail: ['t'], tls: ['t'], next: ['t'], bars: ['w', 'full', 't'], memory: ['w', 'full', 't'],
}
// The device map and the topology need height, so they have lists of their own.
const ONLY: Record<string, string[]> = { map: ['t', 'l', 'xl', 'huge'], topology: ['l', 'xl', 'huge'] }
export const sizesOf = (id: string): SizePreset[] => WIDGET_SIZES.filter((s) => (ONLY[id] ?? [...EVERY, ...(EXTRA[id] ?? [])]).includes(s.key))

const NOTE: Part[] = ['value', 'note', 'chart']
const LIST: Part[] = [...NOTE, 'list']
const PARTS: Record<string, Part[]> = {
  issues: [], topology: [], map: ['value', 'devices'],
  apps: NOTE, bars: NOTE, memory: NOTE, tls: NOTE, next: NOTE, deploys: NOTE, jev: NOTE, harness: NOTE, usage: NOTE,
  disk: ['value', 'chart'], runs: ['value', 'chart'], kanban: ['value', 'chart', 'list'],
  github: LIST, activity: LIST, databases: LIST, mail: LIST, t3: LIST, tools: ['value', 'chart', 'list'], vault: LIST, logs: LIST,
}
export const partsOf = (id: string): Part[] => PARTS[id] ?? []

/** The size itself, or the nearest one this widget offers. Height counts more than width. */
export function nearest(id: string, w: WidgetCols, h: WidgetRows): SizePreset {
  const far = (s: SizePreset) => Math.abs(s.w - w) + 2 * Math.abs(s.h - h)
  return sizesOf(id).reduce((best, s) => (far(s) < far(best) ? s : best))
}

export function setSize(x: Widget, w: WidgetCols, h: WidgetRows): Widget {
  return { ...x, w, h }
}

const validCols = (v: unknown): WidgetCols => (v === 2 || v === 3 || v === 4 ? v : 1)
const validRows = (v: unknown): WidgetRows => (v === 2 || v === 3 ? v : 1)

/** Settings as they were saved, without what this widget does not have. */
function settings(id: string, p: { title?: unknown; label?: unknown; off?: unknown }): Pick<Widget, 'title' | 'label' | 'off'> {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.slice(0, NAME_MAX) : undefined)
  const title = text(p.title), label = text(p.label)
  const off = Array.isArray(p.off) ? partsOf(id).filter((x) => (p.off as unknown[]).includes(x)) : []
  return { ...(title && { title }), ...(label && { label }), ...(off.length && { off }) }
}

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
          return { id: p.id, w, h, hidden: !!p.hidden, ...settings(p.id, p) }
        })
    }
  } catch { /* start fresh */ }
  const missing = defaults.filter((d) => !list.some((x) => x.id === d.id))
  // Newly added visible defaults (such as the issues widget) surface at the front so users see them right away.
  // The device map keeps its old place, under the other widgets.
  const late = (d: Widget) => d.hidden || d.id === 'map'
  const lead = missing.filter((d) => !late(d)).map((d) => ({ ...d }))
  const tail = missing.filter(late).map((d) => ({ ...d }))
  return [...lead, ...list, ...tail]
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = list.slice()
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}
