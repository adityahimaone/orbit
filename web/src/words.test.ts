// Words of pages load with a page. So the frame, which is on screen before any page, must not
// use them: it would show the key instead of the word.
import { describe, expect, it } from 'vitest'
import en from './i18n/en'

const files = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.ts'], { query: '?raw', eager: true, import: 'default' }) as Record<string, string>

function resolve(from: string, to: string) {
  const parts = from.split('/').slice(0, -1)
  for (const p of to.split('/')) if (p === '..') parts.pop(); else if (p !== '.') parts.push(p)
  const base = parts.join('/')
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((f) => f in files)
}

/** Everything that is in the first load: static imports from main.tsx, types left out. */
function initial() {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const m of files[file].matchAll(/^(?:import|export)\s+(?!type )[^'"]*?from\s+'(\.[^']+)'|^import\s+'(\.[^']+)'/gm)) {
      const next = resolve(file, m[1] ?? m[2])
      if (next && !next.includes('/i18n/')) visit(next)
    }
  }
  visit('./main.tsx')
  return [...seen]
}

const has = (key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k] ?? (o as Record<string, unknown> | undefined)?.[`${k}_one`], en) !== undefined

describe('words of the first load', () => {
  it('are all in en.ts', () => {
    const files_ = initial()
    expect(files_.length).toBeGreaterThan(10)
    const missing: string[] = []
    for (const f of files_) {
      // Page descriptions in nav.ts are shown by the pages themselves.
      if (f === './nav.ts') continue
      for (const m of files[f].matchAll(/\bt\('([a-z][\w.]*)'/g)) if (!has(m[1])) missing.push(`${f}: ${m[1]}`)
      for (const m of files[f].matchAll(/\bt\(`([a-z]\w*)\.([a-z]\w*)?[.]?\$\{/g)) if (!has(m[2] ? `${m[1]}.${m[2]}` : m[1])) missing.push(`${f}: ${m[0]}`)
    }
    expect(missing).toEqual([])
  })
})
