import { expect, it } from 'vitest'
import { below, passphrase, password, passwordBits, phraseBits, SETS, strength } from './generate'
import words from './words/eff.txt?raw'

const list = words.trim().split('\n')

it('makes passwords of the asked length with every chosen kind and nothing else', () => {
  for (let i = 0; i < 200; i++) {
    const p = password(12, ['lower', 'upper', 'digits', 'symbols'])
    expect(p).toHaveLength(12)
    for (const set of Object.values(SETS)) expect([...p].some((c) => set.includes(c))).toBe(true)
    expect([...p].every((c) => Object.values(SETS).join('').includes(c))).toBe(true)
    expect(password(8, ['lower', 'digits'])).toMatch(/^[a-z0-9]{8}$/)
    expect(password(40, ['upper', 'lower', 'digits'], true)).not.toMatch(/[Il1O0o]/)
  }
  expect(password(16, [])).toBe('')
  expect(password(3, ['lower', 'upper', 'digits', 'symbols'])).toBe('')
})

it('stays in range and reaches every value', () => {
  const seen = new Set(Array.from({ length: 500 }, () => below(7)))
  expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6])
})

it('makes passphrases from the EFF list', () => {
  expect(list).toHaveLength(7776)
  expect(new Set(list).size).toBe(7776)
  const p = passphrase(list, { words: 5, separator: '.', capital: true, digit: true })
  const parts = p.split('.')
  expect(parts).toHaveLength(5)
  expect(parts.filter((w) => /\d$/.test(w))).toHaveLength(1)
  for (const w of parts) expect(list).toContain(w.replace(/\d$/, '').toLowerCase())
  expect(parts.every((w) => /^[A-Z]/.test(w))).toBe(true)
})

it('states the strength from the choices, not from the result', () => {
  expect(passwordBits(20, ['lower', 'upper', 'digits'])).toBe(119)
  expect(passwordBits(20, [])).toBe(0)
  expect(phraseBits(7776, { words: 5, separator: '-', capital: false, digit: false })).toBe(64)
  expect(phraseBits(7776, { words: 5, separator: '-', capital: true, digit: true })).toBe(70)
  expect([49, 50, 70, 100].map(strength)).toEqual(['weak', 'fair', 'strong', 'excellent'])
})
