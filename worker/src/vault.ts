// Credentials at rest. The row and the server's origin are authenticated together with the
// ciphertext, so a stored value can not be moved to another connection or another host.
import type { Env } from './env.ts'
import { HttpError, sha256 } from './util.ts'

export type Sealed = { secret: string; nonce: string; key_id: string }

const encode = (v: string) => new TextEncoder().encode(v)

export const hasKey = (env: Env) => /^[0-9a-f]{64}$/i.test(env.ORBIT_VAULT_KEY?.trim() ?? '')

async function key(env: Env) {
  if (!hasKey(env)) throw new HttpError(409, 'vault_not_configured')
  const raw = Buffer.from(env.ORBIT_VAULT_KEY!.trim(), 'hex')
  // Tells a replaced key from damaged data; a hash of a random 256-bit key reveals nothing.
  return { id: sha256(`orbit-vault:${raw.toString('hex')}`).slice(0, 12), key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

const bound = (id: string, url: string) => encode(JSON.stringify(['connection', id, new URL(url).origin]))

export async function seal(env: Env, id: string, url: string, value: string): Promise<Sealed> {
  const k = await key(env)
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(id, url) }, k.key, encode(value))
  return { secret: Buffer.from(data).toString('base64'), nonce: Buffer.from(nonce).toString('base64'), key_id: k.id }
}

export async function unseal(env: Env, id: string, url: string, s: Sealed): Promise<string> {
  const k = await key(env)
  if (k.id !== s.key_id) throw new HttpError(409, 'vault_key_changed')
  try {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(s.nonce, 'base64'), additionalData: bound(id, url) }, k.key, Buffer.from(s.secret, 'base64'))
    return new TextDecoder().decode(data)
  } catch {
    throw new HttpError(409, 'vault_damaged')
  }
}
