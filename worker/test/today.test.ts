import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { briefing } from '../src/modules/today.ts'
import { registryFor } from '../src/app.ts'
import type { Today } from '../../web/src/today.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
let board = ''
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
const list = async () => (await h.call('GET', '/api/m/today/list')).data as Today
const titles = (d: Today) => d.items.map((i) => i.title ?? i.code)
const add = async (title: string, over: Record<string, unknown> = {}) => {
  const { data } = await h.call('POST', `/api/m/kanban/boards/${board}/cards`, { title, status: 'todo', ...over })
  return data.id as string
}
const find = async (title: string) => (await list()).items.find((i) => i.title === title)!

beforeAll(async () => {
  h = await harness()
  key = await h.signIn()
  board = (await h.call('POST', '/api/m/kanban/boards', { name: 'Work' })).data.id
  await add('Write docs', { labels: ['30m'] })
  await add('Ship it', { due: '2026-12-24', priority: 2 })
  await add('Old idea', { status: 'backlog' })
}, 60_000)
afterAll(() => h.close())

describe('today', () => {
  it('needs a session', async () => {
    const cookie = h.cookie
    h.cookie = ''
    expect((await h.call('GET', '/api/m/today/list')).status).toBe(401)
    h.cookie = cookie
  })

  it('ranks open cards, explains the order and plans around the working day', async () => {
    const d = await list()
    expect(titles(d)).toEqual(['Ship it', 'Write docs'])
    expect(d.items[0].reasons).toEqual(['due_today', 'priority'])
    // 16:00 in Jakarta: two hours are left of the day.
    expect(d.phase).toBe('day')
    expect(d.plan).toMatchObject({ free: 120, need: 90, overflow: [], accepted: false })
    expect(d.calendar.state).toBe('none')
    expect(h.outbound.calls).toEqual([])
  })

  it('puts off until tomorrow, pins, and keeps the choice in the audit log', async () => {
    const ship = await find('Ship it')
    expect((await h.call('POST', '/api/m/today/marks', { key: ship.key, action: 'tomorrow' })).status).toBe(200)
    expect(titles(await list())).toEqual(['Write docs'])
    await h.call('POST', '/api/m/today/marks', { key: ship.key, action: 'undo' })
    const docs = await find('Write docs')
    await h.call('POST', '/api/m/today/marks', { key: docs.key, action: 'pin' })
    expect(titles(await list())).toEqual(['Write docs', 'Ship it'])
    await h.call('POST', '/api/m/today/marks', { key: docs.key, action: 'unpin' })
    const audit = (await h.call('GET', '/api/audit')).data.entries as { action: string; target: string }[]
    expect(audit.some((a) => a.action === 'module.write' && a.target === 'POST /api/m/today/marks')).toBe(true)
  })

  it('refuses what an item cannot do, and keys that are not there', async () => {
    const ship = await find('Ship it')
    expect((await h.call('POST', '/api/m/today/marks', { key: ship.key, action: 'done' })).status).toBe(400)
    expect((await h.call('POST', '/api/m/today/marks', { key: 'card:nope', action: 'pin' })).status).toBe(404)
    expect((await h.call('POST', '/api/m/today/rules', { pattern: 'card:anything', effect: 'hide' })).status).toBe(404)
  })

  it('keeps an accepted plan and puts what is new after it', async () => {
    await h.call('POST', '/api/m/today/accept')
    await add('Fix the outage', { due: '2026-12-20', priority: 3 })
    const d = await list()
    expect(d.plan.accepted).toBe(true)
    expect(d.items[0]).toMatchObject({ title: 'Fix the outage', fresh: true })
    const order = d.plan.blocks.map((b) => ('key' in b ? d.items.find((i) => i.key === b.key)!.title : b.event))
    expect(order).toEqual(['Ship it', 'Write docs'])
    await h.call('DELETE', '/api/m/today/accept')
  })

  it('learns a habit, asks, and obeys only after a yes', async () => {
    for (let day = 0; day < 3; day++) {
      const docs = await find('Write docs')
      await h.call('POST', '/api/m/today/marks', { key: docs.key, action: 'tomorrow' })
      h.advance(86400)
      await h.login(key)
    }
    const d = await list()
    expect(d.suggestions).toMatchObject([{ effect: 'lower', days: 3, kind: 'card', label: 'Work' }])
    expect(d.items.every((i) => !i.reasons.includes('lowered'))).toBe(true)
    await h.call('POST', '/api/m/today/rules', { pattern: d.suggestions[0].pattern, effect: 'lower' })
    const after = await list()
    expect(after.suggestions).toEqual([])
    expect(after.items.find((i) => i.title === 'Write docs')!.reasons).toContain('lowered')
    expect((await h.call('DELETE', `/api/m/today/rules/${after.rules[0].id}`)).status).toBe(200)
    expect((await list()).rules).toEqual([])
  })

  it('says what changed since the visit before', async () => {
    await list()
    const left = Math.floor(h.clock.now / 1000)
    h.advance(3600)
    await h.login(key)
    expect((await list()).since.at).toBe(left)
  })

  it('asks Jev only when switched on', async () => {
    expect((await h.call('POST', '/api/m/today/jev')).status).toBe(403)
  })

  it('writes a morning message without a word of mail', async () => {
    const text = await briefing(registryFor(h.env), 'en')
    expect(text).toContain('Today')
    expect(text).toContain('/today')
  })

  it('puts due cards and renewals on their days', async () => {
    const day = new Date(h.clock.now + 7 * 3600_000).toISOString().slice(0, 10)
    await h.call('POST', '/api/m/renewal/items', { name: 'Domain', due: day, cycle: 'yearly', amount: '$10' })
    await add('Due now', { due: day })
    const c = (await h.call('GET', `/api/m/today/calendar?from=${day}&days=1`)).data
    expect(c.due.map((x: any) => [x.kind, x.title, x.context])).toEqual([['card', 'Due now', 'Work'], ['renewal', 'Domain', '$10']])
    expect(c.calendar.state).toBe('none')
  })

  it('is gone when the module is off', async () => {
    await h.call('PUT', '/api/modules/today', { enabled: false })
    expect((await h.call('GET', '/api/m/today/list')).status).toBe(403)
    await h.call('PUT', '/api/modules/today', { enabled: true })
  })
})
