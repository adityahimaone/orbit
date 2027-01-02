import { base64url } from '../seal'

/** An agent key made here, shown once, and only its hash is sent. */
export async function newKey() {
  const key = `ogw_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return { key, hint: key.slice(-4), hash: Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('') }
}
