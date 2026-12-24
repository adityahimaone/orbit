import { describe, expect, it } from 'vitest'
import { matches } from '../../web/src/pattern.ts'
import { signature } from '../src/signature.ts'

describe('patterns', () => {
  it('match with stars anywhere', () => {
    for (const [p, x] of [['a/*', 'a/b'], ['*/delete_*', 'x-1/delete_all'], ['a/b', 'a/b'], ['a/*b*c', 'a/xbybc'], ['*/*', 'a/b'], ['a/x*x', 'a/xx']]) expect(matches(p, x), `${p} ${x}`).toBe(true)
    for (const [p, x] of [['a/*', 'ab/c'], ['a/b', 'a/bc'], ['*/delete_*', 'x/undelete_all'], ['a/x*x', 'a/x'], ['a/*b*c', 'a/cb']]) expect(matches(p, x), `${p} ${x}`).toBe(false)
  })
  it('stay quick on hard input', () => {
    const start = performance.now()
    matches(`a/${'*a'.repeat(60)}b`, `a/${'a'.repeat(128)}`)
    expect(performance.now() - start).toBeLessThan(50)
  })
})

describe('short input', () => {
  it('shows required fields first, and cuts a long one', () => {
    expect(signature({ type: 'object', required: ['id'], properties: { note: { type: 'string' }, id: { type: 'integer' }, kind: { enum: ['a', 'b'] }, tags: { type: 'array', items: { type: 'string' } }, by: { anyOf: [{ type: 'string' }, { type: 'null' }] } } })).toBe('{ id: integer, note?: string, kind?: "a" | "b", tags?: string[], by?: string | null }')
    for (const odd of [null, 5, {}, { properties: 3 }, { type: 'object', properties: { a: null } }]) expect(typeof signature(odd)).toBe('string')
    expect(signature({ properties: Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`field${i}`, {}])) })).toMatch(/use describe\)$/)
  })
})
