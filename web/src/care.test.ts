import { expect, it } from 'vitest'
import { plan, progress, trend } from './care'
import type { VaultCheck } from './types'

const check = (at: number, over: Partial<VaultCheck>): VaultCheck => ({ at, total: 23, reused: 18, weak: 9, old: 0, no_totp: 23, plain_http: 2, leaked: null, ...over })
const checks = [check(100, { leaked: 3 }), check(200, { reused: 12 }), check(300, { reused: 10, weak: 0 })]

it('compares with the last check that looked', () => {
  expect(trend(checks, 'reused')).toEqual({ points: [[100, 18], [200, 12], [300, 10]], at: 300, now: 10, change: -2 })
  expect(trend(checks, 'leaked')).toEqual({ points: [[100, 3]], at: 100, now: 3, change: null })
  expect(trend([], 'weak')).toEqual({ points: [], at: null, now: null, change: null })
})

it('measures progress from the first number to the goal', () => {
  expect(progress(18, 9, 0)).toBe(50)
  expect(progress(18, 0, 0)).toBe(100)
  expect(progress(18, 5, 5)).toBe(100)
  expect(progress(18, 20, 0)).toBe(0)
  expect(progress(0, 2, 0)).toBe(0)
  expect(progress(null, null, 0)).toBeNull()
})

it('orders the fix list and says when a ticked step still counts', () => {
  const steps = plan(checks, { reused: { done_at: 250, count_then: 12 }, plain_http: { done_at: 400, count_then: 2 } })
  expect(steps.map((s) => s.step)).toEqual(['leaked', 'reused', 'weak', 'plain_http', 'no_totp'])
  expect(steps.map((s) => [s.done, s.still])).toEqual([[false, false], [true, true], [true, false], [true, false], [false, false]])
})
