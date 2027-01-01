// A provider key typed here is encrypted for the gateway's machine before it leaves the browser:
// ECDH P-256, HKDF-SHA256 and AES-256-GCM, with the provider's name and addresses authenticated.
// internal/control/seal.go in orbit-gateway opens it.
const info = 'orbit-gateway-key-1'
const bytes = (s: string) => new TextEncoder().encode(s)
export const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unbase64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export type Endpoints = Partial<Record<'chat' | 'messages' | 'responses', string>>

const context = (provider: string, endpoints: Endpoints) =>
  bytes([info, provider, ...Object.entries(endpoints).sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, url]) => `${f} ${url}`)].join('\n'))

export async function seal(gatewayKey: string, provider: string, endpoints: Endpoints, secret: string): Promise<string> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' } as const
  const to = await crypto.subtle.importKey('raw', unbase64url(gatewayKey), curve, false, [])
  const once = await crypto.subtle.generateKey(curve, false, ['deriveBits'])
  const point = new Uint8Array(await crypto.subtle.exportKey('raw', once.publicKey))
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: to }, once.privateKey, 256)
  const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: point, info: bytes(info) }, hkdf, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: context(provider, endpoints) }, key, bytes(secret.trim())))
  return base64url(new Uint8Array([...point, ...nonce, ...box]))
}

/** The same four groups that "orbit-gateway manage" prints. */
export async function fingerprint(gatewayKey: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', unbase64url(gatewayKey)))
  return Array.from(h.slice(0, 8), (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase().replace(/(.{4})(?=.)/g, '$1 ')
}
