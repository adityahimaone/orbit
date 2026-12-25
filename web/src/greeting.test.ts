import { expect, test } from 'vitest'
import { QUOTE_KEYS, quoteKey, timeSlot } from './greeting'

const at = (h: number) => new Date(2026, 5, 15, h, 30, 0)

test('timeSlot covers every hour of the day', () => {
  expect(timeSlot(at(0))).toBe('night')
  expect(timeSlot(at(4))).toBe('night')
  expect(timeSlot(at(5))).toBe('morning')
  expect(timeSlot(at(11))).toBe('morning')
  expect(timeSlot(at(12))).toBe('afternoon')
  expect(timeSlot(at(16))).toBe('afternoon')
  expect(timeSlot(at(17))).toBe('evening')
  expect(timeSlot(at(20))).toBe('evening')
  expect(timeSlot(at(21))).toBe('night')
  expect(timeSlot(at(23))).toBe('night')
})

test('quoteKey stays within known keys and advances on offset', () => {
  const base = QUOTE_KEYS.indexOf(quoteKey(at(9), 0))
  expect(base).toBeGreaterThanOrEqual(0)
  expect(quoteKey(at(9), 1)).toBe(QUOTE_KEYS[(base + 1) % QUOTE_KEYS.length])
  expect(quoteKey(at(9), -1)).toBe(QUOTE_KEYS[(base + QUOTE_KEYS.length - 1) % QUOTE_KEYS.length])
})
