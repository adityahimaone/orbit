import { describe, expect, it } from 'vitest'
import { chunkOf, mayReload } from './recover'

const origin = 'https://orbit.example'

describe('recovery after a deploy', () => {
  it('finds the missing file, only on this site', () => {
    expect(chunkOf(`Failed to fetch dynamically imported module: ${origin}/assets/2/Devices-abc.js`, origin)).toBe(`${origin}/assets/2/Devices-abc.js`)
    expect(chunkOf('Importing a module script failed.', origin)).toBeNull()
    expect(chunkOf('Failed: https://other.example/assets/x.js', origin)).toBeNull()
    expect(chunkOf(`Failed: ${origin}/api/auth/state`, origin)).toBeNull()
  })

  it('reloads once a minute at most, and never while offline', () => {
    const now = 1_800_000_000_000
    expect(mayReload(0, now, true)).toBe(true)
    expect(mayReload(now - 5_000, now, true)).toBe(false)
    expect(mayReload(now - 61_000, now, true)).toBe(true)
    expect(mayReload(0, now, false)).toBe(false)
  })
})
