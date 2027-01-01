// What the browser does for a signed change of the gateway.
import { challengeText } from '../gateway'
import { base64url } from '../seal'

export { newKey } from './agentKey'

const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

/** The challenge is made here from the settings on screen, not taken from the server. */
export async function sign(gateway: string, keys: string[], text: string) {
  const challenge = base64url(await digest(challengeText(gateway, hex(await digest(text)))))
  const cred = (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON({
    challenge, rpId: location.hostname, userVerification: 'required', allowCredentials: keys.map((id) => ({ id, type: 'public-key' })),
  }) })) as PublicKeyCredential
  return cred.toJSON()
}
