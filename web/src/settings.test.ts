import { beforeAll, describe, expect, it } from 'vitest'
import { coverAfter, pingGap } from './guard'
import { settingsWords } from './i18n'
import { menu } from './nav'
import { find, groups, pages, place } from './settings/menu'
import { clock, loosens, show } from './settings/words'
import type { Setting } from './types'

beforeAll(settingsWords)

const idle: Setting = { key: 'security.lock.idle', options: [60, 300, 900], default: 900, value: 300, unit: 'duration', safer: 'first', ignored: false }

describe('settings menu', () => {
  it('has a page for every group in the sidebar, and no other group', () => {
    const inMenu = menu.flatMap((g) => g.entries).find((e) => e.id === 'settings')!.children!.map((c) => c.to.split('/')[2])
    expect(Object.keys(groups)).toEqual(inMenu)
    expect(new Set(pages.map((p) => p.to)).size).toBe(pages.length)
  })

  it('finds the page of an address and of a single setting', () => {
    expect(find('/settings/security')).toMatchObject({ group: 'security', page: { id: 'lock' }, at: undefined })
    expect(find('/settings/security/pin')).toMatchObject({ page: { id: 'pin' }, at: 'pin' })
    expect(find('/settings/security/nonsense')).toMatchObject({ page: { id: 'lock' }, at: undefined })
    expect(find('/settings/nonsense')).toMatchObject({ group: 'security' })
    expect(find(place('security.lock.idle'))).toMatchObject({ group: 'security', at: 'lock', hit: 'security.lock.idle' })
  })
})

describe('settings values', () => {
  it('writes durations and words', () => {
    expect([60, 900, 3600, 86400, 0, 'off'].map((v) => show(v, 'duration'))).toEqual(['1 min', '15 min', '1 h', '24 h', 'At once', 'Off'])
    expect([clock(14, 900), clock(14, 0), clock(9, 43200), clock(9, 86400)]).toEqual(['14:15', '14:00', '21:00', '09:00, next day'])
  })

  it('asks before a looser value only', () => {
    expect([loosens(idle, 900), loosens(idle, 60), loosens(idle, 300)]).toEqual([true, false, false])
    expect(loosens({ ...idle, safer: 'last' }, 60)).toBe(true)
    expect(loosens({ ...idle, safer: undefined }, 900)).toBe(false)
  })
})

describe('lock guard', () => {
  it('reports input more often when the lock is short', () => {
    expect([60, 300, 900, 3600].map(pingGap)).toEqual([10_000, 50_000, 60_000, 60_000])
  })

  it('covers a hidden page after the shorter of the two times', () => {
    expect(coverAfter({ idle: 900, away: 'off' })).toBe(900_000)
    expect(coverAfter({ idle: 900, away: 60 })).toBe(60_000)
    expect(coverAfter({ idle: 60, away: 300 })).toBe(60_000)
    expect(coverAfter({ idle: 900, away: 0 })).toBe(0)
  })
})
