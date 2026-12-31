import { describe, expect, it } from 'vitest'
import en from './i18n/pages.en'
import { checks, groups } from './proof'

describe('proof', () => {
  it('has words for every check and group', () => {
    expect(new Set(checks.map((c) => c.id)).size).toBe(checks.length)
    expect(Object.keys(en.proof.checks).sort()).toEqual(checks.map((c) => c.id).sort())
    expect(Object.keys(en.proof.groups).sort()).toEqual(groups.map((g) => g.id).sort())
  })
})
