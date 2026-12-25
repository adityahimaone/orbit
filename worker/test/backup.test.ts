import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { nextMidnight, ownId, targetName } from '../src/backup.ts'
import { verdict } from '../src/modules/databases.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

/** Turso's platform API, with a real SQLite behind every database it is asked to make. */
function turso(o: { readOnly?: boolean; lose?: string } = {}) {
  const made = new Map<string, DatabaseSync>()
  const calls: string[] = []
  const bound = (a: any) => (a.type === 'null' ? null : a.type === 'blob' ? Buffer.from(a.base64, 'base64') : a.type === 'integer' ? BigInt(a.value) : a.value)
  const handler = (url: string, init?: RequestInit) => {
    const { hostname, pathname } = new URL(url)
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${hostname}${pathname}`)
    if (hostname === 'api.turso.tech') {
      const path = pathname.replace('/v1/organizations/me', '')
      if (path === '/groups') return Response.json({ groups: [{ name: 'default' }] })
      if (path === '/databases' && method === 'POST') {
        if (o.readOnly) return Response.json({ error: 'forbidden' }, { status: 403 })
        const { name } = JSON.parse(String(init!.body))
        if (made.has(name)) return Response.json({ error: 'exists' }, { status: 409 })
        made.set(name, new DatabaseSync(':memory:'))
        return Response.json({ database: { Name: name, DbId: name, Hostname: `${name}.turso.io` } })
      }
      if (path.endsWith('/auth/tokens')) return Response.json({ jwt: 'db-token' })
      if (method === 'DELETE') { made.delete(path.split('/')[2]); return Response.json({ database: path.split('/')[2] }) }
      return Response.json({})
    }
    const db = made.get(hostname.replace('.turso.io', ''))!
    const results = JSON.parse(String(init!.body)).requests.map((r: any) => {
      if (r.type === 'close') return { type: 'ok' }
      try {
        const sql: string = r.stmt.sql
        if (o.lose && sql.startsWith(`INSERT OR REPLACE INTO "${o.lose}"`)) return { type: 'ok', response: { result: { rows: [] } } }
        const q = db.prepare(sql)
        const rows = q.all(...(r.stmt.args ?? []).map(bound)).map((row: any) => Object.values(row).map((v) => ({ type: 'text', value: String(v) })))
        return { type: 'ok', response: { result: { rows } } }
      } catch (e) {
        return { type: 'error', error: { message: String(e) } }
      }
    })
    return Response.json({ results })
  }
  return { made, calls, handler }
}

const ENV = { ORBIT_TURSO_TOKEN: 'turso-token', ORBIT_TURSO_ORG: 'me', ORBIT_PIN_PEPPER: 'p'.repeat(32) }
const view = async () => (await h.call('GET', '/api/m/databases/list')).data

/** A work mail that must stay behind, and more rows than fit in one batch. */
async function seed() {
  await h.db.prepare("INSERT INTO mail_accounts VALUES ('mine','personal',0,0,0,'',0), ('office','work',0,0,0,'',0)").run()
  for (const account of ['mine', 'office']) await h.db.prepare("INSERT INTO mails (account, thread, at, secret, nonce, key_id, sender_hash, unread, category, level, reason) VALUES (?, 't1', 1, 's','n','k','h', 0, 'dev', 'low', 'r')").bind(account).run()
  for (let i = 0; i < 1200; i += 40) await h.db.prepare(`INSERT INTO probe_minutes VALUES ${Array.from({ length: 40 }, () => '(?,?)').join(',')}`).bind(...Array.from({ length: 40 }, (_, n) => [i + n, '{}']).flat()).run()
}

describe('backups', () => {
  it('runs at midnight in Jakarta and names each database after its minute', () => {
    const at = Date.parse('2026-12-24T09:00:00Z') / 1000
    expect(new Date(nextMidnight(at) * 1000).toISOString()).toBe('2026-12-24T17:00:00.000Z')
    expect(new Date(nextMidnight(nextMidnight(at), 3) * 1000).toISOString()).toBe('2026-12-27T17:00:00.000Z')
    expect(targetName('orbit', at)).toBe('orbit-backup-20261224-1600')
    expect(targetName('My DB!', at)).toBe('my-db-backup-20261224-1600')
  })

  it('copies the whole database into a new one and leaves work mail out', async () => {
    h = await harness(ENV)
    await h.signIn()
    await seed()
    const fake = turso()
    h.outbound.handler = fake.handler
    expect((await h.call('POST', `/api/m/databases/backup/${ownId()}`)).status).toBe(200)
    for (let i = 0; i < 5 && (await view()).backups[0].status === 'running'; i++) await h.app.scheduled(h.env)
    const [run] = (await view()).backups
    expect(run).toMatchObject({ status: 'ok', how: 'manual', target: 'orbit-backup-20261224-1600', readable: true, error: '' })
    const copy = fake.made.get(run.target)!
    const count = (t: string) => Number((copy.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as any).n)
    expect(copy.prepare('SELECT account FROM mails').all()).toEqual([expect.objectContaining({ account: 'mine' })])
    expect(count('credentials')).toBe(1)
    expect(count('probe_minutes')).toBe(1200)
    expect(count('sessions')).toBe(0)
    expect(run.tables).toBeGreaterThan(50)
    expect(run.rows).toBeGreaterThan(1)
    // Triggers come over after the rows.
    expect(() => copy.exec('DELETE FROM audit')).toThrow(/append-only/)
    expect(fake.calls.filter((c) => c.startsWith('DELETE'))).toEqual([])
    expect((await view()).databases.find((d: any) => d.id === ownId())).toMatchObject({ name: 'orbit' })

    // The next one is a new database, and the older copy stays as it was.
    h.clock.now += 1000
    await h.call('POST', `/api/m/databases/backup/${ownId()}`)
    for (let i = 0; i < 5 && (await view()).backups[0].status === 'running'; i++) await h.app.scheduled(h.env)
    expect((await view()).backups.map((b: any) => b.target)).toEqual(['orbit-backup-20261224-1600-2', 'orbit-backup-20261224-1600'])
  })

  it('sends large rows in small requests and still copies every one', async () => {
    h = await harness(ENV)
    await h.signIn()
    for (let i = 0; i < 12; i++) await h.db.prepare('INSERT INTO probe_minutes VALUES (?,?)').bind(i, 'x'.repeat(150_000)).run()
    const fake = turso()
    let largest = 0
    h.outbound.handler = (url, init) => {
      largest = Math.max(largest, String(init?.body ?? '').length)
      return fake.handler(url, init)
    }
    await h.call('POST', `/api/m/databases/backup/${ownId()}`)
    for (let i = 0; i < 5 && (await view()).backups[0].status === 'running'; i++) await h.app.scheduled(h.env)
    const [run] = (await view()).backups
    expect(run.status).toBe('ok')
    expect((fake.made.get(run.target)!.prepare('SELECT COUNT(*) AS n FROM probe_minutes').get() as any).n).toBe(12)
    expect(largest).toBeLessThan(1_000_000)
  })

  it('starts on its own every third midnight', async () => {
    h = await harness(ENV)
    await h.signIn()
    const fake = turso()
    h.outbound.handler = fake.handler
    const tick = async () => { for (let i = 0; i < 4; i++) { h.clock.now += 61_000; await h.app.scheduled(h.env) } }
    await tick()
    expect(fake.made.size).toBe(0)
    h.clock.now = Date.parse('2026-12-24T17:01:00Z')
    await tick()
    expect([...fake.made.keys()]).toEqual([expect.stringMatching(/^orbit-backup-20261225-00/)])
    h.clock.now = Date.parse('2026-12-26T17:01:00Z')
    await tick()
    expect(fake.made.size).toBe(1)
    h.clock.now = Date.parse('2026-12-27T17:01:00Z')
    await tick()
    expect(fake.made.size).toBe(2)
  })

  it('says why it failed and raises an item that alerts', async () => {
    h = await harness(ENV)
    await h.signIn()
    h.outbound.handler = turso({ readOnly: true }).handler
    await h.call('POST', `/api/m/databases/backup/${ownId()}`)
    const [run] = (await view()).backups
    expect(run).toMatchObject({ status: 'failed', error: 'backup_token_read_only' })
    await h.app.scheduled(h.env)
    expect((await h.call('GET', '/api/attention')).data).toContainEqual(expect.objectContaining({ code: 'db_backup_failed', severity: 'danger', detail: 'backup_token_read_only' }))
  })

  it('fails a copy whose counts do not match the source', async () => {
    h = await harness(ENV)
    await h.signIn()
    h.outbound.handler = turso({ lose: 'credentials' }).handler
    await h.call('POST', `/api/m/databases/backup/${ownId()}`)
    for (let i = 0; i < 5 && (await view()).backups[0].status === 'running'; i++) await h.app.scheduled(h.env)
    expect((await view()).backups[0]).toMatchObject({ status: 'failed', error: 'backup_count_mismatch' })
  })

  it('deletes a backup only with the PIN or a passkey in the request', async () => {
    h = await harness(ENV)
    await h.signIn()
    const fake = turso()
    h.outbound.handler = fake.handler
    await h.call('POST', `/api/m/databases/backup/${ownId()}`)
    for (let i = 0; i < 5 && (await view()).backups[0].status === 'running'; i++) await h.app.scheduled(h.env)
    const [run] = (await view()).backups
    expect((await h.call('DELETE', `/api/m/databases/backups/${run.id}`)).status).toBe(403)
    expect(fake.made.size).toBe(1)
    expect((await h.call('POST', '/api/auth/pin', { pin: '482915' })).status).toBe(200)
    expect((await h.call('DELETE', `/api/m/databases/backups/${run.id}`, { proof: { pin: '482915' } })).status).toBe(200)
    expect(fake.made.size).toBe(0)
    expect((await view()).backups[0]).toMatchObject({ status: 'deleted' })
    const audit = JSON.stringify((await h.db.prepare('SELECT * FROM audit').all()).results)
    expect(audit).not.toContain('482915')
  })

  it('advises to stay while D1 has room, and says which limit is tight when it does not', () => {
    expect(verdict({ largest: 3_000_000, total: 3_000_000, readsDay: 400_000, writesDay: 14_000, rows: 30_000 })).toMatchObject({ advice: 'stay' })
    expect(verdict({ largest: 3_000_000, total: 3_000_000, readsDay: 400_000, writesDay: 90_000, rows: 30_000 })).toMatchObject({ advice: 'consider', tight: 'writes' })
    expect(verdict({ largest: 3_000_000, total: 3_000_000, readsDay: 40_000_000, writesDay: 900_000, rows: 30_000 })).toMatchObject({ advice: 'neither' })
  })
})
