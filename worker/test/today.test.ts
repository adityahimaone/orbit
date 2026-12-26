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
  h = await harness({ ORBIT_VAULT_KEY: 'a'.repeat(64) })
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

  it('combines multiple calendar accounts into one unified calendar, updates colours, and removes one at a time', async () => {
    const day = new Date(h.clock.now + 7 * 3600_000).toISOString().slice(0, 10)
    const now = Math.floor(h.clock.now / 1000)
    await h.db.prepare("INSERT INTO connections (id, name, url, auth, enabled, created_at) VALUES ('work-cal', 'Work', 'https://calendarmcp.googleapis.com/mcp/v1', 'none', 1, 0)").run()
    await h.db.prepare("INSERT INTO connections (id, name, url, auth, enabled, created_at) VALUES ('home-cal', 'Personal', 'https://calendarmcp.googleapis.com/mcp/v1', 'none', 1, 1)").run()
    await h.login(key)

    // Both appear as available before connecting.
    const before = await list()
    expect(before.free.map((f) => f.id)).toEqual(expect.arrayContaining(['work-cal', 'home-cal']))

    // Connect two accounts without replacing the first.
    expect((await h.call('POST', '/api/m/today/calendar', { connection: 'work-cal' })).status).toBe(200)
    h.advance(1)
    expect((await h.call('POST', '/api/m/today/calendar', { connection: 'home-cal' })).status).toBe(200)
    const both = await list()
    expect(both.calendars.map((c) => [c.id, c.name, c.color])).toEqual([['work-cal', 'Work', 0], ['home-cal', 'Personal', 1]])
    expect(both.free.map((f) => f.id)).not.toContain('work-cal')
    expect(both.free.map((f) => f.id)).not.toContain('home-cal')

    // Update colour of the second account.
    expect((await h.call('PATCH', '/api/m/today/calendar/home-cal', { color: 4 })).status).toBe(200)
    expect((await h.call('PATCH', '/api/m/today/calendar/home-cal', { color: 9 })).status).toBe(400)
    expect((await list()).calendars.find((c) => c.id === 'home-cal')?.color).toBe(4)

    // Seed sealed multi-account events and verify they merge in both Today and Calendar views.
    const { seal } = await import('../src/vault.ts')
    const { midnight } = await import('../src/today-engine.ts')
    const base = midnight(day)
    const payload = {
      accounts: {
        'work-cal': { from: base, to: base + 86400, ok_at: now, tried_at: now, error: '', events: [{ from: base + 10 * 3600, to: base + 11 * 3600, title: 'Standup', allDay: false }] },
        'home-cal': { from: base, to: base + 86400, ok_at: now, tried_at: now, error: '', events: [{ from: base + 10 * 3600 + 1800, to: base + 11 * 3600 + 1800, title: 'Dentist', allDay: false }] },
      },
    }
    await h.db.prepare("INSERT OR REPLACE INTO source_state (source, payload, ok_at, tried_at, error, logged_at) VALUES ('calendar', ?, ?, ?, '', ?)")
      .bind(JSON.stringify(await seal(h.env, 'today:calendar', 'calendar://store', JSON.stringify(payload))), now, now, now).run()

    const merged = (await h.call('GET', `/api/m/today/calendar?from=${day}&days=1`)).data
    expect(merged.events.map((e: any) => [e.title, e.account, e.accountName, e.color])).toEqual([
      ['Standup', 'work-cal', 'Work', 0],
      ['Dentist', 'home-cal', 'Personal', 4],
    ])
    expect(merged.calendars).toHaveLength(2)

    // Disconnect only one account; the other stays live with its events.
    expect((await h.call('DELETE', '/api/m/today/calendar/work-cal')).status).toBe(200)
    const afterOne = (await h.call('GET', `/api/m/today/calendar?from=${day}&days=1`)).data
    expect(afterOne.calendars.map((c: any) => c.id)).toEqual(['home-cal'])
    expect(afterOne.events.map((e: any) => e.title)).toEqual(['Dentist'])

    // Clean up.
    expect((await h.call('DELETE', '/api/m/today/calendar/home-cal')).status).toBe(200)
    expect((await list()).calendars).toEqual([])
  })

  it('is gone when the module is off', async () => {
    await h.call('PUT', '/api/modules/today', { enabled: false })
    expect((await h.call('GET', '/api/m/today/list')).status).toBe(403)
    await h.call('PUT', '/api/modules/today', { enabled: true })
  })
})
