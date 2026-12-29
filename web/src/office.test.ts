import { describe, expect, it } from 'vitest'
import { contentOf, type Item, keyOf, troubleOf, upNext } from './office'

describe('why words are there or not', () => {
  const p = { content_at: 0, content_sent: 0, ok_at: 100 }
  it('withholds until allowed, waits for the next read, then sends', () => {
    expect(contentOf(p, 90)).toBe('off')
    expect(contentOf({ ...p, content_at: 110 }, 90)).toBe('pending')
    expect(contentOf({ ...p, content_at: 110, content_sent: 1 }, 90)).toBe('on')
  })
  it('names a connector that never said hello as too old, but not one that never came', () => {
    expect(contentOf({ ...p, content_at: 110 }, 0)).toBe('old')
    expect(contentOf({ ...p, content_at: 110, ok_at: null }, 0)).toBe('pending')
  })
})

describe('what keeps items away', () => {
  const p = { state: 'waiting', step: '', error: '' } as const
  it.each([
    [p, 0, 'new'], [p, 1000, 'reading'], [{ ...p, step: 'no_vpn' }, 1000, 'no_vpn'], [{ ...p, step: 'unreachable' }, 1000, 'unreachable'], [{ ...p, step: 'no_vpn' }, 100, 'away'],
    [{ ...p, step: 'no_setup' }, 1000, 'no_setup'], [{ ...p, state: 'live', step: 'no_vpn' }, 1000, null], [{ ...p, state: 'stale' }, 0, null], [{ ...p, error: 'auth_failed' }, 1000, null],
  ] as const)('%o, seen %d: %s', (plugin, seen, want) => expect(troubleOf(plugin, seen, 1000)).toBe(want))
})

describe('up next', () => {
  const item = (section: Item['section'], ref: string, over: Partial<Item> = {}): Item => ({ section, ref, project: 'p', ...over })
  it('puts late work first and lists a review once', () => {
    const list = upNext({
      gitlab: [item('todo', '!4', { at: 9 }), item('review', '!4', { at: 5 }), item('mr', '!5'), item('todo', '#8')],
      taiga: [item('story', '#1', { due: '2027-01-03' }), item('task', '#2', { due: '2026-12-01' }), item('task', '#3', { due: '2027-01-20' }), item('issue', '#4')],
    }, '2026-12-31')
    expect(list.map((n) => `${n.reason} ${n.item.ref}`)).toEqual(['overdue #2', 'due #1', 'review !4', 'todo #8'])
  })
  it('names items so that their descriptions are found', () => expect(keyOf(item('mr', '!4'))).toBe('["mr","p","!4"]'))
})
