import { describe, expect, it } from 'vitest'
import { herdrReport } from '../src/herdr.ts'

describe('herdr report', () => {
  it('keeps only what is named', () => {
    const r = herdrReport({ herdr: 'ok', secret: 'x', sessions: [{ id: 't1', folder: 'orbit', state: 'blocked', kind: 'permission', turn: 2, since: 5, title: 'no', files: [{ path: 'a.go', add: 1, del: -3, text: 'no' }] }] })
    expect(r).toEqual({ herdr: 'ok', sessions: [{ id: 't1', folder: 'orbit', branch: '', state: 'blocked', kind: 'permission', turn: 2, since: 5, files: [{ path: 'a.go', add: 1, del: 0 }], more: 0, no_diff: false }] })
  })
  it('drops what it does not know', () => {
    expect(herdrReport({ herdr: 'maybe' })).toBeNull()
    expect(herdrReport({ herdr: 'ok', sessions: [{ id: 't1', folder: 'orbit', state: 'sleeping' }, null, 7] })?.sessions).toEqual([])
  })
})
