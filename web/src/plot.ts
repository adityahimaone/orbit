// The arithmetic of Orbit's own charts: what fits, what folds and where a tile goes. No DOM, so it is tested.

/** How many rows fit. When not all do, one line is kept free for "+N more". */
export function capacity(count: number, height: number, row: number, more = 20): number {
  if (count * row <= height) return count
  return Math.max(1, Math.min(count, Math.floor((height - more) / row)))
}

/** Keeps the start and the end, because names on one computer often differ only at the end. */
export function shorten(name: string, max: number): string {
  if (name.length <= max) return name
  const tail = Math.floor((max - 1) / 3)
  return `${name.slice(0, max - 1 - tail)}…${name.slice(name.length - tail)}`
}

/** Show a label under every n-th column, so labels never touch. */
export const labelStep = (columns: number, width: number, label: number) => (width <= 0 || !columns ? 1 : Math.max(1, Math.ceil(label / (width / columns))))

export type Part = { id: string; name: string; value: number }
export type Tile = Part & { x: number; y: number; w: number; h: number; folded?: number }

/** Rectangles as close to squares as they get, largest first (Bruls, Huizing and van Wijk). */
export function squarify(items: Part[], width: number, height: number): Tile[] {
  const total = items.reduce((n, i) => n + i.value, 0)
  if (!total || width <= 0 || height <= 0) return []
  const scale = (width * height) / total
  let rest = items.map((i) => ({ ...i, area: i.value * scale })).sort((a, b) => b.area - a.area)
  const worst = (row: typeof rest, side: number) => {
    const sum = row.reduce((n, r) => n + r.area, 0)
    return Math.max((side * side * row[0].area) / (sum * sum), (sum * sum) / (side * side * row[row.length - 1].area))
  }
  const out: Tile[] = []
  let [x, y, w, h] = [0, 0, width, height]
  while (rest.length) {
    const side = Math.min(w, h)
    let n = 1
    while (n < rest.length && worst(rest.slice(0, n + 1), side) <= worst(rest.slice(0, n), side)) n++
    const row = rest.slice(0, n)
    rest = rest.slice(n)
    const thick = row.reduce((s, r) => s + r.area, 0) / side
    let at = 0
    for (const { area, ...item } of row) {
      const long = area / thick
      out.push({ ...item, ...(w >= h ? { x, y: y + at, w: thick, h: long } : { x: x + at, y, w: long, h: thick }) })
      at += long
    }
    if (w >= h) { x += thick; w -= thick } else { y += thick; h -= thick }
  }
  return out
}

/** A treemap where every tile can be hit: the smallest items fold into one tile named `other`. */
export function treemap(items: Part[], width: number, height: number, other: string, min = 26): Tile[] {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value)
  for (let keep = sorted.length; keep > 1; keep--) {
    const rest = sorted.slice(keep)
    const folded: Part[] = rest.length ? [{ id: '…', name: other, value: rest.reduce((n, r) => n + r.value, 0) }] : []
    const tiles = squarify([...sorted.slice(0, keep), ...folded], width, height)
    if (tiles.every((t) => t.w >= min && t.h >= min)) return tiles.map((t) => (t.id === '…' ? { ...t, folded: rest.length } : t))
  }
  // One item is far larger than all others together: the small ones share a strip that can still be seen.
  if (sorted.length < 2) return squarify(sorted, width, height)
  const total = sorted.reduce((n, r) => n + r.value, 0)
  const strip = Math.min(min, width / 2)
  return [
    { ...sorted[0], x: 0, y: 0, w: width - strip, h: height },
    { id: '…', name: other, value: total - sorted[0].value, x: width - strip, y: 0, w: strip, h: height, folded: sorted.length - 1 },
  ]
}

export type Bucket = { start: number; end: number; items: number[] }
/** Splits [from, to] into equal buckets and says which items fall into each. */
export function buckets(at: number[], count: number): Bucket[] {
  if (!at.length) return []
  const from = Math.min(...at), step = Math.max(60, Math.max(...at) - from + 1) / count
  const out = Array.from({ length: count }, (_, i): Bucket => ({ start: from + i * step, end: from + (i + 1) * step, items: [] }))
  at.forEach((t, i) => out[Math.min(count - 1, Math.floor((t - from) / step))].items.push(i))
  return out
}

