import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { challengeText, parse, shaped, tidy, write } from '../../web/src/linkConfig.ts'
import type { Answer } from '../src/link.ts'
import { harness, ORIGIN, passkey, sha } from './harness.ts'

const P = '/api/m/tools/machines/mac/config'
const OLD = write({ servers: [] })
const NEW = write({ servers: [], terminals: [{ id: 'tokyo', device: 'tokyo', ssh: 'orbit@tokyo' }] })
let h: Awaited<ReturnType<typeof harness>>
let key: ReturnType<typeof passkey>
let asked: any[]
let reply: (m: any) => Answer

const challenge = (over: Partial<Record<'key' | 'nonce' | 'base' | 'text', string>> = {}) =>
  createHash('sha256').update(challengeText(over.key ?? 'K', over.nonce ?? 'n1', sha(over.base ?? OLD), sha(over.text ?? NEW))).digest('base64url')
const save = (over = {}, k = key) => ({ visit: 'v1', nonce: 'n1', base: sha(OLD), text: NEW, proof: k.assert({ challenge: challenge(over) }) })
const open = (body: object) => h.call('POST', `${P}/open`, body)
/** A login signature, as the step before opening makes it. */
const login = async () => {
  const start = await h.call('POST', '/api/auth/login/start')
  return { passkey: { id: start.data.id, response: key.assert(start.data.options.publicKey) } }
}
const log = async () => (await h.db.prepare("SELECT action, target FROM audit WHERE action LIKE 'link.%' ORDER BY seq").all()).results

beforeEach(async () => {
  asked = []
  reply = (m) => ({ type: 'result', result: m.action === 'open' ? { visit: 'v1', text: OLD } : { state: 'saved' } })
  h = await harness({ LINK: { idFromName: (n: string) => n, get: (id: string) => ({ fetch: async (url: string, init: RequestInit) => {
    const m = { to: id + new URL(url).pathname, ...JSON.parse(String(init.body)) }
    asked.push(m)
    return Response.json(reply(m))
  } }) } as unknown as DurableObjectNamespace })
  key = await h.signIn()
  await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at, manage) VALUES ('mac', 'Mac', 'K', 1, 'direct')").run()
})
afterEach(() => h.close())

