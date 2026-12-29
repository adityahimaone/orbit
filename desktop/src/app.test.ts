import { describe, expect, it } from 'vitest'
import { check } from '../../web/src/lint.test'
import { cardOf, day, diff, dueDays, filled, mayWrite, neverSetUp, newerLink, nextMeeting, pick, screen, stale, matching } from './logic'
import type { About, Item, LinkState, Today, View } from './types'
import { all } from './words'

const view = (v: Partial<View>) => ({ reach: 'live', hidden: false, snapshot: { access: 'write' }, ...v }) as View

describe('what the popover shows', () => {
  it('never shows old numbers as live, and hides names before anything else is read', () => {
    expect(screen(view({}))).toBe('main')
    expect(screen(view({ reach: 'starting', snapshot: null }))).toBe('wait')
    expect(screen(view({ reach: 'offline' }))).toBe('main') // with the strip that says since when
    expect(screen(view({ reach: 'offline', snapshot: null }))).toBe('offline')
    expect(screen(view({ hidden: true, snapshot: null }))).toBe('hidden')
    expect(screen(view({ reach: 'stopped' }))).toBe('stopped')
    expect(screen(view({ reach: 'paused', hidden: true }))).toBe('paused')
    expect(screen(view({ reach: 'desk_off', snapshot: null }))).toBe('refused')
  })
  it('offers changes only with the permission for them', () => {
    expect(mayWrite(view({}))).toBe(true)
    expect(mayWrite(view({ snapshot: { access: 'words' } as View['snapshot'] }))).toBe(true)
    expect(mayWrite(view({ reach: 'offline' }))).toBe(true)
    expect(mayWrite(view({ reach: 'desk_off' }))).toBe(false)
    expect(mayWrite(view({ snapshot: { access: 'read' } as View['snapshot'] }))).toBe(false)
  })
})

describe('Today', () => {
  const midnight = new Date(2026, 11, 28).getTime() / 1000, at = (h: number) => midnight + h * 3600
  const today = { hours: [9, 18], plan: { free: 300, blocks: [{ from: at(10), to: at(10.5), event: '' }, { from: at(10.5), to: at(12), key: 'a' }, { from: at(19), to: at(20), event: 'x' }] } } as unknown as Today
  it('draws the working day', () => {
    const d = day(today, at(9.9))!
    expect(d.bars.map((b) => b.kind)).toEqual(['meeting', 'work'])
    expect(d.bars[0].left).toBeCloseTo(100 / 9)
    expect([d.planned, d.free, d.now]).toEqual([90, 210, expect.closeTo(10)])
    expect(d.ticks.map((t) => t.hour)).toEqual([9, 12, 15, 18])
    expect(day(today, at(18))).toBeNull()
  })
  it('finds the next meeting and the card of an item', () => {
    const e = [{ from: 200, to: 300 }, { from: 50, to: 100 }, { from: 100, to: 160 }] as Today['events']
    expect(nextMeeting(e, 120)?.from).toBe(100)
    expect(nextMeeting(e, 400)).toBeUndefined()
    expect([cardOf({ key: 'card:c_1' } as Item), cardOf({ key: 'mail:x' } as Item)]).toEqual(['c_1', ''])
  })
  it('says since when a source is old', () => {
    expect(stale([{ state: 'live', ok_at: 9 }, { state: 'never', ok_at: 0 }])).toBeNull()
    expect(stale([{ state: 'live', ok_at: 9 }, { state: 'stale', ok_at: 5 }, { state: 'stale', ok_at: 3 }])).toBe(3)
    expect(stale([{ state: 'never', ok_at: 0 }])).toBe(0)
    expect(stale([])).toBeNull()
  })
  it('counts days over the end of a month', () => expect(dueDays(new Date(2026, 11, 30), 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']))
})

it('collects the answers of a form', () => {
  const none = { options: [], words: '' }
  expect(pick(pick(none, 'a'), 'b').options).toEqual(['b'])
  expect(pick(pick(none, 'a', true), 'b', true).options).toEqual(['a', 'b'])
  expect(pick(pick(none, 'a'), 'a').options).toEqual([])
  expect([none, { ...none, words: ' ' }, { ...none, words: 'x' }, pick(none, 'a')].map(filled)).toEqual([false, false, true, true])
})

it('offers the orbit-link of the app only when it is newer', () => {
  const about = (built?: number) => ({ engine: built === undefined ? null : { version: '6', built } }) as About
  const link = (built?: number) => ({ built }) as LinkState
  expect(newerLink(about(5), link(4))).toBe(true)
  expect(newerLink(about(5), link())).toBe(true) // from before it could say so
  expect([newerLink(about(5), link(5)), newerLink(about(0), link()), newerLink(about(), link()), newerLink(about(5), null)]).toEqual([false, false, false, false])
})

it('shows what a change of link.json adds and takes away', () => {
  const lines = diff('{\n1\n2\n3\n4\n5\n6\n}\n', '{\n1\n2\n3\n4\n5\nnew\n}', 1)
  expect(lines.map((l) => (l ? l.sign + l.text : '…'))).toEqual([' 5', '-6', '+new', ' }'])
  expect(diff('a', 'a')).toEqual([])
  expect(diff('1\n2\n3\n4\n5', 'x\n2\n3\n4\ny', 0).map((l) => (l ? l.sign + l.text : '…'))).toEqual(['-1', '+x', '…', '-5', '+y'])
})

it('has both languages complete', () => {
  const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v).map((x) => `${k}.${x}`) : [k]))
  expect(keys(all.id).sort()).toEqual(keys(all.en).sort())
})

/** The same rules as in the web app: no native controls outside ui.tsx, no words in the pages. */
it('follows the UI rules', () => {
  const files = import.meta.glob('./*.tsx', { query: '?raw', eager: true, import: 'default' }) as Record<string, string>
  const own = /native <button>|native <span>/ // plain buttons with a style of their own are fine here
  expect(Object.entries(files).filter(([p]) => p !== './ui.tsx').flatMap(([p, s]) => check(p, s)).filter((x) => !own.test(x))).toEqual([])
})

it('tells a computer that was never set up from one that is stuck', () => {
  const v = (stuck: string) => ({ stuck }) as View, a = (installed: boolean) => ({ installed }) as About
  expect([neverSetUp(v(''), a(false)), neverSetUp(v('not_installed'), null)]).toEqual([true, true])
  expect([neverSetUp(v(''), a(true)), neverSetUp(v(''), null), neverSetUp(v('silent'), a(false))]).toEqual([false, false, false])
})

describe('the command bar', () => {
  it('keeps what has every word, word starts first', () => {
    const items = [{ label: 'Open costs', also: 'money' }, { label: 'Fan: Cool' }, { label: 'Scan for junk', also: 'clean cooler' }]
    expect(matching(items, 'co').map((x) => x.label)).toEqual(['Open costs', 'Fan: Cool', 'Scan for junk'])
    expect(matching(items, 'can').map((x) => x.label)).toEqual(['Scan for junk'])
    expect(matching(items, 'fan cool').map((x) => x.label)).toEqual(['Fan: Cool', 'Scan for junk'].slice(0, 1))
    expect(matching(items, '')).toHaveLength(3)
  })
})
