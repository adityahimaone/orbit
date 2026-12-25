// What changed between two texts, line by line.
export type Line = { kind: 'same' | 'new' | 'old'; text: string } | { kind: 'gap'; count: number }
const AROUND = 3
/** More comparisons than this would hold up the page. The changed part then shows as removed and added whole. */
const MOST = 4_000_000

export function diff(before: string, after: string): Line[] {
  const a = before.split('\n'), b = after.split('\n')
  let head = 0, tail = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const x = a.slice(head, a.length - tail), y = b.slice(head, b.length - tail)
  const same = (text: string) => ({ kind: 'same' as const, text }), old = (text: string) => ({ kind: 'old' as const, text }), added = (text: string) => ({ kind: 'new' as const, text })
  const out: Exclude<Line, { kind: 'gap' }>[] = a.slice(0, head).map(same)
  if (x.length * y.length > MOST) out.push(...x.map(old), ...y.map(added))
  else {
    // The longest common part of what is left, from the end to the start.
    const w = y.length + 1, best = new Uint32Array((x.length + 1) * w)
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1])
    let i = 0, j = 0
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { out.push(same(x[i++])); j++ }
      else if (i < x.length && (j === y.length || best[(i + 1) * w + j] >= best[i * w + j + 1])) out.push(old(x[i++]))
      else out.push(added(y[j++]))
    }
  }
  out.push(...a.slice(a.length - tail).map(same))
  return fold(out)
}

/** Leaves out long runs that did not change, but says how many lines they have. */
function fold(lines: Exclude<Line, { kind: 'gap' }>[]) {
  const out: Line[] = []
  for (let i = 0; i < lines.length;) {
    let end = i
    while (end < lines.length && lines[end].kind === 'same') end++
    const from = i === 0 ? i : i + AROUND, to = end === lines.length ? end : end - AROUND
    if (to - from > 1) out.push(...lines.slice(i, from), { kind: 'gap', count: to - from }, ...lines.slice(to, end))
    else out.push(...lines.slice(i, end))
    i = end
    while (i < lines.length && lines[i].kind !== 'same') out.push(lines[i++])
  }
  return out
}