export type FlowNode = { id: string; name: string; step: number }
export type FlowLink = { from: string; to: string; value: number }
export type FlowBlock = FlowNode & { value: number; x: number; y: number; h: number }
export type Ribbon = FlowLink & { x0: number; x1: number; y0: number; y1: number; h0: number; h1: number }

/** Heights that share `room` by value, but never less than `least`, so a name always fits in its block. */
export function heights(values: number[], room: number, least: number): number[] {
  const fixed = new Set<number>()
  for (;;) {
    const free = room - fixed.size * least
    const total = values.reduce((n, v, i) => (fixed.has(i) ? n : n + v), 0)
    const small = values.findIndex((v, i) => !fixed.has(i) && (total ? (v / total) * free : 0) < least)
    if (small < 0) return values.map((v, i) => (fixed.has(i) ? least : (v / total) * free))
    fixed.add(small)
  }
}

/** Blocks in columns with ribbons between them. The names stand in the blocks, so nothing is written on a ribbon. */
export function flowLayout(nodes: FlowNode[], links: FlowLink[], width: number, height: number, block: number, least = 24, gap = 4): { blocks: FlowBlock[]; ribbons: Ribbon[] } {
  const steps = Math.max(0, ...nodes.map((n) => n.step)) + 1
  const into = (id: string) => links.filter((l) => l.to === id).reduce((n, l) => n + l.value, 0)
  const out = (id: string) => links.filter((l) => l.from === id).reduce((n, l) => n + l.value, 0)
  const blocks = Array.from({ length: steps }, (_, step) => {
    const column = nodes.filter((n) => n.step === step).map((n) => ({ ...n, value: Math.max(into(n.id), out(n.id)) })).sort((a, b) => b.value - a.value)
    const tall = heights(column.map((n) => n.value), height - gap * (column.length - 1), least)
    let y = 0
    return column.map((n, i) => {
      const at = { ...n, x: steps > 1 ? (step * (width - block)) / (steps - 1) : 0, y, h: tall[i] }
      y += tall[i] + gap
      return at
    })
  }).flat()
  const by = new Map(blocks.map((b) => [b.id, b]))
  const used = new Map<string, number>()
  const take = (key: string, h: number) => { const y = used.get(key) ?? 0; used.set(key, y + h); return y }
  const known = links.filter((l) => by.has(l.from) && by.has(l.to))
  const ribbons = known.map((l): Ribbon => {
    const a = by.get(l.from)!, b = by.get(l.to)!
    return { ...l, x0: a.x + block, x1: b.x, y0: 0, y1: 0, h0: (l.value / a.value) * a.h, h1: (l.value / b.value) * b.h }
  })
  // Each side stacks its ribbons in the order of the other side, so they cross as little as possible.
  for (const r of [...ribbons].sort((p, q) => by.get(p.to)!.y - by.get(q.to)!.y)) r.y0 = by.get(r.from)!.y + take(`out ${r.from}`, r.h0)
  for (const r of [...ribbons].sort((p, q) => by.get(p.from)!.y - by.get(q.from)!.y)) r.y1 = by.get(r.to)!.y + take(`in ${r.to}`, r.h1)
  return { blocks, ribbons }
}

/** What fits inside a half ring that is `width` wide: the size of the number and whether the line under it fits too. */
export function dialFit(width: number, value: string, sub = ''): { size: number; value: boolean; sub: boolean } {
  const inner = width * 0.38 // the inner radius: 76 of the 200 units of the drawing
  const fits = (top: number, text: number) => top < inner && text / 2 + 4 <= Math.sqrt(inner * inner - top * top)
  const largest = Math.floor(Math.min(32, width * 0.16))
  for (const withSub of sub ? [true, false] : [false]) {
    const under = withSub ? 15 : 0
    for (let size = largest; size >= 14; size--) {
      if (fits(under + size * 1.05, value.length * size * 0.6) && (!withSub || fits(under, sub.length * 6.4))) return { size, value: true, sub: withSub }
    }
  }
  return { size: 14, value: false, sub: false }
}
