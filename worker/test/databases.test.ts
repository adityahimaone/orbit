import { afterEach, describe, expect, it } from 'vitest'
import { STATEMENTS } from '../src/database-sources.ts'
import { judge, parseD1 } from '../src/modules/databases.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

const D1 = '0eb771dd-6906-11ee-8553-eaa7715aeaf2'
const view = async () => (await h.call('GET', '/api/m/databases/list')).data

describe('databases', () => {
  it('reads ids and names from what wrangler prints, and nothing else', () => {
    expect(parseD1(`┌──┐\n│ ${D1} │ orbit │ 2026-01-01 │ production │\n└──┘`)).toEqual([[D1, 'orbit']])
    expect(parseD1(JSON.stringify([{ uuid: D1, name: 'orbit', secret: 'x' }]))).toEqual([[D1, 'orbit']])
    expect(parseD1('nothing here')).toEqual([])
  })

  it('warns about a spike only above a floor, and about blocks and protection', () => {
    const days = (today: number) => [...Array.from({ length: 10 }, (_, i) => ({ day: `2026-01-${10 + i}`, reads: 100 })), { day: '2026-02-01', reads: today }]
    expect(judge(days(5_000), {}, '', '2026-02-01')).toEqual([])
    expect(judge(days(50_000), {}, '', '2026-02-01')).toEqual([expect.objectContaining({ code: 'db_spike_reads', params: { times: 500 } })])
    expect(judge([], { blockWrites: true, deleteProtection: false }, '', '2026-02-01').map((p) => p.code)).toEqual(['db_blocked_writes', 'db_unprotected'])
  })

  it('takes Cloudflare numbers from what Usage stored, so both pages agree', async () => {
    h = await harness()
    await h.signIn()
    const today = new Date(h.clock.now).toISOString().slice(0, 10)
    await h.db.prepare('INSERT INTO usage_days VALUES (?,?)').bind(today, JSON.stringify({ 'd1.rowsRead': 900, 'by:d1.rowsRead': { [D1]: 900 }, 'by:d1.bytes': { [D1]: 4096 } })).run()
    expect((await h.call('POST', '/api/m/databases/names', { text: `${D1} orbit` })).data).toEqual({ named: 1 })
    const d = await view()
    expect(d.databases).toContainEqual(expect.objectContaining({ id: `cf:d1:${D1}`, name: 'orbit', reads: 900, bytes: 4096 }))
    // Orbit's own database is always listed, with or without numbers.
    expect(d.databases).toContainEqual(expect.objectContaining({ id: 'cf:d1:orbit', copyable: true }))
    expect(d.allowances).toContainEqual({ provider: 'cloudflare', metric: 'd1.rowsRead', used: 900, limit: 5_000_000, per: 'day' })
  })

  it('reads Turso with get requests only and fills the past a few days a run', async () => {
    h = await harness({ ORBIT_TURSO_TOKEN: 'turso-token', ORBIT_TURSO_ORG: 'me' })
    await h.signIn()
    const seen: { method: string; url: string }[] = []
    h.outbound.handler = (url, init) => {
      seen.push({ method: init?.method ?? 'GET', url })
      const { pathname } = new URL(url)
      if (pathname.endsWith('/databases')) return Response.json({ databases: [{ Name: 'cpns', DbId: 'abc', Hostname: 'cpns-me.turso.io', block_reads: false, block_writes: true, delete_protection: true }] })
      if (pathname.endsWith('/organizations/me/usage')) return Response.json({ organization: { usage: { databases: 1, rows_read: 700 }, databases: [{ uuid: 'abc', total: { rows_read: 700, rows_written: 7, storage_bytes: 8192 } }] } })
      if (pathname.endsWith('/subscription')) return Response.json({ subscription: { plan: 'starter' } })
      if (pathname.endsWith('/plans')) return Response.json({ plans: [{ name: 'starter', quotas: { rowsRead: 1000, rowsWritten: 1000, storage: 1e9 } }] })
      return Response.json({ database: { total: { rows_read: 10, rows_written: 1, storage_bytes: 8192 } } })
    }
    await h.app.scheduled(h.env)
    const d = await view()
    expect(d.databases.find((x: any) => x.id === 'turso:abc')).toMatchObject({ name: 'cpns', reads: 10, bytes: 8192, problems: [expect.objectContaining({ code: 'db_blocked_writes' })] })
    const turso = seen.filter((s) => s.url.startsWith('https://api.turso.tech/'))
    expect(turso.every((s) => s.method === 'GET')).toBe(true)
    expect(turso.filter((s) => s.url.includes('/databases/cpns/usage')).length).toBe(10)
    expect((await h.call('GET', '/api/attention')).data.map((i: any) => i.code)).toEqual(expect.arrayContaining(['db_blocked_writes', 'db_allowance']))
  })

  const libsql = (seen: string[]) => (url: string, init?: RequestInit) => {
    seen.push(String(init?.body))
    const cell = (value: string) => ({ type: 'text', value })
    const answers = [[[cell('10')]], [[cell('4096')]], [[cell('table'), cell('3')], [cell('index'), cell('2')]]]
    return Response.json({ results: answers.map((rows) => ({ type: 'ok', response: { result: { rows } } })) })
  }

  it('sends a custom server only the listed statements and keeps its token sealed', async () => {
    h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
    await h.signIn()
    const seen: string[] = []
    h.outbound.handler = libsql(seen)
    const res = await h.call('POST', '/api/m/databases/custom', { name: 'notes', url: 'libsql://notes.example.com', token: 'SECRET-TOKEN' })
    expect(res.status).toBe(200)
    const sent = JSON.parse(seen[0]).requests.filter((r: any) => r.type === 'execute').map((r: any) => r.stmt.sql)
    expect(sent).toEqual([...STATEMENTS])
    expect((await view()).databases.find((x: any) => x.provider === 'custom')).toMatchObject({ name: 'notes', bytes: 40960, tables: 3, indexes: 2 })
    let stored = ''
    for (const t of ['databases', 'database_days', 'audit', 'events']) stored += JSON.stringify((await h.db.prepare(`SELECT * FROM ${t}`).all()).results)
    expect(stored).not.toContain('SECRET-TOKEN')
  })

  it('refuses office hosts, password managers and anything that is not public https', async () => {
    h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
    await h.signIn()
    h.outbound.handler = () => { throw new Error('must not be called') }
    for (const url of ['https://db.fast-8.com', 'http://notes.example.com', 'https://127.0.0.1', 'https://vault.bitwarden.com']) {
      const res = await h.call('POST', '/api/m/databases/custom', { name: 'x', url, token: 't' })
      expect([400, 403], url).toContain(res.status)
    }
  })
})
