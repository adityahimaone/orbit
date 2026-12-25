import { afterEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

const insert = (key: string, category = 'system', code = 'upstream_cut') =>
  h.db.prepare("INSERT INTO notices (at, category, module, level, code, params, key) VALUES (?,?,'core','info',?,'{}',?) ON CONFLICT(key) DO UPDATE SET times=times+1, read_at=NULL").bind(Math.floor(h.clock.now / 1000), category, code, key).run()
const view = async () => (await h.call('GET', '/api/notices')).data

describe('notice center', () => {
  it('counts unread, raises a counter on a repeat and remembers what was read on the server', async () => {
    h = await harness()
    await h.signIn()
    await insert('a')
    await insert('a')
    expect((await view()).notices).toEqual([expect.objectContaining({ times: 2, unread: true })])
    expect((await h.call('GET', '/api/notices/count')).data).toEqual({ unread: 1, actionable: 0 })
    await h.call('POST', '/api/notices/read', {})
    expect((await view()).unread).toBe(0)
    await insert('a')
    expect((await view()).unread).toBe(1)
  })

  it('hides a muted kind and a category that is switched off, and audits the mute', async () => {
    h = await harness()
    await h.signIn()
    await insert('a')
    await insert('b', 'email', 'mail_new_urgent')
    await h.call('POST', '/api/notices/mute', { module: 'core', code: 'upstream_cut', on: true })
    expect((await view()).notices.map((n: any) => n.code)).toEqual(['mail_new_urgent'])
    await h.db.prepare("INSERT INTO settings (key, value) VALUES ('notifications.bell.email', 'false')").run()
    expect((await view()).notices).toEqual([])
    const audit = await h.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'notices.mute'").first<{ n: number }>()
    expect(audit!.n).toBe(1)
  })

  it('needs a signed-in owner', async () => {
    h = await harness()
    expect((await h.call('GET', '/api/notices')).status).toBe(401)
  })
})
