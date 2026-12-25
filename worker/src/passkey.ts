// WebAuthn ceremonies for the single owner of this instance.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { decodeCredentialPublicKey } from '@simplewebauthn/server/helpers'
import { type Deps, seconds } from './env.ts'
import { HttpError, sha256, token } from './util.ts'

const TTL = 5 * 60
// The same user handle the Go server used, so imported passkeys keep working.
const userID = new TextEncoder().encode('orbit-owner')

type Credential = { id: string; public_key: string; counter: number; transports: string }

export class Passkeys {
  private rpID: string
  constructor(private db: D1Database, private deps: Deps, private origin: string) {
    this.rpID = new URL(origin).hostname
  }

  private async all() {
    return (await this.db.prepare('SELECT id, public_key, counter, transports FROM credentials').all<Credential>()).results
  }

  async count() {
    return (await this.db.prepare('SELECT COUNT(*) AS n FROM credentials').first<{ n: number }>())!.n
  }

  async codeValid(code: string) {
    return !!code && !!(await this.db.prepare('SELECT 1 FROM bootstrap WHERE code_hash = ? AND expires_at > ?').bind(sha256(code), seconds(this.deps)).first())
  }

  private async keep(kind: 'register' | 'login', challenge: string, code = '') {
    const id = token()
    const now = seconds(this.deps)
    await this.db.batch([
      this.db.prepare('DELETE FROM ceremonies WHERE expires_at <= ?').bind(now),
      this.db.prepare('INSERT INTO ceremonies (id, kind, challenge, code_hash, expires_at) VALUES (?,?,?,?,?)').bind(id, kind, challenge, code && sha256(code), now + TTL),
    ])
    return id
  }

  /** A ceremony can be finished once. */
  private async take(id: string, kind: 'register' | 'login') {
    const r = await this.db.prepare('DELETE FROM ceremonies WHERE id = ? RETURNING kind, challenge, code_hash, expires_at').bind(id).first<{ kind: string; challenge: string; code_hash: string; expires_at: number }>()
    if (!r || r.kind !== kind || r.expires_at <= seconds(this.deps)) throw new HttpError(401, 'ceremony_expired')
    return r
  }

  /** Must only be called for a live, fresh session or a valid bootstrap code. */
  async beginRegister(code: string) {
    const options = await generateRegistrationOptions({
      rpName: 'Orbit', rpID: this.rpID, userID, userName: 'owner', userDisplayName: 'Orbit owner',
      attestationType: 'none',
      excludeCredentials: (await this.all()).map((c) => ({ id: c.id, transports: JSON.parse(c.transports) })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    })
    return { id: await this.keep('register', options.challenge, code), options: { publicKey: options } }
  }

  async finishRegister(id: string, label: string, response: any) {
    const c = await this.take(id, 'register')
    const v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: this.origin, expectedRPID: this.rpID, requireUserVerification: true })
    if (!v.verified) throw new HttpError(401, 'not_verified')
    const { credential } = v.registrationInfo
    const now = seconds(this.deps)
    // Spend the code before storing the key, so one code registers one passkey.
    if (c.code_hash && !(await this.db.prepare('DELETE FROM bootstrap WHERE code_hash = ? AND expires_at > ? RETURNING 1 AS ok').bind(c.code_hash, now).first())) {
      throw new HttpError(401, 'bad_code')
    }
    await this.db.prepare('INSERT INTO credentials (id, public_key, counter, transports, label, created_at) VALUES (?,?,?,?,?,?)')
      .bind(credential.id, Buffer.from(credential.publicKey).toString('base64url'), credential.counter, JSON.stringify(credential.transports ?? []), label, now).run()
  }

  async beginLogin() {
    const creds = await this.all()
    if (!creds.length) throw new HttpError(401, 'no_passkey')
    const options = await generateAuthenticationOptions({ rpID: this.rpID, userVerification: 'required', allowCredentials: creds.map((c) => ({ id: c.id, transports: JSON.parse(c.transports) })) })
    return { id: await this.keep('login', options.challenge), options: { publicKey: options } }
  }

  async finishLogin(id: string, response: any) {
    const c = await this.take(id, 'login')
    await this.verify(c.challenge, response)
  }

  /** Checks an answer of a passkey to this challenge (base64url), and counts its use. */
  async verify(challenge: string, response: any) {
    const cred = await this.db.prepare('SELECT id, public_key, counter, transports FROM credentials WHERE id = ?').bind(String(response?.id ?? '')).first<Credential>()
    if (!cred) throw new HttpError(401, 'unknown_passkey')
    // Throws when the signature counter goes backwards (a cloned authenticator).
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: this.origin, expectedRPID: this.rpID, requireUserVerification: true,
      credential: { id: cred.id, publicKey: new Uint8Array(Buffer.from(cred.public_key, 'base64url')), counter: cred.counter, transports: JSON.parse(cred.transports) },
    })
    if (!v.verified) throw new HttpError(401, 'not_verified')
    await this.db.prepare('UPDATE credentials SET counter = ?, used_at = ? WHERE id = ?').bind(v.authenticationInfo.newCounter, seconds(this.deps), cred.id).run()
  }

  /**
   * The public half of every passkey as a JSON Web Key, for `orbit-link manage`. A computer
   * keeps these and checks signatures itself, so it does not have to trust this Worker.
   */
  async keys() {
    const { results } = await this.db.prepare('SELECT id, label, public_key FROM credentials ORDER BY created_at').all<{ id: string; label: string; public_key: string }>()
    return results.map(({ id, label, public_key }) => {
      const k = decodeCredentialPublicKey(new Uint8Array(Buffer.from(public_key, 'base64url'))) as Map<number, unknown>
      const part = (n: number) => Buffer.from(k.get(n) as Uint8Array).toString('base64url')
      const kty = { 1: 'OKP', 2: 'EC', 3: 'RSA' }[k.get(1) as number]
      if (!kty) throw new HttpError(500, 'internal')
      return { id, label, kty, ...(kty === 'RSA' ? { n: part(-1), e: part(-2) } : { x: part(-2), ...(kty === 'EC' ? { y: part(-3) } : {}) }) }
    })
  }

  async list() {
    return (await this.db.prepare('SELECT id, label, created_at, used_at FROM credentials ORDER BY created_at').all()).results
  }

  async rename(id: string, label: string) {
    return (await this.db.prepare('UPDATE credentials SET label = ? WHERE id = ?').bind(label, id).run()).meta.changes === 1
  }

  /** Never removes the last passkey: that would lock the owner out. */
  async remove(id: string): Promise<'ok' | 'last' | 'unknown'> {
    const r = await this.db.prepare('DELETE FROM credentials WHERE id = ? AND (SELECT COUNT(*) FROM credentials) > 1').bind(id).run()
    if (r.meta.changes === 1) return 'ok'
    return (await this.db.prepare('SELECT 1 FROM credentials WHERE id = ?').bind(id).first()) ? 'last' : 'unknown'
  }
}
