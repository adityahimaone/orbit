import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dayOf, midnight } from '../src/today-engine.ts'
import { seal } from '../src/vault.ts'
import { authorization, encrypt, newSigner, subscription } from '../src/webpush.ts'
import { harness } from './harness.ts'

const b64 = (v: string) => new Uint8Array(Buffer.from(v, 'base64url'))
const EC = { name: 'ECDH', namedCurve: 'P-256' }

/** A browser: it can sign up, and read what was sent to it. */
async function browser(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const pair = (await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer)
  const auth = crypto.getRandomValues(new Uint8Array(16))
  const sub = { endpoint, keys: { p256dh: Buffer.from(raw).toString('base64url'), auth: Buffer.from(auth).toString('base64url') } }
  const hkdf = async (salt: BufferSource, secret: BufferSource, info: Uint8Array, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: info as BufferSource }, await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), n * 8))
  async function open(body: Uint8Array) {
    const salt = body.slice(0, 16), theirs = body.slice(21, 86), data = body.slice(86)
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) } as any, pair.privateKey, 256)
    const ikm = await hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), raw, theirs]), 32)
    const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt'])
    const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12) }, key, data))
    return JSON.parse(Buffer.from(out.slice(0, -1)).toString())
  }
  return { sub, open }
}

describe('web push messages', () => {
  it('encrypts like the example of RFC 8291', async () => {
    const x = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'
    const jwk = { kty: 'EC', crv: 'P-256', x: Buffer.from(b64(x).slice(1, 33)).toString('base64url'), y: Buffer.from(b64(x).slice(33)).toString('base64url') }
    const pair = {
      publicKey: await crypto.subtle.importKey('raw', b64(x), EC, true, []),
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, EC, false, ['deriveBits']),
    } as CryptoKeyPair
    const out = await encrypt({ endpoint: '', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, 'When I grow up, I want to be a watermelon', { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), pair })
    expect(Buffer.from(out).toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
  })

  it('signs for one push service, for half a day', async () => {
    const s = await newSigner()
    const [, t, k] = /^vapid t=(\S+), k=(\S+)$/.exec(await authorization(s, 'https://web.push.apple.com/x/y', 'https://orbit.example.com', 1000))!
    const [head, claims, sig] = t.split('.')
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({ aud: 'https://web.push.apple.com', exp: 1000 + 43200, sub: 'https://orbit.example.com' })
    const key = await crypto.subtle.importKey('raw', b64(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64(sig), Buffer.from(`${head}.${claims}`))).toBe(true)
  })

  it('only takes addresses of push services', async () => {
    const { sub } = await browser()
    for (const endpoint of ['https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://db5p.notify.windows.com/w/?token=a']) expect(subscription({ ...sub, endpoint }).endpoint).toBe(endpoint)
    for (const endpoint of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.evil.example/a', 'https://fcm.googleapis.com:8443/a', 'https://127.0.0.1/a', 'https://evilpush.apple.com.example/', 'https://xpush.apple.com/', 'nonsense']) expect(() => subscription({ ...sub, endpoint }), endpoint).toThrow('push_unknown_service')
    expect(() => subscription({ ...sub, keys: { ...sub.keys, auth: 'AAAA' } })).toThrow('invalid_input')
  })
})

describe('notifications', () => {
  let h: Awaited<ReturnType<typeof harness>>
  let key: Awaited<ReturnType<Awaited<ReturnType<typeof harness>>['signIn']>>
  let b: Awaited<ReturnType<typeof browser>>
  let got: { url: string; body: any; init: RequestInit }[] = []
  let status = 201
  const tick = () => h.app.scheduled(h.env)
  const signUp = async (x = b) => {
    await h.call('POST', '/api/push/start')
    return h.call('POST', '/api/push', { subscription: x.sub })
  }
  const today = () => dayOf(Math.floor(h.clock.now / 1000))
  /** Something that is urgent as soon as it is there. */
  const problem = (name: string) => h.call('POST', '/api/m/renewal/items', { name, due: today(), cycle: 'once', amount: '' })

  beforeAll(async () => {
    h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
    h.outbound.handler = async (url, init) => {
      if (!/push|fcm/.test(url)) return new Response(null, { status: 404 })
      got.push({ url, init: init!, body: status === 201 ? await b.open(new Uint8Array(init!.body as Uint8Array)) : null })
      return new Response(null, { status })
    }
    key = await h.signIn()
    b = await browser()
  }, 60_000)
  afterAll(() => h.close())

  it('needs a session and a recent passkey', async () => {
    const cookie = h.cookie
    h.cookie = ''
    for (const [m, p] of [['GET', ''], ['POST', '/start'], ['POST', ''], ['POST', '/test']]) expect((await h.call(m, `/api/push${p}`, m === 'POST' ? {} : undefined)).status, p).toBe(401)
    h.cookie = cookie
    expect((await h.call('POST', '/api/push/test')).data.error).toBe('push_no_device')
    h.advance(600)
    await h.call('POST', '/api/auth/ping')
    expect((await signUp()).data.error).toBe('reauth')
  })

  it('signs a device up with its address sealed, and reaches it', async () => {
    await problem('Old')
    h.advance(60)
    await h.login(key)
    expect((await h.call('POST', '/api/push', { subscription: b.sub })).data.error).toBe('push_no_key')
    const { status: s, data } = await signUp()
    expect(s).toBe(200)
    expect(data.id).toBe(createHash('sha256').update(b.sub.endpoint).digest('hex').slice(0, 32))
    const dump = JSON.stringify([(await h.db.prepare('SELECT * FROM push_devices').all()).results, (await h.db.prepare('SELECT * FROM push_key').all()).results, (await h.call('GET', '/api/push')).data])
    expect(dump).not.toContain('fcm.googleapis.com')
    expect(dump).not.toContain('"d"')
    expect((await h.call('POST', '/api/push/test')).status).toBe(200)
    expect(got[0].body).toMatchObject({ title: 'Orbit', href: '/today' })
    expect((got[0].init.headers as Record<string, string>).TTL).toBe('300')
  })

  it('says what broke once, and nothing about what was broken before', async () => {
    got = []
    h.advance(60)
    await problem('New')
    await tick()
    await tick()
    expect(got.map((g) => g.body)).toMatchObject([{ title: expect.stringContaining('New'), href: '/renewal' }])
  })

  it('tries again later when the push service fails, and forgets a device that is gone', async () => {
    got = []
    status = 503
    await problem('Later')
    await tick()
    await tick()
    expect(got.length).toBe(1)
    expect((await h.call('GET', '/api/push')).data.devices[0].error).toBe('HTTP 503')
    status = 201
    h.advance(301)
    await tick()
    expect(got.length).toBe(2)
    status = 410
    await h.login(key)
    expect((await h.call('POST', '/api/push/test')).status).toBe(502)
    expect((await h.call('GET', '/api/push')).data.devices).toEqual([])
    status = 201
  })

  it('reminds of a meeting once, and not of a birthday', async () => {
    await h.login(key)
    await signUp()
    const now = Math.floor(h.clock.now / 1000)
    const from = midnight(dayOf(now)) - 86400
    const list = { from, to: from + 40 * 86400, events: [
      { from: now + 900, to: now + 2700, title: 'Standup', allDay: false, where: 'Room 2' },
      { from: now + 900, to: now + 2700, title: 'Lunch time', allDay: false, free: true },
      { from: now + 9000, to: now + 9900, title: 'Later', allDay: false },
    ] }
    await h.db.prepare("INSERT INTO connections (id, name, url, auth, enabled, created_at) VALUES ('cal', 'Calendar', 'https://calendarmcp.googleapis.com/mcp/v1', 'none', 1, 0)").run()
    await h.db.prepare("INSERT INTO today_calendar VALUES ('cal', 0)").run()
    await h.db.prepare("INSERT OR REPLACE INTO source_state (source, payload, ok_at, tried_at, error, logged_at) VALUES ('calendar', ?, ?, ?, '', ?)").bind(JSON.stringify(await seal(h.env, 'today:calendar', 'calendar://store', JSON.stringify(list))), now, now + 1e6, now).run()
    got = []
    const meetings = () => got.filter((g) => g.body?.tag.startsWith('meeting:')).map((g) => g.body)
    await tick()
    expect(meetings()).toEqual([])
    h.advance(360)
    await tick()
    h.advance(60)
    await tick()
    expect(meetings()).toMatchObject([{ title: 'Standup', href: '/today?view=calendar', silent: false }])
    expect(meetings()[0].body).toMatch(/in 9 min\nRoom 2$/)

    const day = dayOf(now)
    const cal = (await h.call('GET', `/api/m/today/calendar?from=${day}&days=7`)).data
    expect(cal.events.map((e: any) => e.title)).toEqual(['Standup', 'Lunch time', 'Later'])
    expect(cal).toMatchObject({ from: day, days: 7, read: { from, to: from + 40 * 86400 }, hours: [9, 18] })
    for (const q of ['from=2026-02-30&days=7', 'days=43', 'days=0', 'days=x', "from=' OR 1&days=1"]) expect((await h.call('GET', `/api/m/today/calendar?${q}`)).status, q).toBe(400)
    h.advance(-420)
    await h.call('DELETE', '/api/push/' + (await h.call('GET', '/api/push')).data.devices[0].id)
  })

  it('takes at most five devices', async () => {
    for (let i = 0; i < 5; i++) expect((await signUp(await browser(`https://fcm.googleapis.com/fcm/send/${i}`))).status).toBe(200)
    expect((await signUp(await browser('https://fcm.googleapis.com/fcm/send/6'))).data.error).toBe('push_too_many')
    const { devices } = (await h.call('GET', '/api/push')).data
    expect((await h.call('DELETE', `/api/push/${devices[0].id}`)).status).toBe(200)
    expect((await h.call('DELETE', `/api/push/${devices[0].id}`)).status).toBe(404)
  })

  it('goes silent with the emergency button', async () => {
    expect((await h.call('POST', '/api/emergency')).status).toBe(200)
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM push_devices').first<{ n: number }>())!.n).toBe(0)
  })
})
