import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import en from '../../web/src/i18n/settings.en.ts'
import id from '../../web/src/i18n/settings.id.ts'
import { modules } from '../src/app.ts'
import { type Module, Registry } from '../src/registry.ts'
import { idle } from '../src/session.ts'
import { choice, loosens, names, Settings } from '../src/settings.ts'
import { harness } from './harness.ts'

// Every setting Orbit has. When you remove one, move its key to RETIRED: a new setting must
// never pick up a value that was chosen for something else.
const KEYS = [
  'security.lock.idle', 'security.lock.away', 'security.lock.length', 'security.lock.recent',
  'notifications.send.level', 'notifications.send.wait', 'notifications.send.summary', 'notifications.send.snooze',
  ...['apps', 'devices', 'cloudflare', 'github', 'renewal', 'vault', 'tools', 't3', 'browser', 'kanban', 'usage', 'jev', 'mail', 'databases', 'security'].map((m) => `notifications.send.${m}`),
  ...['security', 'system', 'email', 'data', 'agents'].flatMap((c) => [`notifications.bell.${c}`, `notifications.bell.tg${c}`]),
  'notifications.push.problems', 'notifications.push.approvals',
  'notifications.quiet.on', 'notifications.quiet.from', 'notifications.quiet.to',
  'modules.apps.slow', 'modules.apps.memory', 'modules.apps.cpu', 'modules.apps.errors', 'modules.apps.slo', 'modules.apps.weekly', 'modules.devices.disk', 'modules.cloudflare.cert', 'modules.github.ignore', 'modules.renewal.monthly', 'modules.renewal.yearly',
  'modules.jev.calls', 'modules.jev.tokens', 'modules.jev.sure',
  'modules.today.start', 'modules.today.end', 'modules.today.minutes', 'modules.today.remind', 'modules.today.jev', 'modules.today.morning', 'modules.security.jev',
  'agents.approvals.wait', 'agents.careful.length', 'data.retention.events', 'data.retention.calls', 'data.retention.runs',
]
const RETIRED: string[] = []

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness() })
afterEach(async () => { await h.close() })

const put = (changes: unknown) => h.call('PUT', '/api/settings', { changes })
const value = async (key: string) => (await h.call('GET', '/api/settings')).data.find((s: { key: string }) => s.key === key)
const rows = async () => (await h.db.prepare('SELECT key, value, unused_at FROM settings ORDER BY key').all()).results
const audit = async () => (await h.db.prepare("SELECT target FROM audit WHERE action = 'setting.change' ORDER BY seq").all<{ target: string }>()).results.map((r) => r.target)

describe('the definitions', () => {
  const { defs } = new Registry({} as never, {} as never, modules).settings

  it('are all listed, once, and no removed key is used again', () => {
    const keys = defs.flatMap((d) => [d.key, ...(d.was ?? [])])
    expect(new Set(keys).size).toBe(keys.length)
    expect(defs.map((d) => d.key).sort()).toEqual([...KEYS].sort())
    expect(keys.filter((k) => RETIRED.includes(k))).toEqual([])
  })

  it('have a page, a default that can be chosen, and a safe direction for security', () => {
    for (const d of defs) {
      expect(d.key).toMatch(/^[a-z]+\.[a-z]+\.[a-z0-9]+$/)
      if (d.max === undefined) expect(d.options).toContain(d.default)
      else expect(d.default).toEqual([])
      expect(new Set(d.options).size).toBe(d.options.length)
      if (/^(security|agents|data)\./.test(d.key)) expect(d.safer, d.key).toBeDefined()
    }
    for (const m of modules) for (const d of m.settings ?? []) expect(d.key.startsWith(`modules.${m.id}.`)).toBe(true)
  })

  it('have words in both languages', () => {
    for (const words of [en, id]) {
      for (const d of defs) {
        const [group, page, name] = d.key.split('.')
        const entry = (words.items as any)[group]?.[page]?.[name]
        expect(entry?.label, d.key).toBeTruthy()
        expect(entry?.note, d.key).toBeTruthy()
        for (const o of d.options) if (!d.unit || typeof o !== 'number' || (d.unit === 'duration' && o === 0)) expect((words.value as any)[String(o)], `${d.key} ${o}`).toBeTruthy()
      }
    }
  })
})

