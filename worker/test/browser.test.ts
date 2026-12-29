import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

// A stand-in for the MCP server of orbit-browser.
const LIST = '/api/m/browser/list'
const AT = '/api/m/browser/connections/browser'
let h: Awaited<ReturnType<typeof harness>>
let calls: { name: string; args: any }[]
let waiting: string
let refuse: string
let unseen: boolean

const names = ['owner_overview', 'owner_profile_save', 'owner_profile_delete', 'session_open', 'session_close', 'owner_live_url', 'owner_resume', 'owner_stop_all', 'owner_watch_save', 'owner_watch_seen', 'owner_watch_delete', 'watch_check', 'flow_run', 'owner_flow_delete']
const profile = { id: 'shop', name: 'Shop', level: 'signed-in', route: 'mac', domains: ['example.com'], accounts: [{ id: 'main', label: 'Main', item: 'item-1' }], timezone: '', locale: '', extension: false }
const overview = () => ({
  profiles: [profile], sessions: [{ id: 's-1', profile: 'shop', started: 1, used: 2, waiting }], routes: ['direct', 'mac'], max_sessions: 1, accounts: true,
  watches: [{ id: 'price', profile: 'shop', url: 'https://example.com', every_minutes: 60, checked: 2, changed: unseen ? 2 : 0, unseen, added: ['- text: 12'] }],
  flows: [{ id: 'buy', name: 'Buy', profile: 'shop', steps: ['click x'] }],
  activity: [{ at: 1, tool: 'login', profile: 'shop', ok: true, typed: 'NEVER SHOWN' }], secret: 'NEVER SHOWN',
})

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  calls = []
  waiting = ''
  refuse = ''
  unseen = false
  h.outbound.handler = (_, init) => {
    const rpc = init?.body ? JSON.parse(String(init.body)) : {}
    const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    if (rpc.method === 'tools/list') return ok({ tools: names.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })) })
    if (rpc.method !== 'tools/call') return new Response(null, { status: 404 })
    const { name, arguments: args } = rpc.params
    calls.push({ name, args })
    if (refuse) return ok({ isError: true, content: [{ type: 'text', text: refuse }] })
    const value = name === 'owner_overview' ? overview() : name === 'owner_live_url' ? { url: 'http://127.0.0.1:8750/live/abc/vnc.html' } : name === 'session_open' ? { session: 's-2' } : { ok: true }
    return ok({ content: [{ type: 'text', text: JSON.stringify(value) }] })
  }
  const added = await h.call('POST', '/api/m/tools/connections', { name: 'Browser', url: 'https://mac.example.dev/mcp', auth: 'bearer', token: 'browser_token_123456', expires_at: null, enabled: true })
  expect(added).toMatchObject({ status: 200, data: { id: 'browser' } })
})
afterEach(async () => { await h.close() })

const refresh = () => h.call('POST', '/api/sources/browser/refresh')
const audit = async () => (await h.db.prepare("SELECT action, target FROM audit WHERE action LIKE 'browser.%' ORDER BY seq").all<{ action: string; target: string }>()).results

describe('browser', () => {
  it('shows what orbit-browser reports and nothing else it sends', async () => {
    await refresh()
    const { data } = await h.call('GET', LIST)
    expect(data.connections[0]).toMatchObject({ id: 'browser', can: { edit: true, open: true, live: true }, profiles: [profile], routes: ['direct', 'mac'] })
    expect(JSON.stringify(data)).not.toContain('NEVER SHOWN')
  })

  it('rings only while an agent waits for the owner', async () => {
    await refresh()
    const open = async () => (await h.db.prepare("SELECT COUNT(*) AS n FROM attention WHERE module = 'browser' AND resolved_at IS NULL").first<{ n: number }>())!.n
    expect(await open()).toBe(0)
    waiting = 'CAPTCHA'
    await refresh()
    expect(await open()).toBe(1)
  })

  it('rings once a watched page changed', async () => {
    await refresh()
    const open = async () => (await h.db.prepare("SELECT code FROM (SELECT title AS code FROM attention WHERE module = 'browser' AND resolved_at IS NULL)").all()).results.length
    expect(await open()).toBe(0)
    unseen = true
    await refresh()
    expect(await open()).toBe(1)
    const { data } = await h.call('GET', LIST)
    expect(data.connections[0].watches[0]).toMatchObject({ id: 'price', every: 60, unseen: true, added: ['- text: 12'] })
  })

  it('saves a watch and runs a flow only with a fresh passkey', async () => {
    const w = { id: 'price', profile: 'shop', url: 'https://example.com/a', every: 60, contains: '' }
    expect((await h.call('PUT', `${AT}/watches`, { watch: w })).status).toBe(200)
    expect(calls.find((c) => c.name === 'owner_watch_save')?.args.watch).toMatchObject({ every_minutes: 60 })
    for (const bad of [{ ...w, url: 'file:///etc/passwd' }, { ...w, every: 1 }, { ...w, id: '../x' }]) {
      expect((await h.call('PUT', `${AT}/watches`, { watch: bad })).status).toBe(400)
    }
    expect((await h.call('POST', `${AT}/flows/buy/run`)).status).toBe(200)
    h.advance(301)
    expect((await h.call('POST', `${AT}/flows/buy/run`)).data.error).toBe('reauth')
    expect((await h.call('PUT', `${AT}/watches`, { watch: w })).data.error).toBe('reauth')
  })

  it('saves a profile with an audit entry and refuses a malformed one', async () => {
    expect((await h.call('PUT', `${AT}/profiles`, { profile })).status).toBe(200)
    expect(calls.find((c) => c.name === 'owner_profile_save')?.args.profile).toMatchObject({ id: 'shop', level: 'signed-in' })
    expect((await audit())[0]).toEqual({ action: 'browser.profile', target: 'browser/shop: signed-in, mac, example.com' })
    for (const bad of [{ ...profile, id: '../x' }, { ...profile, level: 'root' }, { ...profile, name: ' ' }]) {
      expect((await h.call('PUT', `${AT}/profiles`, { profile: bad })).status).toBe(400)
    }
  })

  it('asks for a fresh passkey before the live view or a profile change', async () => {
    h.advance(301)
    expect((await h.call('PUT', `${AT}/profiles`, { profile })).data.error).toBe('reauth')
    expect((await h.call('POST', `${AT}/sessions/s-1/live`)).data.error).toBe('reauth')
    expect(calls).toEqual([])
    // Stopping is the safe direction.
    expect((await h.call('DELETE', `${AT}/sessions/s-1`)).status).toBe(200)
  })

  it('gives a refusal its own words', async () => {
    refuse = 'all 1 sessions are in use: close one first'
    expect(await h.call('POST', `${AT}/profiles/shop/session`)).toMatchObject({ status: 409, data: { error: 'browser_full' } })
  })

  it('respects a block on the tool in the hub', async () => {
    await h.db.prepare("UPDATE tools SET policy = 'block' WHERE name = 'owner_profile_save'").run()
    expect((await h.call('PUT', `${AT}/profiles`, { profile })).data.error).toBe('browser_not_shared')
  })
})
