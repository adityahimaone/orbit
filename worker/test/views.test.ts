import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>
let ran: { name: string; arguments: unknown }[]
let answer: () => object
beforeEach(async () => {
  ran = []
  answer = () => ({ content: [{ type: 'text', text: '[{"title":"first"}]' }] })
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  h.outbound.handler = (_, init) => {
    const rpc = JSON.parse(String(init!.body))
    if (rpc.method === 'tools/call') ran.push({ name: rpc.params.name, arguments: rpc.params.arguments })
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: rpc.method === 'tools/list' ? { tools: [{ name: 'read', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'write', inputSchema: { type: 'object' } }] } : answer() })
  }
  await h.call('POST', `${M}/connections`, { name: 'board', url: 'https://board.example.dev/mcp', auth: 'bearer', token: 'sekrit-token', expires_at: null, enabled: true })
  await h.call('POST', `${M}/rules`, { pattern: 'board/*', policy: 'allow' })
})
afterEach(async () => { await h.close() })

const save = (over: object = {}) => h.call('POST', `${M}/views`, { name: 'Open tasks', connection: 'board', tool: 'read', args: { q: 'private words' }, every: 900, ...over })
const list = async () => (await h.call('GET', `${M}/views`)).data.views
const get = async (id: string) => (await h.call('GET', `${M}/views/${id}`)).data

describe('saved views', () => {
  it('run once when saved, keep input and result encrypted, and are in the audit log', async () => {
    const { data: { id } } = await save()
    expect(ran).toEqual([{ name: 'read', arguments: { q: 'private words' } }])
    expect(await get(id)).toEqual({ args: { q: 'private words' }, result: { text: '[{"title":"first"}]', cut: false } })
    const row = JSON.stringify(await h.db.prepare('SELECT * FROM views').first())
    expect(row).not.toContain('private words')
    expect(row).not.toContain('first')
    expect((await h.db.prepare("SELECT target FROM audit WHERE action = 'tools.view_saved'").first<{ target: string }>())!.target).toContain('board/read')
    expect((await h.call('GET', `${M}/calls`)).data.calls[0]).toMatchObject({ agent: `view:${id}`, outcome: 'ok' })
  })

  it('never run a tool that can change something, or one the rules do not allow', async () => {
    await save({ tool: 'write' })
    expect((await list())[0].error).toBe('view_not_allowed')
    const { data: { id } } = await save()
    ran = []
    await h.call('POST', `${M}/rules`, { pattern: 'board/read', policy: 'ask' })
    await h.call('POST', `${M}/views/${id}/run`)
    expect(ran).toEqual([])
    // The last good result stays, marked as old.
    expect((await list()).find((v: { id: string }) => v.id === id)).toMatchObject({ error: 'view_not_allowed', stale: true })
    expect((await get(id)).result.text).toContain('first')
  })

  it('run on their schedule, one a tick, and raise an item while they fail', async () => {
    await save()
    await save({ name: 'By hand', every: 0 })
    ran = []
    answer = () => ({ content: [{ type: 'text', text: 'no' }], isError: true })
    h.advance(600)
    for (let i = 0; i < 3; i++) await h.app.scheduled(h.env)
    expect(ran).toHaveLength(0)
    for (let i = 0; i < 12 && !ran.length; i++) { h.advance(60); await h.app.scheduled(h.env) }
    expect(ran).toHaveLength(1)
    expect((await h.db.prepare("SELECT title, detail FROM attention WHERE module = 'tools' AND resolved_at IS NULL").first())).toEqual({ title: 'mcp_view', detail: 'tool_error' })
  })

  it('drop the old result when the input changes, and go away with their server', async () => {
    const { data: { id } } = await save()
    answer = () => { throw new Error('down') }
    await h.call('PUT', `${M}/views/${id}`, { name: 'Other', args: { q: 'else' }, every: 0 })
    expect(await get(id)).toEqual({ args: { q: 'else' }, result: null })
    await h.call('DELETE', `${M}/connections/board`)
    expect(await list()).toEqual([])
  })

  it('refuse other schedules, wrong input and the credential in a result', async () => {
    expect((await save({ every: 60 })).status).toBe(400)
    expect((await save({ args: [] })).status).toBe(400)
    expect((await save({ tool: 'nothing' })).status).toBe(404)
    answer = () => ({ content: [{ type: 'text', text: 'token sekrit-token' }] })
    const { data: { id } } = await save()
    expect((await get(id)).result.text).toBe('token ***')
  })
})
