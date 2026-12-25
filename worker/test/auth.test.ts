import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, ORIGIN, passkey } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness() })
afterEach(async () => { await h.close() })

describe('Cloudflare Access', () => {
  it('guards the API and static files', async () => {
    const bad = [
      '', 'garbage',
      await h.jwt({}, { aud: 'other' }),
      await h.jwt({}, { iss: 'https://evil.example' }),
      await h.jwt({}, { exp: Math.floor(Date.now() / 1000) - 60 }),
      h.agentJWT,
      await h.jwt({ common_name: 'svc.access' }),
    ]
    for (const token of bad) {
      for (const path of ['/', '/assets/x.js', '/api/auth/state']) {
        expect((await h.call('GET', path, undefined, { 'Cf-Access-Jwt-Assertion': token })).status).toBe(403)
      }
    }
    expect((await h.call('GET', '/')).status).toBe(200)
    expect((await h.call('GET', '/api/auth/state')).status).toBe(200)
  })

  it('answers 404 for a script of an older deploy instead of caching the page under its name', async () => {
    const gone = await h.call('GET', '/assets/2/Devices-old.js')
    expect(gone.status).toBe(404)
    expect(gone.headers.get('Cache-Control')).toBe('no-store')
    h.env.ASSETS = { fetch: async () => new Response('1', { headers: { 'Content-Type': 'text/javascript' } }) } as unknown as Fetcher
    const there = await h.call('GET', '/assets/2/Devices-new.js')
    expect(there.status).toBe(200)
    expect(there.headers.get('Cache-Control')).toContain('immutable')
    // An address of a page still opens the app.
    h.env.ASSETS = { fetch: async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher
    expect((await h.call('GET', '/devices')).status).toBe(200)
  })

  it('serves nothing when half configured', async () => {
    for (const patch of [{ ORBIT_ACCESS_AUD: '' }, { ORBIT_ACCESS_TEAM_DOMAIN: '' }, { ORBIT_PIN_PEPPER: 'short' }, { ORBIT_ORIGIN: 'http://orbit.example.com' }]) {
      const res = await h.app.fetch(new Request(ORIGIN + '/'), { ...h.env, ...patch })
      expect(res.status).toBe(500)
    }
  })

  it('ignores dev mode outside localhost', async () => {
    const res = await h.app.fetch(new Request(ORIGIN + '/api/auth/state'), { ...h.env, ORBIT_DEV: '1' })
    expect(res.status).toBe(403)
  })
})

describe('passkeys and sessions', () => {
  it('registers once per bootstrap code and logs in', async () => {
    expect((await h.call('POST', '/api/auth/register/start', { code: 'nope' })).status).toBe(401)
    const code = await h.bootstrap()
    const a = await h.call('POST', '/api/auth/register/start', { code })
    const b = await h.call('POST', '/api/auth/register/start', { code })
    const first = passkey()
    const done = await h.call('POST', `/api/auth/register/finish?id=${a.data.id}&label=mac`, first.register(a.data.options.publicKey))
    expect(done.status).toBe(200)
    expect(done.headers.get('Set-Cookie')).toMatch(/^__Host-orbit=.+HttpOnly; SameSite=Strict; Secure$/)
    h.cookie = ''
    expect((await h.call('POST', `/api/auth/register/finish?id=${b.data.id}`, passkey().register(b.data.options.publicKey))).status).toBe(401)
    expect((await h.login(first)).status).toBe(200)
    expect((await h.call('GET', '/api/account/passkeys')).data).toMatchObject([{ id: first.id, label: 'mac' }])
  })

  it('rejects a replayed ceremony, another key, and missing user verification', async () => {
    const key = await h.signIn()
    h.cookie = ''
    const start = await h.call('POST', '/api/auth/login/start')
    const assertion = key.assert(start.data.options.publicKey)
    expect((await h.call('POST', `/api/auth/login/finish?id=${start.data.id}`, assertion)).status).toBe(200)
    h.cookie = ''
    expect((await h.call('POST', `/api/auth/login/finish?id=${start.data.id}`, assertion)).status).toBe(401)
    expect((await h.login(passkey())).status).toBe(401)
    const again = await h.call('POST', '/api/auth/login/start')
    expect((await h.call('POST', `/api/auth/login/finish?id=${again.data.id}`, key.assert(again.data.options.publicKey, 0x01))).status).toBe(401)
    expect(h.cookie).toBe('')
  })

  it('refuses writes from another origin', async () => {
    await h.signIn()
    for (const origin of ['https://evil.example', '']) {
      expect((await h.call('POST', '/api/auth/lock', undefined, { Origin: origin })).status).toBe(403)
    }
  })

  it('locks after 15 idle minutes, PIN reopens, and only real input counts', async () => {
    await h.signIn()
    expect((await h.call('POST', '/api/auth/pin', { pin: '123' })).status).toBe(400)
    expect((await h.call('POST', '/api/auth/pin', { pin: '246810' })).status).toBe(200)
    h.advance(14 * 60)
    expect((await h.call('GET', '/api/events')).status).toBe(200) // background reads do not extend
    h.advance(60)
    expect((await h.call('GET', '/api/modules')).status).toBe(423)
    expect((await h.call('POST', '/api/auth/ping')).status).toBe(423)
    expect((await h.call('GET', '/api/auth/state')).data).toMatchObject({ authed: false, locked: true, has_pin: true })
    expect((await h.call('POST', '/api/auth/unlock', { pin: '000000' })).status).toBe(403)
    expect((await h.call('POST', '/api/auth/unlock', { pin: '246810' })).status).toBe(200)
    expect((await h.call('GET', '/api/modules')).status).toBe(200)
  })

  it('ends the session after five wrong PINs', async () => {
    await h.signIn()
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    await h.call('POST', '/api/auth/lock')
    for (let i = 0; i < 4; i++) expect((await h.call('POST', '/api/auth/unlock', { pin: '000000' })).status).toBe(403)
    const old = h.cookie
    expect((await h.call('POST', '/api/auth/unlock', { pin: '000000' })).status).toBe(401)
    h.cookie = old
    expect((await h.call('POST', '/api/auth/unlock', { pin: '246810' })).status).toBe(401)
    expect((await h.call('GET', '/api/auth/state')).data).toMatchObject({ authed: false, locked: false, has_pin: false })
  })

  it('lets a new device register its own passkey with the PIN', async () => {
    await h.signIn()
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    h.cookie = ''
    expect((await h.call('POST', '/api/auth/register/start', { pin: '000000' })).data).toEqual({ error: 'wrong_pin', left: 4 })
    const start = await h.call('POST', '/api/auth/register/start', { pin: '246810' })
    expect(start.status).toBe(200)
    expect(h.cookie).toBe('') // the PIN alone opens nothing
    const phone = passkey()
    expect((await h.call('POST', `/api/auth/register/finish?id=${start.data.id}&label=phone`, phone.register(start.data.options.publicKey))).status).toBe(200)
    expect((await h.call('GET', '/api/modules')).status).toBe(200)
    expect((await h.call('GET', '/api/notices')).data.notices).toMatchObject([{ code: 'passkey_added', category: 'security', params: { label: 'phone' } }])
    const actions = (await h.call('GET', '/api/audit')).data.entries.map((e: { action: string }) => e.action)
    expect(actions).toEqual(expect.arrayContaining(['passkey.register.denied', 'passkey.register.pin', 'passkey.register']))
    h.cookie = ''
    expect((await h.login(phone)).status).toBe(200)
  })

  it('removes the PIN after five wrong tries from a new device, and keeps the owner signed in', async () => {
    await h.signIn()
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    const laptop = h.cookie
    h.cookie = ''
    for (let i = 0; i < 4; i++) expect((await h.call('POST', '/api/auth/register/start', { pin: '000000' })).status).toBe(403)
    expect((await h.call('POST', '/api/auth/register/start', { pin: '000000' })).data).toEqual({ error: 'pin_locked_out' })
    expect((await h.call('POST', '/api/auth/register/start', { pin: '246810' })).status).toBe(403)
    h.cookie = laptop
    expect((await h.call('GET', '/api/auth/state')).data).toMatchObject({ authed: true, has_pin: false })
  })

  it('does not take a PIN for the first passkey', async () => {
    expect((await h.call('POST', '/api/auth/register/start', { pin: '246810' })).data).toEqual({ error: 'no_passkey' })
  })

  it('removes the PIN when a passkey is deleted', async () => {
    const first = await h.signIn()
    const start = await h.call('POST', '/api/auth/register/start', {})
    const second = passkey()
    await h.call('POST', `/api/auth/register/finish?id=${start.data.id}&label=phone`, second.register(start.data.options.publicKey))
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    expect((await h.call('DELETE', `/api/account/passkeys/${first.id}`)).status).toBe(200)
    expect((await h.call('GET', '/api/auth/state')).data).toMatchObject({ has_pin: false })
  })

  it('expires after 12 hours', async () => {
    await h.signIn()
    for (let i = 0; i < 71; i++) { h.advance(600); expect((await h.call('POST', '/api/auth/ping')).status).toBe(200) }
    h.advance(600)
    expect((await h.call('GET', '/api/modules')).status).toBe(401)
  })

  it('needs a fresh login to change passkeys, keeps the last one, and revokes other sessions', async () => {
    const first = await h.signIn()
    await h.login(first)
    const other = h.cookie
    h.cookie = ''
    await h.login(first)
    expect((await h.call('DELETE', `/api/account/passkeys/${first.id}`)).status).toBe(409)
    h.advance(6 * 60)
    expect((await h.call('POST', '/api/auth/register/start', { code: '' })).data).toEqual({ error: 'reauth' })
    expect((await h.call('DELETE', `/api/account/passkeys/${first.id}`)).data).toEqual({ error: 'reauth' })
    await h.login(first)
    const start = await h.call('POST', '/api/auth/register/start', { code: '' })
    const second = passkey()
    expect((await h.call('POST', `/api/auth/register/finish?id=${start.data.id}&label=phone`, second.register(start.data.options.publicKey))).status).toBe(200)
    expect((await h.call('DELETE', `/api/account/passkeys/${second.id}`)).status).toBe(200)
    const mine = h.cookie
    h.cookie = other
    expect((await h.call('GET', '/api/modules')).status).toBe(401)
    h.cookie = mine
    expect((await h.call('GET', '/api/account/sessions')).data).toHaveLength(1)
  })

  it('rate limits sign-in attempts', async () => {
    let last = 0
    for (let i = 0; i < 31; i++) last = (await h.call('POST', '/api/auth/login/start')).status
    expect(last).toBe(429)
    h.advance(61)
    expect((await h.call('POST', '/api/auth/login/start')).status).toBe(401)
  })
})
