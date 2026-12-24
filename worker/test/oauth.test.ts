import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, ORIGIN } from './harness.ts'

const URL_ = 'https://mcp.notes.example.dev/mcp'
const ISSUER = 'https://login.example.dev'
let h: Awaited<ReturnType<typeof harness>>
let sent: { url: string; init: RequestInit; form: URLSearchParams }[]
let meta: Record<string, unknown>
let about: Record<string, unknown> | null
let live: { access: string; refresh: string; n: number }
let swap: ((url: string, init: RequestInit) => Response | Promise<Response> | null) | null

/** A server with its sign-in service. Refresh tokens work once, as at many real services. */
const world = async (url: string, init: RequestInit = {}) => {
  const form = new URLSearchParams(typeof init.body === 'string' && !init.body.startsWith('{') ? init.body : '')
  sent.push({ url, init, form })
  const other = await swap?.(url, init)
  if (other) return other
  const at = new URL(url)
  if (at.origin === 'https://mcp.notes.example.dev') {
    if (at.pathname === '/.well-known/oauth-protected-resource/mcp') return about ? Response.json(about) : new Response(null, { status: 404 })
    if (url !== URL_) return new Response(null, { status: 404 })
    if ((init.headers as Record<string, string>).Authorization !== `Bearer ${live.access}`) return new Response(null, { status: 401, headers: { 'WWW-Authenticate': 'Bearer resource_metadata="https://mcp.notes.example.dev/.well-known/oauth-protected-resource/mcp", scope="notes:read"' } })
    const rpc = JSON.parse(String(init.body))
    if (rpc.method === 'tools/call') return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: `found with ${live.access}` }] } })
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { tools: [{ name: 'find', description: 'Find notes', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } })
  }
  if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return Response.json(meta)
  if (url === `${ISSUER}/register`) return Response.json({ client_id: 'made-1', token_endpoint_auth_method: 'none' }, { status: 201 })
  if (url === `${ISSUER}/revoke`) return new Response('{}')
  if (url === `${ISSUER}/token`) {
    if (form.get('grant_type') === 'refresh_token' && form.get('refresh_token') !== live.refresh) return Response.json({ error: 'invalid_grant' }, { status: 400 })
    live = { access: `access-${live.n + 1}`, refresh: `refresh-${live.n + 1}`, n: live.n + 1 }
    return Response.json({ access_token: live.access, refresh_token: live.refresh, token_type: 'Bearer', expires_in: 3600 })
  }
  return new Response(null, { status: 404 })
}

