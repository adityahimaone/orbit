// Changing the gateway's settings from Orbit. The owner allows it on the gateway's machine with
// "orbit-gateway manage", which keeps the public half of their passkeys there. A change is signed
// by a passkey over exactly its text, and the gateway checks that itself, so this Worker only
// carries it. The gateway asks every few seconds: the Worker never connects to it.
import type { Asked } from '../../web/src/gateway-requests.ts'
import { type Change, challengeText, strategies } from '../../web/src/gateway.ts'
import { authAgent, touch } from './agent.ts'
import { record } from './audit.ts'
import { wanted } from './gateway-checks.ts'
import { waiting } from './gateway-tools.ts'
import { Passkeys } from './passkey.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

/** Room for a sealed key of every provider. The gateway reads up to twice this. */
const MAX = 96 * 1024
/** As long as the gateway accepts a signature. */
const WAIT = 3600
const RESULTS = ['', 'proof', 'expired', 'invalid', 'not_stored']

const passkeys = (reg: Registry) => new Passkeys(reg.db, reg.deps, reg.env.ORBIT_ORIGIN!)
const bad = () => new HttpError(400, 'invalid_input')

/** The same limits as the gateway, so that a wrong page fails here and not a minute later. */
function check(text: string) {
  let o: any
  try { o = JSON.parse(text) } catch { throw bad() }
  const only = (v: unknown, keys: string[]) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k))
  if (!only(o, ['at', 'providers', 'agents', 'combos', 'keys']) || !Number.isInteger(o.at)) throw bad()
  for (const p of Object.values<any>(o.providers ?? {})) {
    if (!only(p, ['disabled', 'keys', 'endpoints', 'auth', 'session_header', 'models', 'may_train', 'balance'])) throw bad()
    // Only the sealed form of a key is ever accepted.
    if (p.keys !== undefined && (!Array.isArray(p.keys) || p.keys.length > 50 || p.keys.some((k: any) => !only(k, ['label', 'sealed', 'weight']) || typeof k.label !== 'string' || !/^[A-Za-z0-9_-]{100,4000}$/.test(k.sealed)))) throw bad()
    if (p.endpoints !== undefined && (!only(p.endpoints, ['chat', 'messages', 'responses']) || Object.values(p.endpoints).some((u) => typeof u !== 'string' || !u.startsWith('https://')))) throw bad()
    if (p.models !== undefined && (!Array.isArray(p.models) || p.models.some((m: unknown) => !only(m, ['name', 'price_in', 'price_out', 'price_cache_read', 'price_cache_write', 'context'])))) throw bad()
  }
  for (const a of Object.values(o.agents ?? {})) if (!only(a, ['disabled', 'daily_budget_usd', 'requests_per_minute'])) throw bad()
  for (const k of Object.values<any>(o.keys ?? {})) if (!only(k, ['hash', 'combos', 'require_no_training', 'hint', 'created_at']) || !/^[0-9a-f]{64}$/.test(k.hash) || (k.hint !== undefined && !/^[\w-]{4}$/.test(k.hint)) || (k.created_at !== undefined && !Number.isInteger(k.created_at))) throw bad()
  for (const c of Object.values<any>(o.combos ?? {})) {
    if (!only(c, ['strategy', 'steps', 'compact']) || !['boolean', 'undefined'].includes(typeof c.compact) || !strategies.includes(c.strategy) || !Array.isArray(c.steps) || !c.steps.length || c.steps.length > 20) throw bad()
    if (c.steps.some((s: unknown) => !only(s, ['provider', 'model']))) throw bad()
  }
}

export async function control(reg: Registry): Promise<{ keys: string[]; last: Change | null; requests: Asked[] }> {
  const keys = (await passkeys(reg).keys()).map((k) => k.id)
  const requests = await waiting(reg)
  const row = await reg.db.prepare("SELECT id, at, state, error, json_extract(text, '$.at') AS signed, CASE WHEN state = 'pending' OR (state = 'applied' AND done_at > ?) THEN text END AS text FROM gateway_changes ORDER BY id DESC LIMIT 1").bind(reg.now() - WAIT).first<Change>()
  if (row?.state === 'pending' && reg.now() - row.at > WAIT) return { keys, requests, last: { ...row, state: 'refused', error: 'expired', text: null } }
  return { keys, requests, last: row ?? null }
}

