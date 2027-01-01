import { afterEach, describe, expect, it } from 'vitest'
import { why } from '../src/upstreams.ts'
import { harness } from './harness.ts'

const env = { ORBIT_CF_ANALYTICS_TOKEN: 'analytics-token', ORBIT_CF_ACCOUNT_ID: 'a'.repeat(32) }
let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
afterEach(async () => { await h?.close() })

async function start(status: () => number, headers: Record<string, string> = {}) {
  h = await harness(env)
  key = await h.signIn()
  h.outbound.handler = () => (status() === 200
    ? Response.json({ data: { viewer: { accounts: [{}] } } })
    : new Response('no', { status: status(), headers }))
}
const sync = () => h.call('POST', '/api/sources/usage/refresh')
const state = async () => ((await h.call('GET', '/api/upstreams')).data as { id: string; cut: boolean; reason: string; retry_at: number | null; failures: number }[]).find((u) => u.id === 'cf-graphql')!
const calls = () => h.outbound.calls.length

describe('cut-off', () => {
  it('cuts after three failed runs, waits, tries once and waits longer', async () => {
    let status = 500
    await start(() => status)
    await sync()
    await sync()
    expect(await state()).toMatchObject({ cut: false, failures: 2 })
    await sync()
    expect(await state()).toMatchObject({ cut: true, reason: 'down' })
    const before = calls()
    await sync()
    expect(calls()).toBe(before)

    h.advance(301)
    await h.login(key)
    await sync()
    expect(calls()).toBeGreaterThan(before)
    const again = await state()
    expect(again.cut).toBe(true)
    expect(again.retry_at! - h.clock.now / 1000).toBe(900)

    status = 200
    h.advance(901)
    await h.login(key)
    await sync()
    expect(await state()).toMatchObject({ cut: false, failures: 0 })
  })

  it('cuts at once on a refused key and does not retry by itself', async () => {
    await start(() => 401)
    await sync()
    expect(await state()).toMatchObject({ cut: true, reason: 'auth', retry_at: null })
    const before = calls()
    h.advance(86400)
    await h.login(key)
    await sync()
    expect(calls()).toBe(before)
  })

  it('waits as long as the service asks', async () => {
    await start(() => 429, { 'retry-after': '1200' })
    await sync()
    const s = await state()
    expect(s.reason).toBe('rate')
    expect(s.retry_at! - h.clock.now / 1000).toBe(1200)
  })

  it('lets the owner cut off and bring back, and writes both in the audit log', async () => {
    await start(() => 200)
    await h.call('POST', '/api/upstreams/cf-graphql/cut')
    await sync()
    expect(calls()).toBe(0)
    expect(await state()).toMatchObject({ cut: true, reason: 'owner' })
    await h.call('POST', '/api/upstreams/cf-graphql/try')
    await sync()
    expect(calls()).toBeGreaterThan(0)
    const audit = (await h.call('GET', '/api/audit')).data.entries.map((e: { action: string }) => e.action)
    expect(audit).toEqual(expect.arrayContaining(['upstream.cut', 'upstream.try']))
  })
})

describe('cron budget', () => {
  it('runs several cheap sources in one tick and keeps a costly one from starving them', async () => {
    h = await harness({ ORBIT_GITHUB_TOKEN: 'g', ORBIT_CF_ANALYTICS_TOKEN: 'a', ORBIT_CF_ACCOUNT_ID: 'a'.repeat(32), ORBIT_CF_TOKEN: 'c', ORBIT_EXTRA_HOSTS: 'a.example.com' })
    h.outbound.handler = () => new Response('no', { status: 404 })
    await h.signIn()
    const tried = async () => (await h.db.prepare('SELECT source FROM source_state').all<{ source: string }>()).results.map((r) => r.source).filter((s) => s !== 'probes')
    await h.app.scheduled(h.env)
    const first = (await tried()).length
    expect(first).toBeGreaterThan(1)
    for (let i = 0; i < 6; i++) { h.advance(60); await h.app.scheduled(h.env) }
    expect(await tried()).toEqual(expect.arrayContaining(['github', 'cloudflare', 'uptime', 'usage', 'connections', 'renewal']))
  })
})

describe('emergency button', () => {
  it('cuts off Jev and mail sync, and brings back only what it cut itself', async () => {
    h = await harness()
    const key = await h.signIn()
    const now = Math.floor(h.clock.now / 1000)
    await h.db.prepare("INSERT INTO mail_accounts (connection, kind, added_at) VALUES ('home', 'personal', ?), ('work', 'work', ?)").bind(now, now).run()
    await h.call('POST', '/api/upstreams/gmail:work/cut')
    expect((await h.call('POST', '/api/emergency')).status).toBe(200)
    const cut = async () => (await h.db.prepare('SELECT id FROM upstreams WHERE cut = 1 ORDER BY id').all<{ id: string }>()).results.map((r) => r.id)
    expect(await cut()).toEqual(['gmail:home', 'gmail:work', 'typesafe'])
    await h.login(key)
    expect((await h.call('DELETE', '/api/emergency')).status).toBe(200)
    expect(await cut()).toEqual(['gmail:work'])
  })
})

describe('why a tool failed', () => {
  it('knows a limit said only in the text', () => {
    expect(why({ isError: true, content: [{ text: 'Rate Limit Exceeded' }] }).reason).toBe('rate')
    expect(why({ error: 'http_429' }).reason).toBe('rate')
    expect(why({ error: 'sign_in_again' }).reason).toBe('auth')
    expect(why({ error: 'too_large' })).toEqual({ code: 'too_large', reason: 'down' })
  })
})