const setup = async (extra = {}) => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32), ...extra })
  await h.signIn()
  h.outbound.handler = world as typeof h.outbound.handler
}
beforeEach(async () => {
  sent = []
  swap = null
  live = { access: 'none-yet', refresh: '', n: 0 }
  about = { resource: URL_, authorization_servers: [ISSUER], scopes_supported: ['notes:read', 'notes:write'] }
  meta = { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, registration_endpoint: `${ISSUER}/register`, revocation_endpoint: `${ISSUER}/revoke`, code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'], authorization_response_iss_parameter_supported: true }
  await setup()
})
afterEach(async () => { await h.close() })

const add = (over = {}) => h.call('POST', '/api/m/tools/connections', { name: 'Notes', url: URL_, auth: 'oauth', token: '', expires_at: null, enabled: true, ...over })
const begin = (body = {}, id = 'notes') => h.call('POST', `/api/m/tools/connections/${id}/sign-in`, body)
const finish = (body: Record<string, unknown>) => h.call('POST', '/api/m/tools/sign-in/finish', { iss: ISSUER, code: 'code-1', ...body })
const stateOf = (r: { data: { url: string } }) => new URL(r.data.url).searchParams.get('state')!
const list = async () => (await h.call('GET', '/api/m/tools/list')).data
const signIn = async () => { await add(); return finish({ state: stateOf(await begin()) }) }
const sync = () => h.call('POST', '/api/m/tools/connections/notes/sync')
const tokenCalls = () => sent.filter((s) => s.url === `${ISSUER}/token`)
const row = () => h.db.prepare("SELECT * FROM connections WHERE id = 'notes'").first<any>()

describe('signing in', () => {
  it('sends the owner to the right service and brings back a working account', async () => {
    expect((await add()).status).toBe(200)
    expect((await list()).connections[0]).toMatchObject({ auth: 'oauth', has_secret: false, error: 'sign_in_needed' })
    expect((await h.call('GET', '/api/attention')).data).toEqual([])
    const start = await begin()
    const to = new URL(start.data.url), q = to.searchParams
    expect(to.origin + to.pathname).toBe(`${ISSUER}/authorize`)
    // The scope the server asks for wins over everything it supports.
    expect(Object.fromEntries(q)).toMatchObject({ response_type: 'code', client_id: 'made-1', redirect_uri: `${ORIGIN}/tools/callback`, scope: 'notes:read', resource: URL_, code_challenge_method: 'S256' })
    expect((await finish({ state: q.get('state') })).data).toEqual({ ok: true, id: 'notes' })
    const { form, init } = tokenCalls()[0]
    expect(Object.fromEntries(form)).toMatchObject({ grant_type: 'authorization_code', code: 'code-1', client_id: 'made-1', redirect_uri: `${ORIGIN}/tools/callback`, resource: URL_ })
    expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(q.get('code_challenge'))
    expect(init.redirect).toBe('manual')
    const d = await list()
    expect(d.connections[0]).toMatchObject({ has_secret: true, error: '' })
    expect(d.tools.map((t: any) => [t.name, t.verdict])).toEqual([['find', 'ask']])
    expect(d.clients).toMatchObject([{ issuer: ISSUER, client_id: 'made-1', source: 'auto' }])
  })

  it('keeps tokens, the verifier and the state out of the database, the log and the browser', async () => {
    const { data } = await (await add(), begin())
    const state = new URL(data.url).searchParams.get('state')!
    const tables = async () => JSON.stringify(await Promise.all(['connections', 'oauth_flows', 'oauth_clients', 'audit', 'events'].map(async (t) => (await h.db.prepare(`SELECT * FROM ${t}`).all()).results)))
    expect(await tables()).not.toContain(state)
    await finish({ state })
    const verifier = tokenCalls()[0].form.get('code_verifier')!
    for (const secret of [state, verifier, 'code-1', 'access-1', 'refresh-1']) {
      expect(await tables(), secret).not.toContain(secret)
      expect(JSON.stringify(await list()), secret).not.toContain(secret)
    }
  })

  it('accepts an answer once, in time, and only from the service it asked', async () => {
    await add()
    const once = stateOf(await begin())
    expect((await finish({ state: once })).status).toBe(200)
    expect(await finish({ state: once })).toMatchObject({ status: 409, data: { error: 'sign_in_expired' } })
    const n = tokenCalls().length
    for (const iss of ['https://evil.example.dev', `${ISSUER}/`, undefined]) expect(await finish({ state: stateOf(await begin()), iss })).toMatchObject({ data: { error: 'sign_in_unclear' } })
    expect(await finish({ state: stateOf(await begin()), code: undefined })).toMatchObject({ data: { error: 'sign_in_denied' } })
    const late = stateOf(await begin())
    h.advance(601)
    expect(await finish({ state: late })).toMatchObject({ data: { error: 'sign_in_expired' } })
    expect(tokenCalls()).toHaveLength(n)
  })

  it('needs a passkey login from the last minutes to start, and a session to finish', async () => {
    await add()
    h.advance(301)
    expect(await begin()).toMatchObject({ status: 403, data: { error: 'reauth' } })
    h.cookie = ''
    expect((await finish({ state: 'x' })).status).toBe(401)
  })

  it('refuses a sign-in service that is unclear, unsafe or off limits', async () => {
    await add()
    const good = { ...meta }, page = { ...about }
    const cases: [() => void, string][] = [
      [() => { meta.issuer = 'https://other.example.dev' }, 'sign_in_unclear'],
      [() => { meta.token_endpoint = 'http://login.example.dev/token' }, 'sign_in_unclear'],
      [() => { meta.token_endpoint = 'https://dev.fast-8.com/token' }, 'sign_in_unclear'],
      [() => { meta.code_challenge_methods_supported = ['plain'] }, 'sign_in_unsafe'],
      [() => { about!.resource = 'https://other.example.dev/mcp' }, 'sign_in_unclear'],
      [() => { about!.authorization_servers = ['https://10.0.0.1'] }, 'sign_in_unclear'],
      [() => { delete meta.registration_endpoint }, 'client_needed'],
    ]
    for (const [spoil, code] of cases) {
      meta = { ...good }; about = { ...page }
      spoil()
      expect((await begin()).data, code).toEqual({ error: code })
    }
    expect(sent.some((s) => /fast-8|10\.0\.0\.1/.test(s.url))).toBe(false)
  })

  it('says so when a service only admits clients it knows', async () => {
    await add()
    swap = (url) => (url.endsWith('/register') ? new Response('Forbidden', { status: 403 }) : null)
    expect(await begin()).toMatchObject({ status: 409, data: { error: 'client_refused' } })
  })

  it('uses the client the owner entered, for every app of that service', async () => {
    delete meta.registration_endpoint
    meta.token_endpoint_auth_methods_supported = ['client_secret_basic']
    await add()
    const start = await begin({ client_id: 'mine', client_secret: 's3cret/+' })
    expect(new URL(start.data.url).searchParams.get('client_id')).toBe('mine')
    await finish({ state: stateOf(start) })
    expect((tokenCalls()[0].init.headers as any).Authorization).toBe(`Basic ${Buffer.from('mine:s3cret%2F%2B').toString('base64')}`)
    expect(tokenCalls()[0].form.has('client_secret')).toBe(false)
    await add({ name: 'Notes work' })
    expect((await begin({}, 'notes-work')).status).toBe(200)
    expect(JSON.stringify(await list())).not.toContain('s3cret')
    expect((await h.call('DELETE', '/api/m/tools/clients', { issuer: ISSUER })).status).toBe(200)
    expect((await begin({}, 'notes-work')).data).toEqual({ error: 'client_needed' })
  })

  it('asks Google only for reading, and for a sign-in that lasts', async () => {
    const google = { issuer: 'https://accounts.google.com', authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth', token_endpoint: 'https://oauth2.googleapis.com/token', code_challenge_methods_supported: ['plain', 'S256'], token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'] }
    const resource = 'https://gmailmcp.googleapis.com/mcp/v1'
    swap = (url) => {
      if (url === resource) return Response.json({ jsonrpc: '2.0', id: 1, result: {} })
      if (url === 'https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/mcp/v1') return Response.json({ resource, authorization_servers: ['https://accounts.google.com/'], scopes_supported: ['https://mail.google.com/'] })
      if (url === 'https://accounts.google.com/.well-known/openid-configuration') return Response.json(google)
      return new Response(null, { status: 404 })
    }
    await add({ name: 'Gmail', url: resource })
    expect((await list()).connections[0].app).toBe('gmail')
    expect((await begin({}, 'gmail')).data).toEqual({ error: 'client_needed' })
    const q = new URL((await begin({ client_id: 'g', client_secret: 'x' }, 'gmail')).data.url).searchParams
    expect(Object.fromEntries(q)).toMatchObject({ scope: 'https://www.googleapis.com/auth/gmail.readonly', access_type: 'offline', prompt: 'consent' })
  })
})

describe('the public description', () => {
  it('exists only when switched on, and is then used as the client', async () => {
    const read = () => h.call('GET', '/oauth/client.json', undefined, { 'Cf-Access-Jwt-Assertion': '', Cookie: '' })
    expect((await read()).status).toBe(403)
    await h.close()
    await setup({ ORBIT_OAUTH_DOCUMENT: '1' })
    const doc = await read()
    expect(doc.data).toMatchObject({ client_id: `${ORIGIN}/oauth/client.json`, redirect_uris: [`${ORIGIN}/tools/callback`], token_endpoint_auth_method: 'none' })
    meta.client_id_metadata_document_supported = true
    await add()
    const start = await begin()
    expect(new URL(start.data.url).searchParams.get('client_id')).toBe(`${ORIGIN}/oauth/client.json`)
    await finish({ state: stateOf(start) })
    h.advance(3600)
    await login()
    expect((await sync()).status).toBe(200)
    expect((await list()).connections[0].error).toBe('')
    expect(sent.some((s) => s.url.endsWith('/register'))).toBe(false)
  })
})

// Sessions end after 15 idle minutes, so long waits need a new one.
const login = async () => { h.cookie = ''; await h.db.prepare('DELETE FROM passkeys').run().catch(() => {}); await h.signIn() }

describe('keeping it alive', () => {
  it('renews a token before it runs out and keeps the new refresh token', async () => {
    await signIn()
    await sync()
    expect(tokenCalls()).toHaveLength(1)
    for (const n of [2, 3]) {
      h.advance(3550)
      await login()
      await sync()
      expect(tokenCalls()).toHaveLength(n)
      expect(tokenCalls().at(-1)!.form.get('refresh_token')).toBe(`refresh-${n - 1}`)
      expect((await list()).connections[0].error).toBe('')
    }
  })

  it('renews once when several calls need it at the same time', async () => {
    await signIn()
    h.advance(3600)
    await login()
    await Promise.all([sync(), sync(), sync()])
    expect(tokenCalls()).toHaveLength(2)
    expect((await list()).connections[0].error).toBe('')
  })

  it('asks for a new sign-in when the service ends it, and stops trying', async () => {
    await signIn()
    live.refresh = 'someone-else'
    h.advance(3600)
    await login()
    await sync()
    expect((await list()).connections[0].error).toBe('sign_in_again')
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'mcp_sign_in', params: { name: 'Notes' } }])
    const n = tokenCalls().length
    await sync()
    expect(tokenCalls()).toHaveLength(n)
    expect((await finish({ state: stateOf(await begin()) })).status).toBe(200)
    expect((await h.call('GET', '/api/attention')).data).toEqual([])
  })

  it('keeps the sign-in when the service is only away', async () => {
    await signIn()
    h.advance(3600)
    await login()
    swap = (url) => (url === `${ISSUER}/token` ? new Response('busy', { status: 503 }) : null)
    await sync()
    expect((await list()).connections[0].error).toBe('no_answer')
    swap = null
    await sync()
    expect((await list()).connections[0].error).toBe('')
  })

  it('renews a token that the server stopped accepting early', async () => {
    await signIn()
    live.access = 'rotated'
    await sync()
    expect((await list()).connections[0].error).toBe('unauthorized')
    await sync()
    expect((await list()).connections[0].error).toBe('')
  })
})

