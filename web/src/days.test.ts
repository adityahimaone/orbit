import { describe, expect, it } from 'vitest'
import { dayOf, lanes, midnight, mondayOf, move, range } from './days'

describe('days', () => {
  it('counts in WIB', () => {
    expect(dayOf(Date.parse('2026-12-25T17:00:00Z') / 1000)).toBe('2026-12-26')
    expect(midnight('2026-12-26')).toBe(Date.parse('2026-12-25T17:00:00Z') / 1000)
  })

  it('shows whole weeks', () => {
    expect(mondayOf('2026-12-27')).toBe('2026-12-21')
    expect(range('week', '2026-12-26')).toEqual({ from: '2026-12-21', days: 7 })
    expect(range('month', '2026-12-26')).toEqual({ from: '2026-11-30', days: 35 })
    expect(range('month', '2027-02-10')).toEqual({ from: '2027-02-01', days: 28 })
    expect(range('month', '2026-08-31')).toEqual({ from: '2026-07-27', days: 42 })
  })

  it('moves without skipping a short month', () => {
    expect(move('month', '2027-01-31', 1)).toBe('2027-02-01')
    expect(move('month', '2027-01-15', -1)).toBe('2026-12-01')
    expect(move('week', '2026-12-28', 1)).toBe('2027-01-04')
  })

  it('puts overlapping entries side by side and starts over after them', () => {
    const at = (from: number, to: number) => ({ from, to })
    expect(lanes([at(0, 60), at(30, 90), at(60, 120), at(120, 180)], 10).map((l) => [l.lane, l.of])).toEqual([[0, 2], [1, 2], [0, 2], [0, 1]])
    // Two short ones after each other would be drawn over each other.
    expect(lanes([at(0, 5), at(5, 10)], 20).map((l) => [l.lane, l.of])).toEqual([[0, 2], [1, 2]])
  })
})
