import { describe, expect, it } from 'vitest'
import { addDays, type Candidate, dayOf, estimate, freeSlots, habits, midnight, phaseOf, plan, rank } from '../src/today-engine.ts'

const DAY = '2026-12-24'
const at = (hour: number, minute = 0) => midnight(DAY) + hour * 3600 + minute * 60
const NOW = at(9)
const item = (key: string, over: Partial<Candidate> = {}): Candidate => ({ key, kind: 'card', module: 'kanban', pattern: `card:${key}`, href: '/', since: NOW, minutes: 60, canDone: false, canCard: false, ...over })
const none = { pinned: new Set<string>(), hidden: new Set<string>(), rules: new Map() }
const keys = (list: { key: string }[]) => list.map((i) => i.key)

describe('rank', () => {
  const all = [item('later'), item('due', { due: DAY }), item('broken', { kind: 'attention', severity: 'danger' }), item('late', { due: addDays(DAY, -1) })]

  it('puts broken before overdue before due today, and says why', () => {
    const out = rank(all, none, NOW, null)
    expect(keys(out)).toEqual(['broken', 'late', 'due', 'later'])
    expect(out[0].reasons).toEqual(['broken'])
    expect(out[1].reasons).toEqual(['overdue'])
  })

  it('gives the same order for the same input, whatever the order it came in', () => {
    expect(keys(rank([...all].reverse(), none, NOW, null))).toEqual(keys(rank(all, none, NOW, null)))
  })

  it('obeys a pin and leaves out what was put off', () => {
    const out = rank(all, { ...none, pinned: new Set(['later']), hidden: new Set(['late']) }, NOW, null)
    expect(keys(out)).toEqual(['later', 'broken', 'due'])
    expect(out[0].pinned).toBe(true)
  })

  it('follows the owner\'s rules, but never hides something broken', () => {
    const rules = new Map([['card:broken', 'hide' as const], ['card:due', 'hide' as const], ['card:late', 'lower' as const], ['card:later', 'raise' as const]])
    const out = rank(all, { ...none, rules }, NOW, null)
    expect(keys(out)).toEqual(['broken', 'late', 'later'])
    expect(out[2].reasons).toContain('raised')
  })

  it('marks what came in after the plan was accepted', () => {
    const out = rank(all, none, NOW, new Set(['later', 'due', 'late']))
    expect(out.filter((i) => i.fresh).map((i) => i.key)).toEqual(['broken'])
  })
})

describe('plan', () => {
  const meeting = (from: number, to: number) => ({ from, to, title: 'Meeting', allDay: false })

  it('leaves the free hours around meetings', () => {
    expect(freeSlots(at(9), at(18), [meeting(at(14), at(15)), meeting(at(10), at(10, 30)), meeting(at(10, 15), at(11))])).toEqual([[at(9), at(10)], [at(11), at(14)], [at(15), at(18)]])
    expect(freeSlots(at(9), at(10), [{ ...meeting(at(0), at(24)), allDay: true }])).toEqual([[at(9), at(10)]])
  })

  it('fits the best first and names what does not fit', () => {
    const ranked = rank([item('a', { minutes: 60 }), item('b', { minutes: 120 }), item('c', { minutes: 45 })].map((c, i) => ({ ...c, since: NOW + i })), none, NOW, null)
    const out = plan(ranked, [meeting(at(10), at(11))], at(9), at(12))
    expect(out.blocks).toEqual([
      { from: at(9), to: at(10), key: 'a' },
      { from: at(10), to: at(11), event: 'Meeting' },
      { from: at(11), to: at(11, 45), key: 'c' },
    ])
    expect(out).toMatchObject({ overflow: ['b'], free: 120, need: 225 })
  })

  it('splits only what is longer than every gap', () => {
    const out = plan(rank([item('long', { minutes: 90 })], none, NOW, null), [meeting(at(10), at(11))], at(9), at(12))
    expect(out.blocks.filter((b) => 'key' in b)).toEqual([{ from: at(9), to: at(10), key: 'long', part: true }, { from: at(11), to: at(11, 30), key: 'long', part: true }])
    expect(out.overflow).toEqual([])
  })

  it('has no time once the day is over', () => {
    expect(plan(rank([item('a')], none, NOW, null), [], at(19), at(19)).overflow).toEqual(['a'])
  })
})

describe('days and habits', () => {
  it('reads the day and its phase in WIB', () => {
    expect(dayOf(at(0))).toBe(DAY)
    expect(dayOf(at(0) - 1)).toBe(addDays(DAY, -1))
    expect([phaseOf(at(8), 18), phaseOf(at(13), 18), phaseOf(at(18), 18), phaseOf(at(1), 18)]).toEqual(['morning', 'day', 'evening', 'evening'])
  })

  it('takes a time from a label', () => {
    expect([estimate(['ui', '30m'], 60), estimate(['2h'], 60), estimate(['1.5H'], 60), estimate(['v2'], 60)]).toEqual([30, 120, 90, 60])
  })

  it('asks about a rule only after three different days, and never twice', () => {
    const marks = ['1', '2', '3'].map((d) => ({ pattern: 'card:b', action: 'tomorrow', day: d }))
    expect(habits(marks.slice(0, 2), new Set())).toEqual([])
    expect(habits([marks[0], marks[0], marks[0]], new Set())).toEqual([])
    expect(habits(marks, new Set())).toEqual([{ pattern: 'card:b', effect: 'lower', days: 3 }])
    expect(habits(marks, new Set(['card:b']))).toEqual([])
  })
})