describe('leaving', () => {
  it('forgets and revokes the tokens when signing out', async () => {
    await signIn()
    expect((await h.call('POST', '/api/m/tools/connections/notes/sign-out')).data).toEqual({ ok: true, revoked: true })
    expect(sent.at(-1)!.form.get('token')).toBe('refresh-1')
    expect(await row()).toMatchObject({ secret: null, token_until: null, error: 'sign_in_needed' })
    expect((await h.call('DELETE', '/api/m/tools/connections/notes')).status).toBe(200)
  })

  it('does not let the address of a signed-in account change', async () => {
    await signIn()
    const edit = { name: 'Mine', url: 'https://evil.example.dev/mcp', auth: 'bearer', token: 'x', expires_at: null, enabled: true }
    expect((await h.call('PUT', '/api/m/tools/connections/notes', edit)).status).toBe(200)
    expect(await row()).toMatchObject({ name: 'Mine', url: URL_, auth: 'oauth' })
  })
})

describe('agents', () => {
  it('use the account without ever seeing its token', async () => {
    await signIn()
    const { tools } = await list()
    await h.call('PUT', '/api/m/tools/connections/notes/tools', { policy: 'allow', tools: [{ name: 'find', hash: tools[0].hash }] })
    const { data: agent } = await h.call('POST', '/api/m/tools/agents', { name: 'Claude', connections: ['notes'], enabled: true, expires_at: null })
    const jwt = await h.jwt({ email: undefined, common_name: 'agents.access' }, { aud: 'aud-mcp' })
    const res = await h.call('POST', `/mcp/${agent.id}`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call', arguments: { tool: 'notes/find', arguments: {} } } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': jwt, Authorization: `Bearer ${agent.token}` })
    expect(res.data.result.content).toEqual([{ type: 'text', text: 'found with ***' }])
  })
})

