import { describe, expect, it } from 'vitest'
import { type Check, count, fresh, judge, type Live, locate, merge, noStats, p95, step, uptime, weekdaysSince, wibDay } from '../src/probe.ts'

const NOW = Date.parse('2026-12-24T09:00:00Z') / 1000 // Thursday 16:00 WIB
const idx = { field: 'status', equals: 'ok', date: 'snapshot_date', days: 2 }
const run = (status: number, text = '', expect = {}, ms = 100, location = '') => judge(status, location, text, ms, expect, 2000, NOW)

describe('one check', () => {
  it('treats a redirect as a failure', () => {
    expect(run(302, '', {}, 100, 'https://example.dev')).toMatchObject({ r: 2, net: true, detail: 'HTTP 302 https://example.dev' })
  })

  it('separates a gateway error from an error of the app', () => {
    expect(run(502)).toMatchObject({ r: 2, cause: 'no_answer', net: true })
    expect(run(521)).toMatchObject({ r: 2, cause: 'no_answer', net: true })
    expect(run(500)).toMatchObject({ r: 2, cause: 'http' })
    expect(run(500).net).toBeUndefined()
    expect(run(404)).toMatchObject({ r: 2, cause: 'http' })
  })

  it('reads the content, not only the status', () => {
    expect(run(200, '{"ok":true}', { field: 'ok', equals: 'true' }).r).toBe(0)
    expect(run(200, '{"ok":false}', { field: 'ok', equals: 'true' })).toMatchObject({ r: 1, cause: 'content', detail: 'ok = false' })
    expect(run(200, '<html>', { field: 'ok', equals: 'true' })).toMatchObject({ r: 1, cause: 'content' })
    expect(run(200, 'hello', { word: 'bye' })).toMatchObject({ r: 1, cause: 'content' })
    expect(run(200, '', {}, 2500)).toMatchObject({ r: 1, cause: 'slow', detail: '2500 ms' })
  })

  it('finds old data behind a healthy answer', () => {
    const answer = (date: string) => run(200, JSON.stringify({ status: 'ok', snapshot_date: date }), idx)
    expect(answer('2026-12-23').r).toBe(0)
    expect(answer('2026-12-22').r).toBe(0)
    expect(answer('2026-12-21')).toMatchObject({ r: 1, cause: 'stale', detail: '2026-12-21' })
    expect(answer('')).toMatchObject({ r: 1, cause: 'content' })
  })

  it('counts weekdays in WIB', () => {
    const at = (iso: string) => Date.parse(iso) / 1000
    expect(weekdaysSince('2026-12-18', at('2026-12-20T16:00:00Z'))).toBe(0) // Friday data on Sunday
    expect(weekdaysSince('2026-12-18', at('2026-12-20T17:00:00Z'))).toBe(1) // already Monday in WIB
    expect(weekdaysSince('soon', NOW)).toBeNull()
    expect(wibDay(at('2026-12-20T17:00:00Z'))).toBe(at('2026-12-20T17:00:00Z'))
    expect(wibDay(at('2026-12-20T16:59:59Z'))).toBe(at('2026-12-19T17:00:00Z'))
  })
})

describe('where the problem is', () => {
  const lost: Check = { r: 2, ms: null, cause: 'no_answer', detail: '', net: true }
  const good: Check = { r: 0, ms: 50, cause: '', detail: '' }
  it.each([
    [lost, 'ok', 2, 'route'], [lost, 'bad', 2, 'app'], [lost, 'unknown', 2, 'no_answer'],
    [run(500), 'ok', 2, 'http'], [good, 'bad', 1, 'unit'], [good, 'unknown', 0, ''],
  ] as const)('%#', (check, inside, r, cause) => {
    expect(locate(check, inside)).toMatchObject({ r, cause })
  })
})

describe('states', () => {
  const C = { ok: { r: 0, ms: 50, cause: '', detail: '' }, slow: { r: 1, ms: 3000, cause: 'slow', detail: '' }, fail: { r: 2, ms: null, cause: 'no_answer', detail: '' } } as const
  const play = (...checks: (keyof typeof C)[]) => {
    let l: Live = fresh(0)
    return checks.map((c, i) => (l = step(l, C[c], 3, (i + 1) * 60)))
  }

  it('goes down on the third failure and dates it from the first', () => {
    const s = play('ok', 'fail', 'fail', 'fail')
    expect(s.map((l) => l.state)).toEqual(['up', 'up', 'up', 'down'])
    expect(s[3]).toMatchObject({ since: 120, cause: 'no_answer' })
  })

  it('needs two good checks to come back, and one blip changes nothing', () => {
    expect(play('ok', 'fail', 'fail', 'fail', 'ok', 'fail', 'ok', 'ok').map((l) => l.state)).toEqual(['up', 'up', 'up', 'down', 'down', 'down', 'down', 'up'])
    expect(play('ok', 'fail', 'ok', 'slow', 'ok').at(-1)).toMatchObject({ state: 'up', cause: '' })
  })

  it('stays unknown until there is proof', () => {
    expect(play('fail', 'fail').at(-1)!.state).toBe('unknown')
    expect(play('slow', 'slow', 'slow').at(-1)).toMatchObject({ state: 'degraded', cause: 'slow' })
  })

  it('moves from down to degraded when it answers badly, keeping the reason while down', () => {
    const s = play('fail', 'fail', 'fail', 'slow', 'slow')
    expect(s[3]).toMatchObject({ state: 'down', cause: 'no_answer' })
    expect(s[4]).toMatchObject({ state: 'degraded', cause: 'slow' })
  })
})

describe('numbers', () => {
  it('leaves maintenance out of uptime and shows how much was measured', () => {
    const s = noStats()
    for (let i = 0; i < 9; i++) count(s, 0, 100)
    count(s, 2, null)
    for (let i = 0; i < 10; i++) count(s, 3, null)
    expect(uptime(s, 40)).toEqual({ pct: 90, coverage: 50 })
    expect(uptime(noStats(), 10)).toEqual({ pct: null, coverage: 0 })
  })

  it('estimates p95 from merged histograms', () => {
    const a = noStats(), b = noStats()
    for (let i = 0; i < 90; i++) count(a, 0, 80)
    for (let i = 0; i < 10; i++) count(b, 0, 900)
    merge(a, b)
    expect(p95(a)).toBeGreaterThan(750)
    expect(p95(a)).toBeLessThanOrEqual(1000)
    expect(p95(noStats())).toBeNull()
  })
})
