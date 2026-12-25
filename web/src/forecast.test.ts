import { describe, expect, it } from 'vitest'
import { daysUntilFull } from './forecast'

const series = (perDay: number, hours: number): [number, number][] => Array.from({ length: hours }, (_, i) => [i * 3600, 70 + (perDay * i) / 24])

describe('disk forecast', () => {
  it('says nothing without a day of rising numbers', () => {
    expect(daysUntilFull(undefined)).toBeNull()
    expect(daysUntilFull(series(1, 20))).toBeNull()
    expect(daysUntilFull(series(0, 48))).toBeNull()
    expect(daysUntilFull(series(-1, 48))).toBeNull()
    expect(daysUntilFull(series(0.1, 48))).toBeNull()
  })
  it('follows the trend', () => {
    expect(daysUntilFull(series(2, 49))).toBe(13)
  })
})
