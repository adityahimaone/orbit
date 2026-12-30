import { describe, expect, it } from 'vitest'
import { ENTER, LEAVE, outline, progress } from './blob'

const card = { width: 344, height: 100, gap: 8, x: 172, icon: 52 }
/** The first point, the last one, and how far it reaches. */
const look = (d: string) => {
  const n = [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  return { first: n[0], last: n.at(-1)!, low: Math.max(...n.map((p) => p[1])), left: Math.min(...n.map((p) => p[0])), right: Math.max(...n.map((p) => p[0])) }
}

describe('a card that comes out of the menu bar', () => {
  it('ends as a card of its own size, under the bar', () => {
    const d = outline(card, 1), l = look(d)
    expect(d.endsWith('Z')).toBe(true)
    expect([l.left, l.right, l.low, l.first[1]]).toEqual([0, 344, 108, 8])
  })
  it('hangs on the bar under the icon until it lets go', () => {
    for (const x of [172, 330, 20]) for (const p of [0.02, 0.1, 0.2, 0.34, 0.5]) {
      const l = look(outline({ ...card, x }, p))
      expect([l.first[1], l.last[1]]).toEqual([0, 0])
      expect(Math.abs((l.first[0] + l.last[0]) / 2 - x)).toBeLessThan(p < 0.1 || x === 172 ? 30 : 180)
    }
  })
  it('never jumps, wherever the icon is', () => {
    for (const x of [-20, 40, 172, 360]) {
      let old = look(outline({ ...card, x }, 0))
      for (let i = 1; i <= 400; i++) {
        const d = outline({ ...card, x }, i / 400), l = look(d)
        expect(d).not.toMatch(/NaN|Infinity/)
        for (const k of ['low', 'left', 'right'] as const) expect(Math.abs(l[k] - old[k])).toBeLessThan(10)
        old = l
      }
    }
  })
  it('leaves faster than it comes', () => {
    expect([progress(0, false), progress(ENTER, false), progress(0, true), progress(LEAVE, true)]).toEqual([0, 1, 1, 0])
    expect(LEAVE).toBeLessThan(ENTER)
  })
})
