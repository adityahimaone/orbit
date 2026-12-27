import { expect, test } from 'vitest'
import { happenings } from './happenings'

test('an outage soon after a deploy names it, a later one does not', () => {
  const list = happenings([1100, 9000], [5000], [1000], 0)
  expect(list.map((h) => [h.kind, h.at, h.after?.kind])).toEqual([
    ['incident', 9000, undefined], ['restart', 5000, undefined], ['incident', 1100, 'deploy'], ['deploy', 1000, undefined],
  ])
})

test('the latest cause before the outage wins, and old entries are left out', () => {
  expect(happenings([2000], [1900], [1500], 1800)).toEqual([
    { at: 2000, kind: 'incident', after: { kind: 'restart', seconds: 100 } }, { at: 1900, kind: 'restart' },
  ])
})
