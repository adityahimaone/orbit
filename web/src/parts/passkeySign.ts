// What the browser does for a signed change of the gateway.
import { challengeText } from '../gateway'
import { base64url } from '../seal'

const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** An agent key made here, shown once, and only its hash is sent. */
export async function newKey() {
  const key = `ogw_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`
  return { key, hash: hex(await digest(key)) }
}

/** The challenge is made here from the settings on screen, not taken from the server. */
export async function sign(gateway: string, keys: string[], text: string) {
  const challenge = base64url(await digest(challengeText(gateway, hex(await digest(text)))))
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON({
    challenge, rpId: location.hostname, userVerification: 'required', allowCredentials: keys.map((id) => ({ id, type: 'public-key' })),
  }) })) as PublicKeyCredential
  return cred.toJSON()
}
