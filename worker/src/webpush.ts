// Web Push: RFC 8291 encrypts a message for one browser, RFC 8292 says who sends it. The push
// service of the browser maker only sees ciphertext, a time to live and Orbit's address.
import { HttpError } from './util.ts'

export type Subscription = { endpoint: string; p256dh: string; auth: string }
export type Signer = { public: string; jwk: JsonWebKey }

const EC = { name: 'ECDH', namedCurve: 'P-256' }
const DSA = { name: 'ECDSA', namedCurve: 'P-256' }
type Bytes = Uint8Array<ArrayBuffer>
const text = (v: string): Bytes => new Uint8Array(new TextEncoder().encode(v))
const from64 = (v: string): Bytes => new Uint8Array(Buffer.from(v, 'base64url'))
const to64 = (v: ArrayBuffer | Uint8Array) => Buffer.from(v as Uint8Array).toString('base64url')
const join = (...parts: Uint8Array[]): Bytes => new Uint8Array(Buffer.concat(parts))

/** Only the push services of browser makers. Orbit must not be talked into calling another address. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/]

/** What a browser hands over, checked. */
export function subscription(v: unknown): Subscription {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined
  const { p256dh, auth } = s?.keys ?? {}
  if (typeof s?.endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') throw new HttpError(400, 'invalid_input')
  const url = URL.canParse(s.endpoint) ? new URL(s.endpoint) : null
  if (!url || url.protocol !== 'https:' || url.port || url.username || !HOSTS.some((h) => h.test(url.hostname))) throw new HttpError(400, 'push_unknown_service')
  if (from64(p256dh).length !== 65 || from64(auth).length !== 16) throw new HttpError(400, 'invalid_input')
  return { endpoint: url.href, p256dh, auth }
}

export async function newSigner(): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey(DSA, true, ['sign', 'verify'])) as CryptoKeyPair
  return { public: to64((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer), jwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey }
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

/** `fixed` replaces what is random, for the example of the RFC in the tests. */
export async function encrypt(to: Subscription, message: string, fixed?: { salt: Bytes; pair: CryptoKeyPair }) {
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const pair = fixed?.pair ?? ((await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair)
  const theirs = from64(to.p256dh)
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const their = await crypto.subtle.importKey('raw', theirs, EC, false, [])
  // The types of Workers name this field differently from the standard, which is what runs.
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: their } as unknown as SubtleCryptoDeriveKeyAlgorithm, pair.privateKey, 256))
  const ikm = await hkdf(from64(to.auth), shared, join(text('WebPush: info\0'), theirs, ours), 32)
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, ikm, text('Content-Encoding: nonce\0'), 12)
  // One record; the 2 marks it as the last.
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text(message), new Uint8Array([2]))))
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, data)
}

export async function authorization(signer: Signer, endpoint: string, origin: string, now: number) {
  const part = (v: object) => to64(text(JSON.stringify(v)))
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: origin })}`
  const key = await crypto.subtle.importKey('jwk', signer.jwk, DSA, false, ['sign'])
  return `vapid t=${unsigned}.${to64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(unsigned)))}, k=${signer.public}`
}
