import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const K = '/api/m/kanban'
const source = { url: 'https://studio.example.dev/mcp', token: 'sy_read_token_123' }
let h: Awaited<ReturnType<typeof harness>>
let seen: { url: string; auth: string; redirect: string }[] = []

const task = (id: string, more: object = {}) => ({ id, title: `Task ${id}`, prompt: 'p', acceptance: '', status: 'todo', execution_mode: 'managed', executor: 'claude', model: '', blocked_by: [], created_at: Number(id.replace(/\D/g, '')) || 1, ...more })
const studio: Record<string, unknown> = {
  boards: [{ id: 'b1', name: 'Mine', emoji: '🚀' }, { id: 'b2', name: 'Fast-8 SaaS' }],
  'boards/b1/tasks': [task('t1', { status: 'done' }), task('t2', { status: 'in_progress', blocked_by: ['t1'] }), task('t3', { parent_id: 't2', execution_mode: 'tracker', status: 'in_progress' }), task('t4', { workspace: '/work/gadjian-web' }), task('t5', { status: 'weird', blocked_by: ['t4'] })],
  'boards/b2/tasks': [task('t9')],
  'tasks/t1/comments': [{ author: 'claude', body: 'shipped', created_at: 5 }, { author: 'x', body: 'see hadirr', created_at: 6 }],
  'tasks/t2/comments': null, 'tasks/t3/comments': [], 'tasks/t5/comments': [],
}

beforeAll(async () => {
  h = await harness()
  await h.signIn()
  h.outbound.handler = (url, init) => {
    const headers = init?.headers as Record<string, string>
    seen.push({ url, auth: headers.Authorization, redirect: String(init?.redirect) })
    const path = url.replace('https://studio.example.dev/api/v1/', '')
    return path in studio ? Response.json(studio[path]) : new Response(null, { status: 404 })
  }
})
afterAll(() => h.close())

const post = (path: string, more: object = {}) => h.call('POST', `${K}/studio/${path}`, { ...source, ...more })

describe('import from Studio', () => {
  it('shows what it would copy and leaves office work out', async () => {
    const r = await post('preview')
    expect(r.data).toEqual({ office: 1, boards: [{ id: 'b1', name: 'Mine', cards: 4, left_out: 1, here: 0 }] })
    expect(seen.every((s) => s.url.startsWith('https://studio.example.dev/api/v1/') && s.auth === `Bearer ${source.token}` && s.redirect === 'manual')).toBe(true)
    expect((await post('import', { board: 'b2' })).status).toBe(404)
  })

  it('copies cards, needs, subtasks and comments once, and does not overwrite', async () => {
    const first = (await post('import', { board: 'b1' })).data
    expect(first).toMatchObject({ added: 4, total: 4, needs: 1 })
    expect((await post('comments', { board: 'b1' })).data).toMatchObject({ added: 1, next: null })
    let cards = (await h.call('GET', `${K}/boards/${first.board}`)).data.cards
    expect(cards.map((c: any) => [c.title, c.status, c.mode, c.harness])).toEqual([
      ['Task t1', 'done', 'managed', 'claude'], ['Task t2', 'todo', 'managed', 'claude'], ['Task t3', 'in_progress', 'tracker', 'claude'], ['Task t5', 'backlog', 'managed', 'claude'],
    ])
    expect(cards[1].needs).toEqual([cards[0].id])
    expect(cards[2].parent_id).toBe(cards[1].id)
    await h.call('PATCH', `${K}/cards/${cards[0].id}`, { version: cards[0].version, title: 'Renamed here' })
    expect((await post('import', { board: 'b1' })).data.added).toBe(0)
    expect((await post('comments', { board: 'b1' })).data.added).toBe(0)
    cards = (await h.call('GET', `${K}/boards/${first.board}`)).data.cards
    expect(cards[0]).toMatchObject({ title: 'Renamed here', comments: 1 })
    expect((await h.call('GET', `${K}/cards/${cards[1].id}`)).data.events).toMatchObject([{ actor: 'import', kind: 'created' }])
  })

  it('refuses a private address, a short token and a stale sign-in, and never stores the token', async () => {
    for (const url of ['http://studio.example.dev', 'https://10.0.0.1', 'https://mac.ts.net']) expect((await post('preview', { url })).status).toBe(400)
    expect((await post('preview', { token: 'x' })).status).toBe(400)
    for (const table of ['boards', 'cards', 'events', 'audit', 'card_comments']) {
      expect(JSON.stringify((await h.db.prepare(`SELECT * FROM ${table}`).all()).results)).not.toContain(source.token)
    }
    h.advance(400)
    await h.call('POST', '/api/auth/ping')
    expect((await post('preview')).data.error).toBe('reauth')
  })
})
