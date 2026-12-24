import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) }); await h.signIn() })
afterEach(async () => { await h.close() })

const entry = (name: string, url: string, over = {}, remote = {}) => ({ server: { name, description: 'About', version: '1', remotes: [{ type: 'streamable-http', url, ...remote }], ...over } })
const search = (q: string) => h.call('GET', `/api/m/tools/registry?q=${encodeURIComponent(q)}`)
const detect = (url: string) => h.call('POST', '/api/m/tools/detect', { url })

describe('the official registry', () => {
  it('shows only servers Orbit can use, each address once', async () => {
    h.outbound.handler = () => Response.json({ metadata: { count: 9 }, servers: [
      entry('dev.good/notes', 'https://notes.example.dev/mcp', { title: ' Good\n notes ' }),
      entry('dev.copy/notes', 'https://notes.example.dev/mcp'),
      entry('dev.plain/tasks', 'https://tasks.example.dev/mcp'),
      entry('dev.old/sse', 'https://old.example.dev/sse', {}, { type: 'sse' }),
      entry('dev.fill/in', 'https://{tenant}.example.dev/mcp'),
      entry('dev.key/in', 'https://key.example.dev/mcp?key=1'),
      entry('dev.inside/net', 'https://10.0.0.1/mcp'),
      entry('dev.vault/x', 'https://mcp.bitwarden.com/mcp'),
      entry('app.linear/linear', 'https://mcp.linear.app/mcp'),
      { server: { name: 'dev.local/only', packages: [] } }, null,
    ] })
    expect((await search('notes & more')).data).toEqual({ more: false, servers: [
      { id: 'dev.good/notes', name: 'Good notes', about: 'About', url: 'https://notes.example.dev/mcp' },
      { id: 'dev.plain/tasks', name: 'tasks', about: 'About', url: 'https://tasks.example.dev/mcp' },
    ] })
    expect(h.outbound.calls.at(-1)).toBe('https://registry.modelcontextprotocol.io/v0.1/servers?search=notes+%26+more&version=latest&limit=100')
  })

  it('reports when it can not be reached, and wants two letters', async () => {
    h.outbound.handler = () => new Response('busy', { status: 503 })
    expect(await search('notes')).toMatchObject({ status: 502, data: { error: 'no_answer' } })
    expect((await search('n')).status).toBe(400)
  })
})

describe('finding out how a server is used', () => {
  const url = 'https://notes.example.dev/mcp'
  const tools = (init: any) => Response.json({ jsonrpc: '2.0', id: JSON.parse(init.body).id, result: { tools: [] } })
  it('tells sign-in, token, open and not a server apart', async () => {
    h.outbound.handler = (u, init) => (u === url ? tools(init) : new Response(null, { status: 404 }))
    expect((await detect(url)).data).toEqual({ access: 'none' })
    h.outbound.handler = (u) => new Response(null, { status: u === url ? 401 : 404 })
    expect((await detect(url)).data).toEqual({ access: 'token' })
    h.outbound.handler = (u) => (u === 'https://notes.example.dev/.well-known/oauth-authorization-server'
      ? Response.json({ issuer: 'https://notes.example.dev', authorization_endpoint: 'https://notes.example.dev/a', token_endpoint: 'https://notes.example.dev/t', code_challenge_methods_supported: ['S256'] })
      : new Response(null, { status: u === url ? 401 : 404 }))
    expect((await detect(url)).data).toEqual({ access: 'oauth' })
    h.outbound.handler = () => new Response('<html>')
    expect(await detect(url)).toMatchObject({ status: 502, data: { error: 'not_mcp' } })
  })

  it('never goes to private or forbidden addresses', async () => {
    for (const u of ['https://10.0.0.1/mcp', 'http://notes.example.dev/mcp', 'https://dev.fast-8.com/mcp', 'https://vault.bitwarden.com/mcp']) expect((await detect(u)).status, u).toBe(400)
    expect(h.outbound.calls).toEqual([])
  })
})
