// The input of a tool in one short line, so that an agent often needs no `describe` first.
const MAX = 300

type Schema = { type?: unknown; enum?: unknown; const?: unknown; items?: unknown; properties?: unknown; required?: unknown; anyOf?: unknown; oneOf?: unknown }

function short(v: unknown, depth: number): string {
  if (!v || typeof v !== 'object') return 'any'
  const s = v as Schema
  if (Array.isArray(s.enum)) return s.enum.length > 6 ? `${s.enum.slice(0, 6).map((x) => JSON.stringify(x)).join(' | ')} | ...` : s.enum.map((x) => JSON.stringify(x)).join(' | ')
  if (s.const !== undefined) return JSON.stringify(s.const)
  const either = s.anyOf ?? s.oneOf
  if (Array.isArray(either)) return depth > 2 ? 'any' : [...new Set(either.slice(0, 5).map((x) => short(x, depth + 1)))].join(' | ')
  if (Array.isArray(s.type)) return s.type.join(' | ')
  if (s.type === 'array') return `${s.items ? short(s.items, depth + 1) : 'any'}[]`
  if (s.type === 'object' || s.properties) {
    const p = s.properties && typeof s.properties === 'object' ? Object.entries(s.properties) : []
    if (!p.length || depth > 1) return p.length ? '{ ... }' : '{}'
    const needed = new Set(Array.isArray(s.required) ? s.required : [])
    // What must be given comes first, because the end may be cut off.
    p.sort(([a], [b]) => Number(needed.has(b)) - Number(needed.has(a)))
    return `{ ${p.map(([k, x]) => `${k}${needed.has(k) ? '' : '?'}: ${short(x, depth + 1)}`).join(', ')} }`
  }
  return typeof s.type === 'string' ? s.type : 'any'
}

export function signature(schema: unknown): string {
  const s = short(schema, 0)
  return s.length > MAX ? `${s.slice(0, MAX)}... (use describe)` : s
}