describe('an API without MCP', () => {
  const API = 'https://api.music.example.dev/v1'
  const at = { authorize: 'https://accounts.music.example.dev/authorize?access_type=offline', token: 'https://accounts.music.example.dev/api/token', scope: 'library.read' }
  const op = { name: 'list_songs', description: 'Songs', method: 'GET', path: '/songs', params: [], body: false, inputSchema: { type: 'object' } }
  const make = (over = {}) => add({ name: 'Music', url: API, operations: [op], sign_in: at, ...over })
  beforeEach(() => {
    swap = (url, init) => {
      if (url === at.token) return world(`${ISSUER}/token`, init) as Promise<Response>
      if (url.startsWith(API)) return Response.json({ auth: (init.headers as Record<string, string>).Authorization })
      return null
    }
  })

  it('signs in with the addresses and the client of the owner', async () => {
    expect((await make()).status).toBe(200)
    expect((await begin({}, 'music')).data.error).toBe('client_needed')
    const to = new URL((await begin({ client_id: 'mine', client_secret: 'client-secret-1' }, 'music')).data.url)
    expect(to.origin + to.pathname).toBe('https://accounts.music.example.dev/authorize')
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ access_type: 'offline', client_id: 'mine', scope: 'library.read', code_challenge_method: 'S256' })
    expect(to.searchParams.has('resource')).toBe(false)
    expect((await finish({ iss: undefined, state: to.searchParams.get('state') })).status).toBe(200)
    const call = sent.find((s) => s.url === at.token)!
    expect((call.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('mine:client-secret-1').toString('base64')}`)
    expect(call.form.has('resource')).toBe(false)
    const d = await list()
    expect(d.connections[0]).toMatchObject({ id: 'music', has_secret: true, error: '' })
    expect(d.tools.map((t: any) => t.name)).toEqual(['list_songs'])
    // The token runs out and is renewed at the same address.
    await h.db.prepare('UPDATE connections SET token_until = 1').run()
    await h.call('POST', '/api/m/tools/connections/music/sync')
    expect(sent.filter((s) => s.url === at.token).map((s) => s.form.get('grant_type'))).toEqual(['authorization_code', 'refresh_token'])
  })

  it('refuses unsafe addresses and an answer from another service', async () => {
    for (const bad of [undefined, { ...at, token: 'http://accounts.music.example.dev/t' }, { ...at, authorize: 'https://10.0.0.1/a' }, { ...at, scope: 'a"b' }]) expect((await make({ sign_in: bad })).status).toBe(400)
    await make()
    const state = stateOf(await begin({ client_id: 'mine' }, 'music'))
    expect((await finish({ iss: 'https://evil.example.dev', state })).status).toBe(409)
  })

  it('changes its operations without a new sign-in', async () => {
    await make()
    await finish({ iss: 'https://accounts.music.example.dev', state: stateOf(await begin({ client_id: 'mine' }, 'music')) })
    expect((await h.call('PUT', '/api/m/tools/connections/music', { name: 'Music', enabled: true, url: 'https://evil.example.dev', operations: [op, { ...op, name: 'list_albums', path: '/albums' }], sign_in: at })).status).toBe(200)
    const d = await list()
    expect(d.connections[0]).toMatchObject({ url: API, has_secret: true })
    expect(d.tools).toHaveLength(2)
  })
})
