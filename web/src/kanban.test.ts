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