describe('changing a setting', () => {
  beforeEach(async () => { await h.signIn() })

  it('needs a session', async () => {
    h.cookie = ''
    expect((await h.call('GET', '/api/settings')).status).toBe(401)
    expect((await put({ 'security.lock.idle': 60 })).status).toBe(401)
    expect((await h.call('DELETE', '/api/settings/security.lock.idle')).status).toBe(401)
  })

  it('saves a safer value at once and asks for the passkey before a looser one', async () => {
    h.advance(6 * 60)
    expect((await put({ 'security.lock.idle': 300 })).status).toBe(200)
    expect(await value('security.lock.idle')).toMatchObject({ value: 300, default: 900 })
    expect((await put({ 'security.lock.idle': 1800 })).data).toEqual({ error: 'reauth' })
    // Going back to a looser default is a looser value too.
    expect((await h.call('DELETE', '/api/settings/security.lock.idle')).data).toEqual({ error: 'reauth' })
    expect((await value('security.lock.idle')).value).toBe(300)
    expect(await audit()).toEqual(['security.lock.idle: 900 > 300'])
  })

  it('saves nothing when one of several changes is refused', async () => {
    h.advance(6 * 60)
    expect((await put({ 'security.lock.idle': 60, 'security.lock.recent': 900 })).status).toBe(403)
    expect((await put({ 'security.lock.idle': 60, 'security.lock.recent': 7 })).data).toEqual({ error: 'bad_setting' })
    expect((await put({ 'security.lock.idle': 60, 'security.lock.nope': 1 })).data).toEqual({ error: 'unknown_setting' })
    for (const bad of [null, [], 'x', { 'security.lock.idle': '60' }, { 'security.lock.idle': null }]) expect((await put(bad)).status).toBe(400)
    expect(await rows()).toEqual([])
    expect(await audit()).toEqual([])
  })

  it('stores only what differs from the default', async () => {
    await put({ 'security.lock.idle': 1800, 'security.lock.away': 60 })
    expect((await rows()).map((r) => [r.key, r.value])).toEqual([['security.lock.away', '60'], ['security.lock.idle', '1800']])
    await h.call('DELETE', '/api/settings/security.lock.idle')
    await put({ 'security.lock.away': 'off' })
    expect(await rows()).toEqual([])
    expect(await audit()).toEqual(['security.lock.idle: 900 > 1800', 'security.lock.away: off > 60', 'security.lock.idle: 1800 > 900', 'security.lock.away: 60 > off'])
  })

  it('falls back to the default when a stored value no longer fits, and says so', async () => {
    await h.db.prepare("INSERT INTO settings (key, value) VALUES ('security.lock.idle', '7200')").run()
    expect(await value('security.lock.idle')).toMatchObject({ value: 900, ignored: true })
    await h.call('DELETE', '/api/settings/security.lock.idle')
    expect(await rows()).toEqual([])
    expect(await audit()).toEqual([])
  })
})

