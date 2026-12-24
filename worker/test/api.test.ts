import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools', KEY = 'api-key-1234567890'
let h: Awaited<ReturnType<typeof harness>>
let access: string, token: string
let sent: { url: string; init: RequestInit }[]
let reply: () => Response
const op = (over = {}) => ({ name: 'get_item', description: 'One item', method: 'GET', path: '/items/{id}', params: [{ name: 'id', in: 'path', required: true }, { name: 'tag', in: 'query' }, { name: 'X-Team', in: 'header' }], body: false, inputSchema: { type: 'object' }, ...over })
const form = (over = {}) => ({ name: 'Shop', url: 'https://shop.example.dev/v2', auth: 'bearer', place: 'header:X-Key', token: KEY, expires_at: null, enabled: true, operations: [op(), op({ name: 'add_item', method: 'POST', path: '/items', params: [], body: true })], ...over })
const add = (over = {}) => h.call('POST', `${M}/connections`, form(over))

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  sent = []
  reply = () => Response.json({ id: 1, echo: KEY })
  h.outbound.handler = (url, init) => { sent.push({ url, init: init! }); return reply() }
  expect(await add()).toMatchObject({ status: 200 })
  await h.call('POST', `${M}/rules`, { pattern: 'shop/*', policy: 'allow' })
  token = (await h.call('POST', `${M}/agents`, { name: 'Claude Code', connections: ['shop'], enabled: true, expires_at: null })).data.token
})
afterEach(async () => { await h.close() })
const run = async (tool: string, args: object) => {
  const { result } = (await h.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool, arguments: args } } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25' })).data
  return { error: !!result.isError, text: result.content[0].text as string }
}

describe('an API as tools', () => {
  it('sends the picked call with the key, and hides the key in the answer', async () => {
    expect(sent).toEqual([])
    expect(await run('shop/get_item', { id: 'a/b?c', tag: ['x', 'y'], 'X-Team': 't' })).toEqual({ error: false, text: '{"id":1,"echo":"***"}' })
    expect(sent[0].url).toBe('https://shop.example.dev/v2/items/a%2Fb%3Fc?tag=x&tag=y')
    const headers = sent[0].init.headers as Record<string, string>
    expect(headers).toMatchObject({ 'X-Key': KEY, 'X-Team': 't' })
    expect(Object.keys(headers).some((k) => /^mcp-|authorization/i.test(k))).toBe(false)
    await run('shop/add_item', { body: { name: 'n' } })
    expect(sent[1].init).toMatchObject({ method: 'POST', body: '{"name":"n"}', redirect: 'manual' })
    expect((await h.call('GET', `${M}/list`)).data.tools.map((t: any) => [t.name, t.read_only])).toEqual([['add_item', false], ['get_item', true]])
  })

  it('stays on the approved path, and reports failures', async () => {
    for (const id of ['..', '.', '', undefined]) expect((await run('shop/get_item', { id })).error, String(id)).toBe(true)
    expect(sent).toEqual([])
    reply = () => new Response('{"why":"no"}', { status: 422, headers: { 'Content-Type': 'application/json' } })
    expect(await run('shop/get_item', { id: 1 })).toEqual({ error: true, text: 'HTTP 422\n{"why":"no"}' })
    reply = () => new Response(null, { status: 302, headers: { Location: 'https://evil.dev' } })
    expect((await run('shop/get_item', { id: 1 })).error).toBe(true)
    reply = () => new Response('x'.repeat(300_000), { headers: { 'Content-Type': 'text/plain' } })
    expect((await run('shop/get_item', { id: 1 })).text).toMatch(/cut off here/)
    reply = () => new Response(null, { status: 401 })
    expect((await run('shop/get_item', { id: 1 })).text).toContain('unauthorized')
  })

  it('puts a key in the address, and runs GraphQL', async () => {
    const query = 'query Find($q: String!) { x }'
    await add({ name: 'Graph', url: 'https://graph.example.dev/graphql', place: 'query:key', operations: [op({ name: 'find', method: 'POST', path: '', params: [], query })] })
    await h.call('PUT', `${M}/agents/claude-code`, { name: 'Claude Code', connections: ['graph'], enabled: true, expires_at: null })
    await h.call('POST', `${M}/rules`, { pattern: 'graph/*', policy: 'allow' })
    await run('graph/find', { q: 'a' })
    expect(sent.at(-1)!.url).toBe(`https://graph.example.dev/graphql?key=${KEY}`)
    expect(JSON.parse(String(sent.at(-1)!.init.body))).toEqual({ query, variables: { q: 'a' } })
  })

  it('refuses operations that are not what they say', async () => {
    for (const o of [op({ path: '/a/../b' }), op({ path: '//evil', params: [] }) && op({ path: 'x' }), op({ path: '/a?b=1' }), op({ params: [] }), op({ method: 'TRACE' }), op({ name: 'a b' }), op({ params: [{ name: 'id', in: 'path' }, { name: 'Cookie', in: 'header' }] })]) expect((await add({ name: 'Bad', operations: [o] })).status, JSON.stringify(o)).toBe(400)
    expect((await add({ name: 'Bad', operations: [op(), op()] })).status).toBe(400)
    expect((await add({ name: 'Mail', url: 'https://gmail.googleapis.com/gmail/v1', operations: [op({ name: 'messages', path: '/users/me/messages/send', params: [] })] })).status).toBe(403)
    expect((await add({ name: 'Bad', url: 'https://10.0.0.1/x' })).status).toBe(400)
  })

  it('asks again when an operation changes, and forgets them with the server', async () => {
    const changed = form({ token: '', operations: [op({ path: '/other/{id}' })] })
    expect((await h.call('PUT', `${M}/connections/shop`, changed)).status).toBe(200)
    expect(JSON.parse((await run('shop/get_item', { id: 1 })).text).status).toBe('needs_approval')
    await h.call('DELETE', `${M}/connections/shop`)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM apis').first<{ n: number }>())!.n).toBe(0)
  })
})
