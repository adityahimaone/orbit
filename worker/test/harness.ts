// Real local D1 (workerd) behind the app running in Node, with a fake clock, fake Access
// keys, fake outbound fetch and a software passkey.
import { createHash, generateKeyPairSync, randomBytes, sign as ecSign } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from 'jose'
import { getPlatformProxy } from 'wrangler'
import { createApp } from '../src/app.ts'
import type { Env } from '../src/env.ts'

export const ORIGIN = 'https://orbit.example.com'
const TEAM = 'https://team.cloudflareaccess.example'

export async function harness(extra: Partial<Env> = {}, seeded = false) {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: new URL('./wrangler.test.jsonc', import.meta.url).pathname, persist: false })
  const db = proxy.env.DB
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).sort()) {
    for (const line of readFileSync(new URL(file, dir), 'utf8').split('\n')) {
      if (line && !line.startsWith('--')) await db.prepare(line).run()
    }
  }

  // The migration seeds the owner's real apps; tests add the monitors they need.
  if (!seeded) await db.prepare('DELETE FROM monitors').run()

  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const accessKey = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] })
  const clock = { now: Date.parse('2026-12-24T09:00:00Z') }
  const outbound: { handler: (url: string, init?: RequestInit) => Response | Promise<Response>; calls: string[] } = { handler: () => new Response(null, { status: 404 }), calls: [] }
  const app = createApp({
    now: () => clock.now,
    accessKey,
    fetch: (async (url: any, init?: RequestInit) => { outbound.calls.push(String(url)); return outbound.handler(String(url), init) }) as typeof fetch,
  })
  const env: Env = {
    DB: db,
    ASSETS: { fetch: async () => new Response('<html>app</html>', { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher,
    ORBIT_ORIGIN: ORIGIN,
    ORBIT_ACCESS_TEAM_DOMAIN: TEAM,
    ORBIT_ACCESS_AUD: 'aud-user',
    ORBIT_ACCESS_AGENT_AUD: 'aud-agent',
    ORBIT_ACCESS_MCP_AUD: 'aud-mcp',
    ORBIT_PIN_PEPPER: 'p'.repeat(32),
    ...extra,
  }

  const jwt = (claims: Record<string, unknown> = {}, o: { aud?: string; iss?: string; exp?: string | number } = {}) =>
    new SignJWT({ email: 'owner@example.com', ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(o.iss ?? TEAM).setAudience(o.aud ?? 'aud-user').setExpirationTime(o.exp ?? '10y').sign(privateKey)
  const userJWT = await jwt()
  const agentJWT = await jwt({ email: undefined, common_name: 'client.access' }, { aud: 'aud-agent' })

  let cookie = ''
  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'Cf-Access-Jwt-Assertion': userJWT, ...(method === 'GET' ? {} : { Origin: ORIGIN }), ...(cookie ? { Cookie: cookie } : {}), ...headers }
    for (const k of Object.keys(h)) if (!h[k]) delete h[k]
    const res = await app.fetch(new Request(ORIGIN + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), env)
    const set = res.headers.get('Set-Cookie')
    if (set) cookie = set.includes('Max-Age=0') ? '' : set.split(';')[0]
    const text = await res.text()
    return { status: res.status, headers: res.headers, data: (res.headers.get('Content-Type')?.includes('json') ? JSON.parse(text) : text) as any }
  }

  async function bootstrap(code = 'bootstrap-code') {
    await db.prepare('INSERT OR REPLACE INTO bootstrap VALUES (?,?)').bind(sha(code), Math.floor(clock.now / 1000) + 600).run()
    return code
  }

  /** Registers a first passkey and leaves the harness signed in. */
  async function signIn() {
    const key = passkey()
    const start = await call('POST', '/api/auth/register/start', { code: await bootstrap() })
    const done = await call('POST', `/api/auth/register/finish?id=${start.data.id}&label=test`, key.register(start.data.options.publicKey))
    if (done.status !== 200) throw new Error('sign in failed ' + JSON.stringify(done.data))
    return key
  }

  async function login(key: ReturnType<typeof passkey>) {
    const start = await call('POST', '/api/auth/login/start')
    return call('POST', `/api/auth/login/finish?id=${start.data.id}`, key.assert(start.data.options.publicKey))
  }

  return {
    app, env, db, clock, outbound, call, jwt, agentJWT, bootstrap, signIn, login,
    get cookie() { return cookie }, set cookie(v: string) { cookie = v },
    advance: (seconds: number) => { clock.now += seconds * 1000 },
    close: () => proxy.dispose(),
  }
}

export const sha = (v: string) => createHash('sha256').update(v).digest('hex')

// Just enough CBOR for a "none" attestation.
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]))
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)])
  if (Buffer.isBuffer(v)) { const b = v as Buffer; return Buffer.concat([head(2, b.length), b]) }
  const entries: [unknown, unknown][] = [...(v as Map<unknown, unknown>)]
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)])])
}

export function passkey(origin = ORIGIN) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' })
  const id = randomBytes(16)
  const rpHash = createHash('sha256').update(new URL(origin).hostname).digest()
  const self = { counter: 0 }
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  const authData = (flags: number, extra = Buffer.alloc(0)) => {
    const count = Buffer.alloc(4)
    count.writeUInt32BE(++self.counter)
    return Buffer.concat([rpHash, Buffer.from([flags]), count, extra])
  }
  const wrap = (response: object) => ({ id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {}, response })
  return Object.assign(self, {
    id: id.toString('base64url'),
    register(options: { challenge: string }) {
      const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]))
      const data = authData(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]))
      return wrap({ clientDataJSON: client('webauthn.create', options.challenge).toString('base64url'), attestationObject: cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', data]])).toString('base64url'), transports: ['internal'] })
    },
    assert(options: { challenge: string }, flags = 0x05) {
      const data = authData(flags)
      const json = client('webauthn.get', options.challenge)
      const signature = ecSign('sha256', Buffer.concat([data, createHash('sha256').update(json).digest()]), privateKey)
      return wrap({ clientDataJSON: json.toString('base64url'), authenticatorData: data.toString('base64url'), signature: signature.toString('base64url') })
    },
  })
}