export const controlReads: Read[] = [
  // Public keys only. The owner runs the command on the gateway's machine, which is what allows editing.
  { path: /^manage-code$/, run: async (reg) => {
    const keys = await passkeys(reg).keys()
    return { code: Buffer.from(JSON.stringify({ origin: reg.env.ORBIT_ORIGIN, keys })).toString('base64url'), passkeys: keys.map((k) => k.label) }
  } },
]

export const controlWrites: Write[] = [
  // The signature is the permission: an open screen, a session or a PIN changes nothing.
  { method: 'POST', path: /^change$/, own: true, run: async (reg, _, req) => {
    const b = await body(req, 2 * MAX)
    const { gateway_id: gateway, text, proof, requests = [] } = b as { gateway_id?: unknown; text?: unknown; requests?: unknown; proof?: { id?: unknown; response?: Record<string, unknown> } }
    if (typeof gateway !== 'string' || !/^[A-Z0-9]{10,64}$/.test(gateway) || typeof text !== 'string' || text.length > MAX) throw bad()
    check(text)
    if (!Array.isArray(requests) || requests.length > 80 || requests.some((i) => typeof i !== 'string' || !/^[\w-]{12}$/.test(i))) throw bad()
    const challenge = Buffer.from(sha256(challengeText(gateway, sha256(text))), 'hex').toString('base64url')
    try {
      await passkeys(reg).verify(challenge, proof)
    } catch {
      await record(reg.db, reg.now(), 'owner', 'gateway.change_refused', sha256(text).slice(0, 12))
      throw new HttpError(403, 'config_proof')
    }
    await record(reg.db, reg.now(), 'owner', 'gateway.change_signed', sha256(text).slice(0, 12))
    const { clientDataJSON, authenticatorData, signature } = proof!.response!
    await reg.db.batch([
      reg.db.prepare("UPDATE gateway_changes SET state = 'refused', error = 'replaced', done_at = ? WHERE state = 'pending'").bind(reg.now()),
      reg.db.prepare('DELETE FROM gateway_changes WHERE at < ?').bind(reg.now() - 90 * 86400),
      reg.db.prepare('INSERT INTO gateway_changes (at, text, proof) VALUES (?,?,?)').bind(reg.now(), text, JSON.stringify({ id: proof!.id, client: clientDataJSON, data: authenticatorData, signature })),
      // The requests this signature answers, so that the agent can learn what became of them.
      reg.db.prepare("UPDATE gateway_requests SET state = 'sent', change_id = last_insert_rowid() WHERE state = 'waiting' AND id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(requests)),
    ])
    return json({ ok: true })
  } },
]

/** What orbit-gateway asks every few seconds: what became of the last change, and the next one. */
export async function pollGateway(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'gateway')
  if (!(await reg.enabled('gateway'))) throw new HttpError(403, 'module_off')
  const { result } = await body(req, 4096) as { result?: { id?: unknown; error?: unknown } | null }
  if (result) {
    if (!Number.isInteger(result.id) || !RESULTS.includes(result.error as string)) throw bad()
    const done = await reg.db.prepare("UPDATE gateway_changes SET state = ?, error = ?, done_at = ? WHERE id = ? AND state = 'pending'")
      .bind(result.error ? 'refused' : 'applied', result.error, reg.now(), result.id).run()
    if (done.meta.changes) await record(reg.db, reg.now(), 'agent', result.error ? 'gateway.change_failed' : 'gateway.change_applied', `${result.id} ${result.error}`.trim())
  }
  const next = await reg.db.prepare("SELECT id, text, proof FROM gateway_changes WHERE state = 'pending' AND at > ? ORDER BY id DESC LIMIT 1")
    .bind(reg.now() - WAIT).first<{ id: number; text: string; proof: string }>()
  const check = await wanted(reg)
  await touch(reg, id)
  return json({ check, change: next ? { id: next.id, text: next.text, proof: JSON.parse(next.proof) } : null })
}
