import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'
import { canMove, statuses } from '../../web/src/kanban.ts'

let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<typeof h.signIn>>
let board = ''
const M = '/api/m/kanban'

beforeAll(async () => {
  h = await harness()
  key = await h.signIn()
  board = (await h.call('POST', `${M}/boards`, { name: 'Orbit', emoji: '🪐' })).data.id
})
afterAll(() => h.close())

const add = async (title: string, more: object = {}) => {
  const r = await h.call('POST', `${M}/boards/${board}/cards`, { title, status: 'todo', ...more })
  expect(r.status).toBe(200)
  return r.data.id as string
}
const get = async (id: string) => (await h.call('GET', `${M}/cards/${id}`)).data
const move = async (id: string, status: string, before?: string) => h.call('POST', `${M}/cards/${id}/move`, { status, before, version: (await get(id)).version })
const column = async (status: string) => (await h.call('GET', `${M}/boards/${board}`)).data.cards.filter((c: any) => c.status === status).map((c: any) => c.title)

/** What Switchyard Studio allows, copied from its internal/tasks/service.go. */
const studio: Record<string, string[]> = {
  backlog: ['todo'], todo: ['backlog', 'blocked', 'waiting_input', 'in_progress'], blocked: ['todo', 'waiting_input'],
  in_progress: ['review', 'waiting_input', 'todo', 'blocked', 'failed'], waiting_input: ['todo', 'in_progress', 'blocked', 'review', 'failed'],
  review: ['done', 'todo', 'waiting_input'], failed: ['todo', 'waiting_input'], done: [],
}

