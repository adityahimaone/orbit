import { expect, test } from 'vitest'
import { move, nextSize, restore, type Widget } from './layout'

const d = (id: string): Widget => ({ id, w: 1, h: 1, hidden: false })

test('restore tolerates bad storage, bad sizes and new widgets', () => {
  expect(restore('nonsense', [d('a')]).map((w) => w.id)).toEqual(['a'])
  const out = restore('[{"id":"b","w":9,"h":2},{"id":"gone"}]', [d('a'), d('b')])
  expect(out.map((w) => [w.id, w.w, w.h])).toEqual([['b', 1, 2], ['a', 1, 1]])
})

test('move ignores out of range and sizes cycle', () => {
  expect(move([1, 2, 3], 0, 2)).toEqual([2, 3, 1])
  expect(move([1, 2], 0, -1)).toEqual([1, 2])
  expect([1, 2, 3, 4].reduce((w) => nextSize(w), d('a'))).toEqual(d('a'))
})
