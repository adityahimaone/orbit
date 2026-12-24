export type Widget = { id: string; w: 1 | 2; h: 1 | 2; hidden: boolean }

const SIZES: [1 | 2, 1 | 2][] = [[1, 1], [2, 1], [2, 2], [1, 2]]

export function nextSize(x: Widget): Widget {
  const i = SIZES.findIndex(([w, h]) => w === x.w && h === x.h)
  const [w, h] = SIZES[(i + 1) % SIZES.length]
  return { ...x, w, h }
}

/** Merges a saved layout with the known widgets, dropping unknown ids. */
export function restore(saved: string | null, defaults: readonly Widget[]): Widget[] {
  let list: Widget[] = []
  try {
    const parsed = JSON.parse(saved ?? '[]')
    if (Array.isArray(parsed)) {
      list = parsed
        .filter((p) => defaults.some((d) => d.id === p?.id))
        .map((p) => ({ id: p.id, w: p.w === 2 ? 2 : 1, h: p.h === 2 ? 2 : 1, hidden: !!p.hidden }))
    }
  } catch { /* start fresh */ }
  for (const d of defaults) if (!list.some((x) => x.id === d.id)) list.push({ ...d })
  return list
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = list.slice()
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}
