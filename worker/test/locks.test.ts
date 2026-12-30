import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from '../../web/src/i18n/settings.en.ts'
import id from '../../web/src/i18n/settings.id.ts'
import { FIXED, LOCKS } from '../src/locks.ts'
import { harness } from './harness.ts'

describe('the list of locks', () => {
  const source = (dir: URL): string => readdirSync(dir, { withFileTypes: true }).map((f) => (f.isDirectory() ? source(new URL(`${f.name}/`, dir)) : readFileSync(new URL(f.name, dir), 'utf8'))).join('\n')
  const code = source(new URL('../src/', import.meta.url))

  it('has words for every lock, in both languages', () => {
    for (const words of [en, id]) {
      const actions = words.locks.actions as Record<string, Record<string, unknown>>
      expect([...LOCKS, ...FIXED].filter((l) => !actions[l.split('.')[0]]?.[l.split('.')[1]])).toEqual([])
    }
  })

  it('has no lock that guards nothing', () => {
    expect(LOCKS.filter((l) => !code.includes(`lock: '${l}'`) && !code.includes(`gate(c, '${l}')`))).toEqual([])
  })
})

describe('switching locks', () => {
  let h: Awaited<ReturnType<typeof harness>>
  let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
  beforeEach(async () => { h = await harness(); key = await h.signIn() })
  afterEach(async () => { await h.close() })

  const flip = (ids: string[], on: boolean) => h.call('PUT', '/api/locks', { ids, on })
  const down = (on: boolean) => h.call('PUT', '/api/lockdown', { on })
  const state = async () => (await h.call('GET', '/api/locks')).data
  // A write that wants a recent login, and one that wants proof in the request itself.
  const recent = () => h.call('POST', '/api/m/tools/rules/remove', {})
  const proof = () => h.call('DELETE', '/api/m/databases/backups/1', {})
  const later = () => h.advance(10 * 60)
  const logged = async (action: string) => (await h.db.prepare('SELECT target FROM audit WHERE action = ?').bind(action).all<{ target: string }>()).results.map((r) => r.target)

  it('starts with every lock on', async () => {
    expect(await state()).toMatchObject({ off: [], lockdown_at: 0 })
    later()
    expect((await recent()).data.error).toBe('reauth')
    expect((await proof()).data.error).toBe('confirm')
  })

  it('needs a recent passkey to switch one off, and none to switch it on', async () => {
    later()
    expect((await flip(['tools.rules'], false)).data.error).toBe('reauth')
    expect((await state()).off).toEqual([])
    await h.login(key)
    expect((await flip(['tools.rules', 'databases.backup_delete'], false)).status).toBe(200)
    later()
    expect((await recent()).data.error).not.toBe('reauth')
    expect((await proof()).status).toBe(404)
    expect((await flip(['tools.rules'], true)).status).toBe(200)
    expect((await recent()).data.error).toBe('reauth')
    expect(await logged('lock.switch')).toEqual(['- tools.rules databases.backup_delete', '+ tools.rules'])
  })

  it('turns every lock on in lockdown and brings the choices back after it', async () => {
    await flip(['tools.rules', 'databases.backup_delete'], false)
    later()
    expect((await down(true)).status).toBe(200)
    expect((await recent()).data.error).toBe('reauth')
    expect((await proof()).data.error).toBe('confirm')
    expect((await down(false)).data.error).toBe('reauth')
    expect((await flip(['tools.rules'], false)).data.error).toBe('reauth')
    await h.login(key)
    expect((await flip(['devices.power'], false)).data.error).toBe('lockdown')
    expect((await state()).off).toEqual(['tools.rules', 'databases.backup_delete'])
    expect((await down(false)).status).toBe(200)
    later()
    expect((await proof()).status).toBe(404)
    expect([(await logged('lockdown.on')).length, (await logged('lockdown.off')).length]).toEqual([1, 1])
  })

  it('switches the gates of the account actions too', async () => {
    later()
    expect((await h.call('POST', '/api/push/start')).data.error).toBe('reauth')
    await h.login(key)
    await flip(['core.push', 'core.settings'], false)
    later()
    expect((await h.call('POST', '/api/push/start')).data.error).not.toBe('reauth')
    expect((await h.call('PUT', '/api/settings', { changes: { 'security.lock.idle': 3600 } })).status).toBe(200)
  })

  it('never switches off what protects the locks', async () => {
    for (const id of [...FIXED, 'nope']) expect((await flip([id], false)).status).toBe(400)
    await flip([...LOCKS], false)
    later()
    expect((await h.call('POST', '/api/auth/pin', { pin: '123456' })).data.error).toBe('reauth')
    expect((await h.call('POST', '/api/auth/register/start', {})).data.error).toBe('reauth')
    expect((await h.call('DELETE', '/api/account/passkeys/x')).data.error).toBe('reauth')
    expect((await flip(['kanban.run'], false)).data.error).toBe('reauth')
  })

  it('needs a session', async () => {
    h.cookie = ''
    expect([(await state()).error, (await down(true)).status, (await flip(['kanban.run'], false)).status]).toEqual(['unauthorized', 401, 401])
  })
})
