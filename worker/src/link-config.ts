// Editing the link.json of a computer from Orbit. The computer sends the file, says what a new
// text would change, and checks the owner's passkey over that text itself (internal/link/edit.go).
// This Worker only carries the messages: nothing of the file is stored or logged here.
import { challengeText } from '../../web/src/linkConfig.ts'
import { record } from './audit.ts'
import { demoMode } from './env.ts'
import type { Answer } from './link.ts'
import { Passkeys } from './passkey.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

const ID = '([a-z0-9][a-z0-9-]{0,39})'
const MAX = 256 * 1024
const HASH = /^[0-9a-f]{64}$/
const CODES = ['machine_offline', 'link_lost', 'no_answer', 'too_large', 'config_off', 'config_expired', 'config_changed', 'config_readonly', 'config_proof', 'config_root']

type Machine = { id: string; public_key: string; manage: string }

async function machine(reg: Registry, id: string): Promise<Machine> {
  const m = await reg.db.prepare('SELECT id, public_key, manage, enabled FROM machines WHERE id = ?').bind(id).first<Machine & { enabled: number }>()
  if (!m) throw new HttpError(404, 'not_found')
  if (!m.enabled) throw new HttpError(409, 'machine_off')
  if (!m.manage) throw new HttpError(409, 'config_off')
  return m
}

async function ask(reg: Registry, id: string, what: { action: string } & Record<string, unknown>): Promise<Record<string, unknown>> {
  const stub = reg.env.LINK?.get(reg.env.LINK.idFromName(id))
  if (!stub || demoMode(reg.env)) throw new HttpError(409, 'machine_offline')
  const a = await (await stub.fetch('https://link/config', { method: 'POST', body: JSON.stringify(what) })).json<Answer>()
  if (a.type === 'result') return a.result
  throw new HttpError(409, CODES.includes(a.code) ? a.code : 'server_failed')
}

const text = (v: unknown, max = 200) => {
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'invalid_input')
  return v
}

export const configReads: Read[] = [
  // Public keys only. The owner runs the command on the computer, which is what allows editing.
  { path: /^manage-code$/, run: async (reg) => {
    const keys = await new Passkeys(reg.db, reg.deps, reg.env.ORBIT_ORIGIN!).keys()
    return { code: Buffer.from(JSON.stringify({ origin: reg.env.ORBIT_ORIGIN, keys })).toString('base64url'), passkeys: keys.map((k) => k.label) }
  } },
]

export const configWrites: Write[] = [
  // The file names folders, hosts and commands, so an open screen is not enough to read it.
  { method: 'POST', path: new RegExp(`^machines/${ID}/config/open$`), own: true, lock: 'link.config', confirm: true, run: async (reg, [id]) => {
    const m = await machine(reg, id)
    await record(reg.db, reg.now(), 'owner', 'link.config_opened', id)
    return json({ ...(await ask(reg, id, { action: 'open' })), public_key: m.public_key })
  } },
  // These three need the visit that the computer gave out above.
  { method: 'POST', path: new RegExp(`^machines/${ID}/config/old$`), own: true, run: async (reg, [id], req) => {
    await machine(reg, id)
    const b = await body(req)
    return json(await ask(reg, id, { action: 'old', visit: text(b.visit), name: text(b.name) }))
  } },
  // Folder names of the computer go to the page and nowhere else.
  { method: 'POST', path: new RegExp(`^machines/${ID}/config/find$`), own: true, run: async (reg, [id], req) => {
    await machine(reg, id)
    const b = await body(req)
    return json(await ask(reg, id, { action: 'find', visit: text(b.visit), name: text(b.root) }))
  } },
  { method: 'POST', path: new RegExp(`^machines/${ID}/config/plan$`), own: true, run: async (reg, [id], req) => {
    await machine(reg, id)
    const b = await body(req, MAX)
    return json(await ask(reg, id, { action: 'plan', visit: text(b.visit), base: text(b.base), text: text(b.text, MAX) }))
  } },
  { method: 'POST', path: new RegExp(`^machines/${ID}/config/save$`), own: true, run: async (reg, [id], req) => {
    const m = await machine(reg, id)
    const b = await body(req, MAX)
    const [visit, nonce, base, content] = [text(b.visit), text(b.nonce), text(b.base), text(b.text, MAX)]
    if (!HASH.test(base)) throw new HttpError(400, 'invalid_input')
    const hash = sha256(content)
    const proof = b.proof as { id?: unknown; response?: Record<string, unknown> } | undefined
    // Checked here too, so that a passkey removed from Orbit no longer works even if the computer still knows it.
    const challenge = Buffer.from(sha256(challengeText(m.public_key, nonce, base, hash)), 'hex').toString('base64url')
    try {
      await new Passkeys(reg.db, reg.deps, reg.env.ORBIT_ORIGIN!).verify(challenge, proof)
    } catch {
      await record(reg.db, reg.now(), 'owner', 'link.config_refused', id)
      throw new HttpError(403, 'config_proof')
    }
    await record(reg.db, reg.now(), 'owner', 'link.config_signed', `${id} ${base.slice(0, 12)} to ${hash.slice(0, 12)}`)
    const { clientDataJSON, authenticatorData, signature } = proof!.response!
    return json(await ask(reg, id, { action: 'save', visit, nonce, base, text: content, proof: { id: proof!.id, client: clientDataJSON, data: authenticatorData, signature } }))
  } },
]