describe('link.json from Orbit', () => {
  it('is only shown for a passkey or the PIN in the request itself', async () => {
    expect((await open({})).data.error).toBe('confirm')
    expect((await open({ proof: { passkey: { id: key.id, response: {} } } })).data.error).toBe('confirm')
    expect(asked).toEqual([])
    const proof = await login()
    expect((await open({ proof })).data).toEqual({ visit: 'v1', text: OLD, public_key: 'K' })
    // A signature opens the file once.
    expect((await open({ proof })).data.error).toBe('confirm')
    await h.call('POST', '/api/auth/pin', { pin: '246810' })
    expect((await open({ proof: { pin: '000000' } })).data.error).toBe('wrong_pin')
    expect((await open({ proof: { pin: '246810' } })).data).toEqual({ visit: 'v1', text: OLD, public_key: 'K' })
    expect(asked).toHaveLength(2)
    expect(await log()).toEqual([{ action: 'link.config_opened', target: 'mac' }, { action: 'link.config_opened', target: 'mac' }])
  })

  it('needs the yes of the computer, and one that is switched on', async () => {
    await h.db.prepare("UPDATE machines SET manage = ''").run()
    expect((await open({ proof: await login() })).data.error).toBe('config_off')
    await h.db.prepare("UPDATE machines SET manage = 'direct', enabled = 0").run()
    expect((await h.call('POST', `${P}/plan`, { visit: 'v1', base: sha(OLD), text: NEW })).data.error).toBe('machine_off')
    expect(asked).toEqual([])
  })

  it('asks the computer for folders only while the file is open there', async () => {
    reply = () => ({ type: 'result', result: { paths: ['/Users/a/code/x'], hidden: 1, more: false } })
    expect((await h.call('POST', `${P}/find`, { visit: 'v1', root: '~/code' })).data).toEqual({ paths: ['/Users/a/code/x'], hidden: 1, more: false })
    expect(asked).toEqual([{ to: 'mac/config', action: 'find', visit: 'v1', name: '~/code' }])
    reply = () => ({ type: 'error', code: 'config_root' })
    expect((await h.call('POST', `${P}/find`, { visit: 'v1', root: '/etc' })).data.error).toBe('config_root')
    await h.db.prepare("UPDATE machines SET manage = ''").run()
    expect((await h.call('POST', `${P}/find`, { visit: 'v1', root: '~/code' })).data.error).toBe('config_off')
    expect(asked).toHaveLength(2)
  })

  it('passes on a signature over exactly this text', async () => {
    const b = save()
    expect((await h.call('POST', `${P}/save`, b)).data).toEqual({ state: 'saved' })
    const { response } = b.proof as any
    expect(asked).toEqual([{ to: 'mac/config', action: 'save', visit: 'v1', nonce: 'n1', base: sha(OLD), text: NEW, proof: { id: key.id, client: response.clientDataJSON, data: response.authenticatorData, signature: response.signature } }])
    // The log says that it happened, never what is in the file.
    expect(await log()).toEqual([{ action: 'link.config_signed', target: `mac ${sha(OLD).slice(0, 12)} to ${sha(NEW).slice(0, 12)}` }])
  })

  it('refuses every other signature before it reaches the computer', async () => {
    const other = { key: { key: 'L' }, nonce: { nonce: 'n2' }, base: { base: 'x' }, text: { text: OLD } }
    for (const [name, over] of Object.entries(other)) expect((await h.call('POST', `${P}/save`, save(over))).data.error, name).toBe('config_proof')
    expect((await h.call('POST', `${P}/save`, save({}, passkey()))).data.error).toBe('config_proof')
    expect((await h.call('POST', `${P}/save`, { ...save(), proof: { pin: '123456' } })).data.error).toBe('config_proof')
    expect((await h.call('POST', `${P}/save`, { ...save(), proof: undefined })).data.error).toBe('config_proof')
    // Present is not enough: the passkey has to recognise its owner.
    expect((await h.call('POST', `${P}/save`, { ...save(), proof: key.assert({ challenge: challenge() }, 0x01) })).data.error).toBe('config_proof')
    expect(asked).toEqual([])
    expect((await log()).every((r) => r.action === 'link.config_refused')).toBe(true)
  })

  it('is closed for locked sessions, other sites and agents', async () => {
    expect((await h.call('POST', `${P}/save`, save(), { Origin: 'https://evil.example' })).status).toBe(403)
    h.advance(3600)
    expect((await h.call('POST', `${P}/save`, save())).status).toBe(423)
    h.cookie = ''
    expect((await h.call('POST', `${P}/save`, save())).status).toBe(401)
    expect(asked).toEqual([])
  })

  it('names failures of the computer by code only', async () => {
    reply = () => ({ type: 'error', code: 'config_changed', message: '/home/me/private' })
    expect((await h.call('POST', `${P}/plan`, { visit: 'v1', base: sha(OLD), text: NEW })).data).toEqual({ error: 'config_changed' })
    reply = () => ({ type: 'error', code: 'something new' })
    expect((await h.call('POST', `${P}/plan`, { visit: 'v1', base: sha(OLD), text: NEW })).data).toEqual({ error: 'server_failed' })
  })

  it('makes the code for a computer from public keys', async () => {
    const { data } = await h.call('GET', '/api/m/tools/manage-code')
    const code = JSON.parse(Buffer.from(data.code, 'base64url').toString())
    expect(code).toEqual({ origin: ORIGIN, keys: [{ id: key.id, label: 'test', kty: 'EC', x: expect.stringMatching(/^[\w-]{43}$/), y: expect.stringMatching(/^[\w-]{43}$/) }] })
  })
})

describe('the text of link.json', () => {
  it('loses what forms leave behind and keeps the rest', () => {
    expect(tidy({ servers: [{ name: 'n', command: ['x', ' ', ''], secrets: [''], env: {}, tools: ['a ', ''] }], runs: { workspaces: [] }, power: [], terminals: [{ id: 't', device: 'd', ssh: 's' }], metrics: false }))
      .toEqual({ servers: [{ name: 'n', command: ['x'], tools: ['a'] }], terminals: [{ id: 't', device: 'd', ssh: 's' }], metrics: false })
  })
  it('is only shown as forms when it has the right shape', () => {
    expect(shaped(parse(NEW)!)).toBe(true)
    expect(parse('[]')).toBeNull()
    expect(parse('{')).toBeNull()
    for (const bad of [{ servers: {} }, { servers: [{ name: 'x', tools: 'a' }] }, { runs: {} }, { terminals: [null] }, { servers: [{ name: 'x', env: { A: 1 }, tools: [] }] }]) expect(shaped(bad as any)).toBe(false)
  })
})
