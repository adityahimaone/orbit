import { describe, expect, it } from 'vitest'
import { above, base, bend, byRule, line, notch, notches, picked, short, size, step, thin, treemap } from './careLogic'
import type { Found } from './careTypes'

const f = (id: number, rule: string, n: number, busy: string | null = null): Found => ({ id, rule, group: 'system', risk: 'safe', action: 'delete', name: `n${id}`, path: `/p${id}`, size: n, ticked: true, busy })

describe('care', () => {
  it('counts sizes as macOS does', () => {
    expect([0, 999, 1500, 4_250_000, 27_000_000_000, 245_110_000_000].map(size)).toEqual(['0 B', '999 B', '2 KB', '4.3 MB', '27.0 GB', '245 GB'])
  })
  it('draws a line only from two readings', () => {
    expect(line([5])).toBe('')
    expect(line([0, 100])).toBe('0.0,100.0 100.0,0.0')
    expect(thin(Array.from({ length: 240 }, (_, i) => ({ at: i, cpu: i % 2 ? 100 : 0, mem: 0, temp: null, down: 0, up: 0 })), 'cpu', 120)).toEqual(Array(120).fill(50))
  })
  it('adds up what a rule found and leaves out what is in use', () => {
    const all = [f(0, 'a', 1), f(1, 'b', 5), f(2, 'a', 9, 'Safari')]
    expect(byRule(all).map((r) => [r.rule, r.size])).toEqual([['a', 10], ['b', 5]])
    expect(picked(all, new Set([0, 2])).map((x) => x.id)).toEqual([0])
  })
  it('keeps the fan within range and the curve rising', () => {
    expect(step(6000, 200, 1200, 6000)).toBe(6000)
    expect(step(0, -200, 1200, 6000)).toBe(1200)
    expect(bend([[50, 0], [65, 0.4], [85, 1]], 1, -1)).toEqual([[50, 0], [65, 0], [85, 1]])
    expect(bend([[50, 0], [65, 0.4], [85, 0.5]], 0, 0.6)).toEqual([[50, 0.6], [65, 0.6], [85, 0.6]])
    expect(short('/Users/someone/Library/Caches')).toBe('~/Library/Caches')
    const win = 'C:\\Users\\someone\\Downloads\\a.iso'
    expect([short(win), base(win), above(win), base('/a/b'), above('/a/b')]).toEqual(['~\\Downloads\\a.iso', 'a.iso', 'C:\\Users\\someone\\Downloads', 'b', '/a'])
  })
  it('steps the fan from its slowest to its fastest', () => {
    const all = notches(1199, 7199)
    expect([all.length, all[0], all.at(-1)]).toEqual([8, 1200, 7200])
    expect([notch(1199, all), notch(3000, all), notch(9000, all)]).toEqual([0, 2, 7])
  })
  it('fills the map with boxes in the shares of the sizes', () => {
    const boxes = treemap([6, 6, 4, 3, 2, 2, 1], 6, 4)
    expect(boxes.map((b) => Math.round(b.w * b.h * 100) / 100)).toEqual([6, 6, 4, 3, 2, 2, 1])
    for (const b of boxes) expect([b.x >= -1e-9, b.y >= -1e-9, b.x + b.w <= 6 + 1e-9, b.y + b.h <= 4 + 1e-9]).toEqual([true, true, true, true])
    expect(treemap([], 6, 4)).toEqual([])
    expect(treemap([0, 0], 6, 4)).toEqual([])
  })
})
