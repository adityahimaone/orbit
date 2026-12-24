import { expect, test } from 'vitest'
import { move, restore } from './layout'

test('restore tolerates bad storage and new widgets', () => {
  expect(restore('nonsense', ['a']).map((w) => w.id)).toEqual(['a'])
  expect(restore('[{"id":"b","wide":true},{"id":"gone"}]', ['a', 'b']).map((w) => w.id)).toEqual(['b', 'a'])
})

test('move ignores out of range', () => {
  expect(move([1, 2, 3], 0, 2)).toEqual([2, 3, 1])
  expect(move([1, 2], 0, -1)).toEqual([1, 2])
})
