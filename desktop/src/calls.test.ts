import { describe, expect, it } from 'vitest'

// A page that asks for a command the app does not have only fails in the built app.
const pages = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const rust = import.meta.glob('../src-tauri/src/commands.rs', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('what the pages ask for', () => {
  it('is registered in the app', () => {
    const handler = Object.values(rust)[0].split('generate_handler![')[1].split(']')[0]
    const known = new Set(handler.split(',').map((x) => x.trim().split('::').pop()))
    const asked = Object.values(pages).flatMap((text) => [...text.matchAll(/\bcall(?:<[^()]*>)?\('([a-z_]+)'/g)].map((m) => m[1]))
    expect(asked.length).toBeGreaterThan(20)
    expect(asked.filter((name) => !known.has(name))).toEqual([])
  })
})
