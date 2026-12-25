import { describe, expect, it } from 'vitest'
import { buckets, capacity, labelStep, shorten, squarify, treemap, type FlowLink, flowLayout, heights, dialFit } from './plot'

const parts = (...v: number[]) => v.map((value, i) => ({ id: `${i}`, name: `n${i}`, value }))

describe('plot', () => {
  it('leaves room for the "more" line only when something is left out', () => {
    expect(capacity(4, 120, 30)).toBe(4)
    expect(capacity(5, 120, 30)).toBe(3)
    expect(capacity(5, 10, 30)).toBe(1)
  })

  it('keeps names apart that differ at the end', () => {
    expect(shorten('nas', 12)).toBe('nas')
    expect(shorten('production-api-gateway-eu', 14)).not.toBe(shorten('production-api-gateway-us', 14))
    expect(shorten('production-api-gateway-eu', 14)).toHaveLength(14)
  })

  it('spreads labels so that they never touch', () => {
    expect(labelStep(8, 800, 60)).toBe(1)
    expect(labelStep(8, 240, 60)).toBe(2)
    expect(labelStep(0, 0, 60)).toBe(1)
  })

  it('fills the box without overlap', () => {
    const tiles = squarify(parts(40, 30, 20, 5, 5), 300, 200)
    expect(tiles.reduce((n, t) => n + t.w * t.h, 0)).toBeCloseTo(300 * 200)
    for (const [i, a] of tiles.entries()) for (const b of tiles.slice(i + 1)) {
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      expect(w > 0.01 && h > 0.01).toBe(false)
    }
  })

  it('folds what is too small and loses nothing', () => {
    for (const set of [parts(400, 2, 1, 1), parts(9999, 1), parts(5), parts(8, 7, 6, 5, 4, 3, 2, 1)]) {
      const tiles = treemap(set, 240, 100, 'Other')
      expect(tiles.reduce((n, t) => n + t.value, 0)).toBe(set.reduce((n, t) => n + t.value, 0))
      for (const t of tiles) expect(Math.min(t.w, t.h)).toBeGreaterThanOrEqual(25.9)
    }
    expect(treemap(parts(0, 0), 240, 100, 'Other')).toEqual([])
  })

  it('puts every item in one bucket', () => {
    expect(buckets([100, 100, 100], 4).map((b) => b.items.length)).toEqual([3, 0, 0, 0])
    expect(buckets([0, 1000, 2000], 2).flatMap((b) => b.items)).toEqual([0, 1, 2])
    expect(buckets([], 3)).toEqual([])
  })
})

it('a small block in a flow still has room for its name, and the column is full', () => {
  const h = heights([1000, 1, 1], 200, 24)
  expect(h[1]).toBe(24)
  expect(h.reduce((a, b) => a + b)).toBeCloseTo(200)
})

it('blocks of a flow never overlap and ribbons stay inside their blocks', () => {
  const nodes = ['a', 'b', 'c'].map((id) => ({ id, name: id, step: 0 })).concat(['x', 'y'].map((id) => ({ id, name: id, step: 1 })))
  const links = [['a', 'x', 40], ['a', 'y', 1], ['b', 'x', 2], ['c', 'y', 1]].map(([from, to, value]) => ({ from, to, value }) as FlowLink)
  const { blocks, ribbons } = flowLayout(nodes, links, 500, 200, 120)
  for (const step of [0, 1]) {
    const column = blocks.filter((b) => b.step === step)
    column.slice(1).forEach((b, i) => expect(b.y).toBeGreaterThanOrEqual(column[i].y + column[i].h))
  }
  for (const r of ribbons) {
    const a = blocks.find((b) => b.id === r.from)!, b = blocks.find((x) => x.id === r.to)!
    expect(r.y0).toBeGreaterThanOrEqual(a.y - 0.01)
    expect(r.y0 + r.h0).toBeLessThanOrEqual(a.y + a.h + 0.01)
    expect(r.y1 + r.h1).toBeLessThanOrEqual(b.y + b.h + 0.01)
  }
})

it('the number of a dial stays inside the ring', () => {
  expect(dialFit(200, '2,118', '118 over 2,000 min')).toEqual({ size: 32, value: true, sub: true })
  expect(dialFit(120, '2,118', '118 over 2,000 min')).toMatchObject({ value: true, sub: false })
  expect(dialFit(60, '2,118')).toMatchObject({ value: false })
})
