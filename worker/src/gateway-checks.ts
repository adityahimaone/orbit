// Testing a provider of the gateway from Orbit: does each key work, and which models are there. The
// page asks, the gateway picks it up with its next question, and answers with names and numbers.
// Nothing is changed by it, so it needs no passkey; what the owner then imports is signed as usual.
import { type Checked, checkResults, type GatewaySnapshot } from '../../web/src/gateway.ts'
import { authAgent, touch } from './agent.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json } from './util.ts'

/** The page stops waiting after this, so the gateway need not start any more. */
const WAIT = 120
const MAX = 512 * 1024

const bad = () => new HttpError(400, 'invalid_input')
const str = (v: unknown, max = 120) => { if (typeof v !== 'string' || v.length > max) throw bad(); return v }
const num = (v: unknown) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw bad(); return v }
const maybe = (v: unknown) => (v === undefined || v === null ? undefined : num(v))
const list = (v: unknown, max: number) => { if (!Array.isArray(v) || v.length > max) throw bad(); return v as any[] }

/** Rebuilt from known fields only. */
const checked = (v: any): Checked => ({
  at: num(v.at), listed: v.listed === true,
  keys: list(v.keys, 100).map((k) => {
    const result = checkResults.find((r) => r === k?.result)
    if (!result) throw bad()
    return { key: str(k.key), result, status: num(k.status), ms: num(k.ms) }
  }),
  models: list(v.models, 1000).map((m) => ({
    name: str(m?.name), price_in: maybe(m.price_in), price_out: maybe(m.price_out), price_cache_read: maybe(m.price_cache_read), price_cache_write: maybe(m.price_cache_write),
    context: maybe(m.context), reference: m.reference === true || undefined,
  })),
})

export const checkReads: Read[] = [
  { path: /^check\/([^/]+)$/, run: async (reg, [name]) => {
    const row = await reg.db.prepare('SELECT result FROM gateway_checks WHERE provider = ?').bind(decodeURIComponent(name)).first<{ result: string | null }>()
    return { result: row?.result ? JSON.parse(row.result) as Checked : null }
  } },
]

export const checkWrites: Write[] = [
  { method: 'POST', path: /^check$/, run: async (reg, _, req) => {
    const provider = str((await body(req, 1024)).provider)
    const { snapshot } = await reg.module('gateway')!.read(reg) as { snapshot: GatewaySnapshot | null }
    if (!snapshot?.checks || !snapshot.gateway_id || !snapshot.providers.some((p) => p.name === provider)) throw bad()
    await reg.db.batch([
      reg.db.prepare('DELETE FROM gateway_checks WHERE asked_at < ?').bind(reg.now() - 86400),
      reg.db.prepare('INSERT INTO gateway_checks (provider, asked_at) VALUES (?,?) ON CONFLICT (provider) DO UPDATE SET asked_at = excluded.asked_at, result = NULL').bind(provider, reg.now()),
    ])
    return json({ ok: true })
  } },
]

/** The provider to test next, for the gateway's regular question. */
export const wanted = async (reg: Registry) =>
  (await reg.db.prepare('SELECT provider FROM gateway_checks WHERE result IS NULL AND asked_at > ? ORDER BY asked_at LIMIT 1').bind(reg.now() - WAIT).first<{ provider: string }>())?.provider

/** What the gateway found. Only for a test that the owner asked for. */
export async function pushCheck(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'gateway')
  if (!(await reg.enabled('gateway'))) throw new HttpError(403, 'module_off')
  const b = await body(req, MAX)
  const done = await reg.db.prepare('UPDATE gateway_checks SET result = ? WHERE provider = ? AND result IS NULL').bind(JSON.stringify(checked(b)), str(b.provider)).run()
  if (!done.meta.changes) throw new HttpError(404, 'not_found')
  await touch(reg, id)
  return json({ ok: true })
}
