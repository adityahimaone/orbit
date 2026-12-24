import { expect, test } from 'vitest'
import { age, pct, status, certDays, localize } from './format'

test('unknown is never shown as zero', () => {
  expect(pct(null)).toBe('—')
  expect(pct(0)).toBe('0%')
  expect(status({ name: 'a', os: '', online: null, load_avg: null, mem_pct: null, disk_pct: null, lat: null, lon: null, self: false })).toBe('unknown')
})

test('age', () => {
  expect(age(0, 0)).toBe('belum pernah')
  expect(age(100, 400_000)).toBe('5 mnt lalu')
})

test('server timestamps become local text and cert days are unknown without a date', () => {
  expect(localize('Terakhir terlihat 2026-12-24T06:00:00Z')).not.toContain('T06')
  expect(certDays(0, 0)).toBeNull()
})