describe('adding, renaming and removing', () => {
  const slow = choice('modules.demo.slow', { options: [1, 2, 3], default: 2 })
  const demo = { id: 'demo', sources: () => [], read: async () => null, attention: async () => [], settings: [slow] } as Module
  const now = 1_800_000_000
  const set = (defs: Settings['defs']) => new Settings(h.db, defs)

  it('takes a setting from a module and hides it while the module is off', async () => {
    const reg = new Registry(h.env, { now: () => h.clock.now, fetch }, [demo])
    expect(await reg.setting(slow)).toBe(2)
    await reg.settings.save(await reg.settings.plan({ 'modules.demo.slow': 3 }))
    expect(await reg.setting(slow)).toBe(3)
    expect((await reg.settings.list(new Set())).map((s) => s.key)).toContain('modules.demo.slow')
    expect((await reg.settings.list(new Set(['demo']))).map((s) => s.key)).not.toContain('modules.demo.slow')
  })

  it('finds a value under the old name and moves it on the next change', async () => {
    const s = set([slow])
    await s.save(await s.plan({ 'modules.demo.slow': 3 }))
    const renamed = choice('modules.demo.limit', { options: [1, 2, 3], default: 2, was: ['modules.demo.slow'] })
    const next = set([renamed])
    await h.db.batch(next.sweep(now))
    expect(await next.get(renamed)).toBe(3)
    await next.save(await next.plan({ 'modules.demo.limit': 1 }))
    expect((await rows()).map((r) => [r.key, r.value])).toEqual([['modules.demo.limit', '1']])
  })

  it('keeps the value of a removed setting for 30 days', async () => {
    const s = set([slow])
    await s.save(await s.plan({ 'modules.demo.slow': 3 }))
    await h.db.batch(set([]).sweep(now))
    expect((await rows())[0].unused_at).toBe(now)
    // It came back in time.
    await h.db.batch(set([slow]).sweep(now + 29 * 86400))
    expect((await rows())[0].unused_at).toBe(null)
    await h.db.batch(set([]).sweep(now + 40 * 86400))
    await h.db.batch(set([]).sweep(now + 69 * 86400))
    expect(await rows()).toHaveLength(1)
    await h.db.batch(set([]).sweep(now + 71 * 86400))
    expect(await rows()).toEqual([])
  })

  it('runs the cleanup from cron without touching values in use', async () => {
    await h.signIn()
    await put({ 'security.lock.idle': 300 })
    await h.db.prepare("INSERT INTO settings (key, value) VALUES ('old.page.gone', '1')").run()
    await h.app.scheduled(h.env)
    expect((await rows()).map((r) => [r.key, r.unused_at === null])).toEqual([['old.page.gone', false], ['security.lock.idle', true]])
  })

  it('keeps a list of names: checked, sorted, once each', async () => {
    const list = names('modules.demo.list', 3)
    const s = set([list])
    await s.save(await s.plan({ 'modules.demo.list': ['b/two', 'a/one', 'b/two'] }))
    expect(await s.get(list)).toEqual(['a/one', 'b/two'])
    for (const bad of ['a/one', ['a b'], [1], [''], ['a', 'b', 'c', 'd']]) await expect(s.plan({ 'modules.demo.list': bad })).rejects.toThrow('bad_setting')
    await s.save(await s.plan({ 'modules.demo.list': [] }))
    expect(await rows()).toEqual([])
    await h.db.prepare("INSERT INTO settings (key, value) VALUES ('modules.demo.list', '{oops')").run()
    expect(await set([list]).list(new Set())).toMatchObject([{ value: [], ignored: true }])
  })

  it('knows which way is looser', () => {
    const last = choice('security.x.y', { options: [1, 2, 3], default: 2, safer: 'last' })
    expect(loosens({ def: idle, from: 300, to: 900 })).toBe(true)
    expect(loosens({ def: idle, from: 900, to: 300 })).toBe(false)
    expect(loosens({ def: last, from: 2, to: 1 })).toBe(true)
    expect(loosens({ def: last, from: 2, to: 3 })).toBe(false)
    expect(loosens({ def: slow, from: 1, to: 3 })).toBe(false)
  })
})

describe('the lock settings', () => {
  beforeEach(async () => { await h.signIn(); await h.call('POST', '/api/auth/pin', { pin: '246810' }) })
  const status = async () => (await h.call('GET', '/api/modules')).status
  const seen = () => h.call('GET', '/api/events')

  it('locks after the chosen time without input', async () => {
    await put({ 'security.lock.idle': 60 })
    expect((await seen()).data).toMatchObject({ idle: 60, away: 'off' })
    h.advance(59)
    expect(await status()).toBe(200)
    h.advance(1)
    expect(await status()).toBe(423)
    expect((await put({ 'security.lock.idle': 3600 })).status).toBe(423)
  })

  it('locks once no tab was visible for the chosen time, whatever the input', async () => {
    h.advance(280)
    await put({ 'security.lock.away': 60 })
    for (let i = 0; i < 8; i++) { h.advance(15); expect((await seen()).status).toBe(200) }
    h.advance(59)
    expect(await status()).toBe(200) // Requests other than the visible report do not count.
    h.advance(1)
    expect(await status()).toBe(423)
    expect((await seen()).status).toBe(423)
    expect((await h.call('POST', '/api/auth/unlock', { pin: '246810' })).status).toBe(200)
    expect(await status()).toBe(200)
  })

  it('forgives two missed reports when the lock is set to at once', async () => {
    await put({ 'security.lock.away': 0 })
    h.advance(44)
    expect((await seen()).status).toBe(200)
    h.advance(45)
    expect(await status()).toBe(423)
  })

  it('ends open sessions sooner when the time is shortened, and never revives them', async () => {
    const stay = async (minutes: number) => { for (let i = 0; i < minutes; i += 10) { h.advance(600); await h.call('POST', '/api/auth/ping') } }
    await stay(230)
    expect((await put({ 'security.lock.length': 4 * 3600 })).status).toBe(200)
    expect(await status()).toBe(200)
    await stay(10)
    expect(await status()).toBe(401)
  })

  it('gives a new session the longer time, in the cookie too', async () => {
    const key = await h.signIn()
    await put({ 'security.lock.length': 24 * 3600 })
    const res = await h.login(key)
    expect(res.headers.get('Set-Cookie')).toContain('Max-Age=86400;')
    for (let i = 0; i < 143; i++) { h.advance(600); await h.call('POST', '/api/auth/ping') }
    expect(await status()).toBe(200)
    h.advance(600)
    expect(await status()).toBe(401)
  })

  it('leaves a locked screen locked when another session makes the lock looser', async () => {
    const key = await h.signIn()
    const cafe = h.cookie
    h.advance(20 * 60)
    h.cookie = ''
    await h.login(key)
    expect((await put({ 'security.lock.idle': 3600 })).status).toBe(200)
    expect(await status()).toBe(200)
    h.cookie = cafe
    expect(await status()).toBe(423)
  })

  it('uses the chosen time for a recent passkey', async () => {
    await put({ 'security.lock.recent': 60 })
    h.advance(61)
    expect((await h.call('POST', '/api/auth/register/start', { code: '' })).data).toEqual({ error: 'reauth' })
  })

  it('does not let an open screen set or change the PIN', async () => {
    h.advance(6 * 60)
    expect((await h.call('POST', '/api/auth/pin', { pin: '999999' })).data).toEqual({ error: 'reauth' })
    await h.call('POST', '/api/auth/lock')
    expect((await h.call('POST', '/api/auth/unlock', { pin: '246810' })).status).toBe(200)
  })
})

