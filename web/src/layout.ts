export type Widget = { id: string; wide: boolean; hidden: boolean }

/** Merges a saved layout with the known widgets, dropping unknown ids. */
export function restore(saved: string | null, ids: readonly string[]): Widget[] {
  let list: Widget[] = []
  try {
    const parsed = JSON.parse(saved ?? '[]')
    if (Array.isArray(parsed)) list = parsed.filter((w) => ids.includes(w?.id)).map((w) => ({ id: w.id, wide: !!w.wide, hidden: !!w.hidden }))
  } catch { /* start fresh */ }
  for (const id of ids) if (!list.some((w) => w.id === id)) list.push({ id, wide: false, hidden: false })
  return list
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = list.slice()
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}
