import { describe, expect, it } from 'vitest'
import { at, rowsOf, short, span, type TimelineRun } from './timeline'

const run = (o: Partial<TimelineRun>): TimelineRun => ({ id: 'r', card_id: 'c', board_id: 'b', board: 'B', title: 't', status: 'review', harness: 'claude', state: 'done', created_at: 100, started_at: 110, ended_at: 148, approved_at: 0, pushed_at: 0, done: 0, total: 0, ...o })

describe('timeline', () => {
  it('joins the runs of a task into one row with their milestones', () => {
    const [row] = rowsOf([run({ id: 'b', created_at: 500, started_at: 510, ended_at: 0, state: 'running', done: 1, total: 4 }), run({ approved_at: 200 })], 900)
    expect(row).toMatchObject({ runs: 2, from: 110, to: 900, live: true, progress: 0.25 })
    expect(row.milestones.map((m) => m.kind)).toEqual(['finished', 'approved'])
  })
  it('says how long a short run took', () => {
    expect(short(38)).toBe('38 s')
    expect(short(265)).toBe('4 m 25 s')
    expect(short(8700)).toBe('2 h 25 m')
  })
  it('fits every row, and places a moment in the span', () => {
    const rows = rowsOf([run({})], 1000)
    const s = span('fit', rows, 1000, 1000)
    expect(at(110, s)).toBeGreaterThan(0)
    expect(at(1000, s)).toBeLessThan(100)
    expect(span('hours', rows, 1000, 30_000)).toEqual([1200, 30_000])
  })
})
