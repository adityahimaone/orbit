import { expect, test } from 'vitest'
import { age, pct, status } from './format'

test('unknown is never shown as zero', () => {
  expect(pct(null)).toBe('—')
  expect(pct(0)).toBe('0%')
  expect(status({ name: 'a', os: '', online: null, load_avg: null, mem_pct: null, disk_pct: null })).toBe('unknown')
})

test('age', () => {
  expect(age(0, 0)).toBe('belum pernah')
  expect(age(100, 400_000)).toBe('5 mnt lalu')
})