describe('boards', () => {
  it('needs a session, the right origin and valid input', async () => {
    const cookie = h.cookie
    h.cookie = ''
    expect((await h.call('GET', `${M}/list`)).status).toBe(401)
    expect((await h.call('POST', `${M}/boards`, { name: 'x' })).status).toBe(401)
    h.cookie = cookie
    expect((await h.call('POST', `${M}/boards`, { name: 'x' }, { Origin: 'https://evil.example' })).data.error).toBe('bad_origin')
    for (const bad of [{}, { name: ' ' }, { name: 'x'.repeat(61) }, { name: 5 }]) expect((await h.call('POST', `${M}/boards`, bad)).status).toBe(400)
  })

  it('archives and brings back, and an archived board takes no new card', async () => {
    const id = (await h.call('POST', `${M}/boards`, { name: 'Old' })).data.id
    await h.call('PUT', `${M}/boards/${id}`, { name: 'Older', emoji: '', archived: true })
    expect((await h.call('POST', `${M}/boards/${id}/cards`, { title: 'a', status: 'todo' })).data.error).toBe('board_archived')
    expect((await h.call('GET', `${M}/list`)).data.boards.at(-1)).toMatchObject({ name: 'Older', archived_at: expect.any(Number) })
    await h.call('PUT', `${M}/boards/${id}`, { name: 'Older', emoji: '', archived: false })
    expect((await h.call('POST', `${M}/boards/${id}/cards`, { title: 'a', status: 'todo' })).status).toBe(200)
  })

  it('deletes a board only after a recent passkey login, and says so in the audit log', async () => {
    const id = (await h.call('POST', `${M}/boards`, { name: 'Gone' })).data.id
    const c = (await h.call('POST', `${M}/boards/${id}/cards`, { title: 'a', status: 'todo' })).data.id
    await h.call('POST', `${M}/cards/${c}/comments`, { body: 'hello' })
    h.advance(400)
    await h.call('POST', '/api/auth/ping')
    expect((await h.call('DELETE', `${M}/boards/${id}`)).data.error).toBe('reauth')
    expect((await get(c)).title).toBe('a')
    await h.login(key)
    expect((await h.call('DELETE', `${M}/boards/${id}`)).status).toBe(200)
    expect((await h.call('GET', `${M}/cards/${c}`)).status).toBe(404)
    for (const table of ['card_comments', 'card_events']) expect(await h.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE card_id = ?`).bind(c).first('n')).toBe(0)
    const audit = (await h.call('GET', '/api/audit')).data
    expect(audit.intact).toBe(true)
    expect(audit.entries).toContainEqual(expect.objectContaining({ action: 'kanban.board.delete', target: 'Gone' }))
  })
})

describe('moves', () => {
  it('has the transitions of Studio for managed cards and none for tracker cards', () => {
    for (const from of statuses) {
      for (const to of statuses) {
        expect([from, to, canMove('managed', from, to)]).toEqual([from, to, from === to || studio[from].includes(to)])
        expect(canMove('tracker', from, to)).toBe(true)
      }
    }
  })

  it('applies them on the server', async () => {
    const managed = await add('Managed', { mode: 'managed' }), tracker = await add('Tracker', { mode: 'tracker' })
    expect(await move(managed, 'done')).toMatchObject({ status: 409, data: { error: 'move_not_allowed' } })
    expect((await get(managed)).status).toBe('todo')
    for (const to of ['in_progress', 'review', 'done']) expect((await move(managed, to)).data.status).toBe(to)
    expect((await move(managed, 'todo')).status).toBe(409)
    for (const to of ['done', 'backlog', 'failed']) expect((await move(tracker, to)).data.status).toBe(to)
    await h.db.prepare('DELETE FROM cards').run()
  })

  it('keeps the order, also after many moves to the same spot', async () => {
    const [a, b, c] = [await add('A'), await add('B'), await add('C')]
    await move(c, 'todo', a)
    expect(await column('todo')).toEqual(['C', 'A', 'B'])
    for (let i = 0; i < 60; i++) await move(i % 2 ? c : a, 'todo', b) // each halves the space in front of B
    expect(await column('todo')).toEqual(['A', 'C', 'B'])
    await move(a, 'todo')
    expect(await column('todo')).toEqual(['C', 'B', 'A'])
    // A neighbour that has left the column sends the card to the end.
    await move(b, 'backlog')
    await move(c, 'todo', b)
    expect(await column('todo')).toEqual(['A', 'C'])
    expect((await get(a)).events.filter((e: any) => e.kind === 'moved')).toEqual([])
    await h.db.prepare('DELETE FROM cards').run()
  }, 30_000)

  it('refuses a move or an edit made on an old version', async () => {
    const id = await add('A')
    const { version } = await get(id)
    expect((await h.call('PATCH', `${M}/cards/${id}`, { version, title: 'B', labels: ['x', 'x'] })).status).toBe(200)
    expect((await h.call('PATCH', `${M}/cards/${id}`, { version, title: 'C' })).data.error).toBe('card_changed')
    expect((await h.call('POST', `${M}/cards/${id}/move`, { version, status: 'done' })).data.error).toBe('card_changed')
    const now = await get(id)
    expect(now).toMatchObject({ title: 'B', status: 'todo', labels: ['x'] })
    expect(now.events.map((e: any) => [e.kind, e.data])).toEqual([['edited', { fields: ['title', 'labels'] }], ['created', { to: 'todo' }]])
  })
})

describe('needs', () => {
  const need = (a: string, b: string, method = 'PUT') => h.call(method, `${M}/cards/${a}/needs/${b}`)

  it('holds a card back until what it needs is done', async () => {
    const [a, b] = [await add('First', { mode: 'tracker' }), await add('Second', { mode: 'tracker' })]
    await need(b, a)
    expect((await get(b)).status).toBe('blocked')
    expect((await move(b, 'in_progress')).data.status).toBe('blocked')
    await move(a, 'done')
    expect((await get(b)).status).toBe('todo')
    expect((await get(b)).events[0]).toMatchObject({ actor: 'orbit', kind: 'moved', data: { from: 'blocked', to: 'todo' } })
    await move(a, 'review')
    expect((await get(b)).status).toBe('blocked')
    await need(b, a, 'DELETE')
    expect((await get(b)).status).toBe('todo')
    await need(b, a)
    await h.call('DELETE', `${M}/cards/${a}`)
    expect(await get(b)).toMatchObject({ status: 'todo', needs: [] })
  })

  it('refuses a circle and a card of another board', async () => {
    const [a, b, c] = [await add('A'), await add('B'), await add('C')]
    await need(a, b)
    await need(b, c)
    for (const [x, y] of [[c, a], [b, a], [a, a]]) expect((await need(x, y)).data.error).toBe('card_cycle')
    const other = (await h.call('POST', `${M}/boards`, { name: 'Other' })).data.id
    const d = (await h.call('POST', `${M}/boards/${other}/cards`, { title: 'D', status: 'todo' })).data.id
    expect((await need(a, d)).status).toBe(400)
    expect((await h.call('POST', `${M}/boards/${board}/cards`, { title: 'E', status: 'todo', parent: d })).status).toBe(400)
  })
})

describe('cards', () => {
  it('checks every field', async () => {
    const post = (v: object) => h.call('POST', `${M}/boards/${board}/cards`, { title: 'x', status: 'todo', ...v })
    for (const bad of [{ title: '' }, { title: 'x'.repeat(201) }, { status: 'done' }, { status: 'nope' }, { mode: 'free' }, { priority: 4 }, { priority: '1' }, { due: '2026-02-30' }, { labels: 'a' }, { labels: Array.from({ length: 9 }, (_, i) => `l${i}`) }, { prompt: 'x'.repeat(20_001) }]) {
      expect([bad, (await post(bad)).status]).toEqual([bad, 400])
    }
    expect((await post({ prompt: 'x'.repeat(20_000) })).status).toBe(200)
  })

  it('keeps subtasks when their parent goes, and counts comments', async () => {
    const parent = await add('Parent'), child = await add('Child', { parent })
    expect((await get(child)).parent_id).toBe(parent)
    await h.call('POST', `${M}/cards/${parent}/comments`, { body: 'one' })
    expect((await get(parent)).comments).toMatchObject([{ author: 'owner', body: 'one' }])
    expect((await h.call('GET', `${M}/boards/${board}`)).data.cards.find((c: any) => c.id === parent).comments).toBe(1)
    await h.call('DELETE', `${M}/cards/${parent}`)
    expect((await get(child)).parent_id).toBeNull()
  })

  it('asks for attention from the due day until the card is done', async () => {
    await h.db.prepare('DELETE FROM cards').run()
    const id = await add('Pay', { due: '2026-12-24', mode: 'tracker' })
    await add('Later', { due: '2026-12-30' })
    const open = async () => (await h.call('GET', '/api/attention')).data.filter((i: any) => i.module === 'kanban')
    expect(await open()).toMatchObject([{ code: 'kanban_today', params: { name: 'Pay' } }])
    await move(id, 'done')
    expect(await open()).toEqual([])
  })

  it('answers nothing while the module is off', async () => {
    await h.call('PUT', '/api/modules/kanban', { enabled: false })
    for (const [m, p] of [['GET', 'list'], ['GET', 'find'], ['POST', 'boards']]) expect((await h.call(m, `${M}/${p}`, m === 'POST' ? { name: 'x' } : undefined)).data.error).toBe('module_off')
    await h.call('PUT', '/api/modules/kanban', { enabled: true })
  })
})
