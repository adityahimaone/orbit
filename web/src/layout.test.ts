import { expect, test } from 'vitest'
import { move, nearest, restore, setSize, sizesOf, type Widget } from './layout'

const d = (id: string, hidden = false): Widget => ({ id, w: 1, h: 1, hidden })

test('restore tolerates bad storage, bad sizes and new widgets', () => {
  expect(restore('nonsense', [d('a')]).map((w) => w.id)).toEqual(['a'])
  const out = restore('[{"id":"b","w":9,"h":2},{"id":"disk","w":3,"h":1},{"id":"gone"}]', [d('a'), d('b'), d('disk'), d('h', true)])
  expect(out.map((w) => [w.id, w.w, w.h])).toEqual([['a', 1, 1], ['b', 2, 2], ['disk', 3, 1], ['h', 1, 1]])
})

test('move ignores out of range and sizes set directly', () => {
  expect(move([1, 2, 3], 0, 2)).toEqual([2, 3, 1])
  expect(move([1, 2], 0, -1)).toEqual([1, 2])
  expect(setSize(d('a'), 4, 2)).toEqual({ id: 'a', w: 4, h: 2, hidden: false })
})

test('a size that a widget no longer offers moves to the nearest one', () => {
  const near = (id: string, w: 1 | 2 | 3 | 4, h: 1 | 2) => { const s = nearest(id, w, h); return [s.w, s.h] }
  expect(near('kanban', 4, 1)).toEqual([2, 1])
  expect(near('kanban', 4, 2)).toEqual([2, 2])
  expect(near('kanban', 1, 2)).toEqual([2, 2])
  expect(near('mail', 1, 2)).toEqual([1, 2])
  expect(near('logs', 4, 2)).toEqual([4, 2])
  expect(sizesOf('t3').map((s) => s.key)).toEqual(['s', 'm', 'l'])
})
