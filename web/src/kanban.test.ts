import { dropped, groupOf, groups, quietFor, STUCK_AFTER , mergeQueue, overlaps } from './kanban'
import { describe, expect, it } from 'vitest'
import { labelsOf, place } from './kanban'

const cards = [{ id: 'a', status: 'todo' as const }, { id: 'b', status: 'todo' as const }, { id: 'c', status: 'done' as const }]
const order = (v: typeof cards) => v.map((c) => `${c.id}:${c.status}`).join(' ')

describe('kanban', () => {
  it('shows a move before the server has answered', () => {
    expect(order(place(cards, 'b', 'todo', 'a') as typeof cards)).toBe('b:todo a:todo c:done')
    expect(order(place(cards, 'a', 'done', 'c') as typeof cards)).toBe('b:todo a:done c:done')
    expect(order(place(cards, 'a', 'done', null) as typeof cards)).toBe('b:todo c:done a:done')
    expect(place(cards, 'a', 'todo', 'a')).toBe(cards)
    expect(place(cards, 'gone', 'todo', null)).toBe(cards)
  })

  it('reads labels from text', () => {
    expect(labelsOf(' ui, api ,,ui ')).toEqual(['ui', 'api'])
  })
})

describe('board columns', () => {
  it('puts a card where its agent is', () => {
    expect(groupOf('blocked', false)).toBe('ready')
    expect(groupOf('in_progress', false)).toBe('running')
    expect(groupOf('in_progress', true)).toBe('input')
    expect(groupOf('failed', false)).toBe('done')
  })
  it('keeps the state of a card that is reordered inside its column', () => {
    expect(dropped(groups[1], 'blocked')).toBe('blocked')
    expect(dropped(groups[1], 'backlog')).toBe('todo')
  })
  it('counts the silence from the last event, or from the start', () => {
    expect(quietFor(undefined, 100, 460)).toBeGreaterThan(STUCK_AFTER)
    expect(quietFor(400, 100, 460)).toBe(60)
    expect(quietFor(undefined, 0, 460)).toBe(0)
  })
})

describe('conflicts and the merge queue', () => {
  const card = (id: string, status: 'review' | 'done', paths: string[], extra = {}) => ({ id, title: id.toUpperCase(), status, updated_at: id.charCodeAt(0), run: { machine: 'm', workspace: 'w', approved_at: status === 'done' ? 1 : 0, progress: { paths, ...extra } } })
  it('names the cards that changed the same file', () => {
    const found = overlaps([card('a', 'review', ['x', 'y']), card('b', 'done', ['y']), card('c', 'review', ['z']), card('d', 'done', ['x'], { merged: 1 })])
    expect([...found]).toEqual([['a', ['B']], ['b', ['A']]])
  })
  it('lines up what was approved and not yet merged', () => {
    expect(mergeQueue([card('b', 'done', []), card('a', 'done', []), card('c', 'review', []), card('d', 'done', [], { applied: 1 })]).map((c) => c.id)).toEqual(['a', 'b'])
  })
})
