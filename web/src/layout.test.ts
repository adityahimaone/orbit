import { expect, test } from 'vitest'
import { move, nearest, partsOf, restore, setSize, sizesOf, type Widget } from './layout'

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

test('widget settings survive a reload, and what a widget does not have is dropped', () => {
  const saved = JSON.stringify([{ id: 'apps', w: 2, h: 1, title: 'Mine', label: '  ', off: ['note', 'list', 'nonsense'] }, { id: 'tls', w: 1, h: 1, title: 'x'.repeat(90), off: 'note' }])
  const [apps, tls] = restore(saved, [d('apps'), d('tls')])
  expect(apps).toEqual({ id: 'apps', w: 2, h: 1, hidden: false, title: 'Mine', off: ['note'] })
  expect(tls.title).toHaveLength(40)
  expect(tls.off).toBeUndefined()
})

test('the device map is added under a saved layout and offers tall sizes only', () => {
  const map: Widget = { id: 'map', w: 4, h: 3, hidden: false }
  expect(restore('[{"id":"a","w":1,"h":1}]', [d('a'), map]).map((w) => w.id)).toEqual(['a', 'map'])
  expect(sizesOf('map').map((s) => `${s.w}x${s.h}`)).toEqual(['1x2', '2x2', '4x2', '4x3'])
  expect(partsOf('map')).toEqual(['value', 'devices'])
})