describe('the module settings', () => {
  beforeEach(async () => { await h.signIn() })
  const keys = async () => (await h.call('GET', '/api/attention')).data.map((i: { key: string }) => i.key)

  it('use the chosen notice for renewals at once', async () => {
    const due = (days: number) => new Date(h.clock.now + days * 86400e3).toISOString().slice(0, 10)
    for (const [name, days, cycle] of [['Month', 10, 'monthly'], ['Year', 45, 'yearly']] as const) await h.call('POST', '/api/m/renewal/items', { name, due: due(days), cycle, amount: '', vault_url: '' })
    expect(await keys()).toEqual([])
    await put({ 'modules.renewal.monthly': 14 })
    expect(await keys()).toEqual([expect.stringMatching(new RegExp(`:${due(10)}$`))])
    await put({ 'modules.renewal.yearly': 60 })
    expect(await keys()).toHaveLength(2)
    await h.call('DELETE', '/api/settings/modules.renewal.monthly')
    expect(await keys()).toEqual([expect.stringMatching(new RegExp(`:${due(45)}$`))])
  })

  it('leave ignored repositories on the page but out of the attention list', async () => {
    h.env.ORBIT_GITHUB_TOKEN = 't'
    const at = Math.floor(h.clock.now / 1000)
    const repos = ['me/a', 'me/b'].map((name) => ({ name, url: 'https://github.com', alerts: 1, ci: 'failure' }))
    await h.db.prepare("INSERT INTO source_state (source, payload, ok_at, tried_at) VALUES ('github', ?, ?, ?)").bind(JSON.stringify({ prs: [], repos }), at, at).run()
    await put({ 'modules.github.ignore': ['me/a'] })
    expect((await keys()).sort()).toEqual(['github:alerts:me/b', 'github:ci:me/b'])
    const page = (await h.call('GET', '/api/m/github/list')).data
    expect([page.ignored, page.data.repos.length]).toEqual([['me/a'], 2])
    expect(await audit()).toEqual(['modules.github.ignore: +me/a'])
  })

  it('carry the quiet hours over from the old table', async () => {
    await h.db.prepare('UPDATE alert_config SET quiet = 0, quiet_from = 23').run()
    for (const line of readFileSync(new URL('../migrations/0030_quiet_hours.sql', import.meta.url), 'utf8').split('\n')) if (line && !line.startsWith('--')) await h.db.prepare(line).run()
    expect([(await value('notifications.quiet.on')), (await value('notifications.quiet.from')), (await value('notifications.quiet.to'))]).toMatchObject([{ value: false }, { value: 23 }, { value: 7, ignored: false }])
  })
})
