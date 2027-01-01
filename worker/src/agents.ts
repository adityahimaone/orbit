// Who may use the hub. A token is shown once and stored as a hash.
import { clientIds } from '../../web/src/agentClients.ts'
import { PATTERN } from '../../web/src/pattern.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { choice } from './settings.ts'
import { body, HttpError, json, sha256, token } from './util.ts'

const MAX_AGENTS = 20
export const keepCalls = choice('data.retention.calls', { options: [7 * 86400, 14 * 86400, 30 * 86400, 90 * 86400], default: 30 * 86400, unit: 'duration', safer: 'last' })
const ID = '([a-z0-9][a-z0-9-]{0,39})'

export async function listAgents(reg: Registry) {
  const [agents, calls] = await reg.db.batch<any>([
    reg.db.prepare('SELECT a.id, name, client, connections, only_tools, direct, cautious, trusted, confirm_destructive, signer, enabled, expires_at, used_at, a.created_at, l.machine, l.app, l.ok_at, l.error, l.error_at FROM agents a LEFT JOIN app_links l ON l.agent = a.id ORDER BY name'),
    reg.db.prepare('SELECT agent, COUNT(*) AS n FROM tool_calls WHERE at > ? GROUP BY agent').bind(reg.now() - 86400),
  ])
  const n = new Map((calls.results as { agent: string; n: number }[]).map((r) => [r.agent, r.n]))
  return agents.results.map(({ signer, machine, app, ok_at, error, error_at, ...a }: any) => ({ ...a, ...(app ? { link: { machine, app, ok_at, error, error_at } } : {}), browser: !!signer, connections: JSON.parse(a.connections), only_tools: JSON.parse(a.only_tools), direct: !!a.direct, cautious: !!a.cautious, trusted: !!a.trusted, confirm_destructive: !!a.confirm_destructive, enabled: !!a.enabled, expired: a.expires_at !== null && a.expires_at <= reg.now(), calls: n.get(a.id) ?? 0 }))
}

export const pruneCalls = async (reg: Registry) => reg.db.prepare('DELETE FROM tool_calls WHERE at < ?').bind(reg.now() - (await reg.setting(keepCalls))).run()

async function input(reg: Registry, req: Request) {
  const b = await body(req)
  const name = typeof b.name === 'string' ? b.name.trim() : ''
  const wanted = b.connections
  const only = b.only_tools ?? []
  const direct = b.direct ?? false
  const cautious = b.cautious ?? false
  const client = b.client ?? ''
  if (!name || name.length > 40 || (client !== '' && !(clientIds as readonly unknown[]).includes(client)) || typeof b.enabled !== 'boolean' || !Array.isArray(wanted) || wanted.some((c) => typeof c !== 'string')
    || typeof direct !== 'boolean' || typeof cautious !== 'boolean' || !Array.isArray(only) || only.length > 50 || only.some((p) => typeof p !== 'string')
    || !(b.expires_at === null || (Number.isInteger(b.expires_at) && (b.expires_at as number) > 0))) throw new HttpError(400, 'invalid_input')
  if (only.some((p) => !PATTERN.test(p))) throw new HttpError(400, 'invalid_pattern')
  const { results } = await reg.db.prepare('SELECT id FROM connections').all<{ id: string }>()
  const known = new Set(results.map((r) => r.id))
  if (wanted.some((c) => !known.has(c))) throw new HttpError(400, 'invalid_input')
  return { name, client: client as string, connections: [...new Set(wanted as string[])].sort(), only: [...new Set(only as string[])], direct, cautious, enabled: b.enabled, expires_at: b.expires_at as number | null }
}

const reach = (i: { connections: string[]; only: string[] }) => `${i.connections.join(', ')}${i.only.length ? ` (only ${i.only.join(', ')})` : ''}`.slice(0, 2000)
/** An app on a computer has no token and no browser sign-in: its computer signs for it. */
const unpaired = async (reg: Registry, id: string) => { if (await reg.db.prepare('SELECT 1 FROM app_links WHERE agent = ?').bind(id).first()) throw new HttpError(409, 'app_has_no_token') }
const note = (reg: Registry, action: string, target: string) => record(reg.db, reg.now(), 'owner', action, target)
const one = (r: D1Result) => { if (r.meta.changes !== 1) throw new HttpError(404, 'not_found') }

export const agentWrites: Write[] = [
  // Making a credential asks for the passkey again, like adding a passkey does.
  { method: 'POST', path: /^agents$/, own: true, lock: 'tools.agents', fresh: true, run: async (reg, _, req) => {
    const i = await input(reg, req)
    const id = i.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    if (!id) throw new HttpError(400, 'invalid_input')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM agents').first<{ n: number }>()
    if (n!.n >= MAX_AGENTS) throw new HttpError(409, 'too_many_agents')
    const secret = token()
    await note(reg, 'tools.agent_added', `${id}: ${reach(i)}`)
    const r = await reg.db.prepare('INSERT INTO agents (id, name, client, token_hash, connections, only_tools, direct, cautious, enabled, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id, i.name, i.client, sha256(secret), JSON.stringify(i.connections), JSON.stringify(i.only), i.direct ? 1 : 0, i.cautious ? 1 : 0, i.enabled ? 1 : 0, i.expires_at, reg.now()).run()
    if (r.meta.changes !== 1) throw new HttpError(409, 'name_taken')
    return json({ ok: true, id, token: secret })
  } },
  { method: 'PUT', path: new RegExp(`^agents/${ID}$`), own: true, run: async (reg, [id], req) => {
    const i = await input(reg, req)
    await note(reg, 'tools.agent_changed', `${id}: ${i.enabled ? 'on' : 'off'}${i.cautious ? ', careful' : ''}: ${reach(i)}`)
    one(await reg.db.prepare('UPDATE agents SET name = ?, client = ?, connections = ?, only_tools = ?, direct = ?, cautious = ?, enabled = ?, expires_at = ? WHERE id = ?').bind(i.name, i.client, JSON.stringify(i.connections), JSON.stringify(i.only), i.direct ? 1 : 0, i.cautious ? 1 : 0, i.enabled ? 1 : 0, i.expires_at, id).run())
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^agents/${ID}/token$`), own: true, lock: 'tools.tokens', fresh: true, run: async (reg, [id]) => {
    await unpaired(reg, id)
    const secret = token()
    await note(reg, 'tools.agent_token', id)
    // Whoever held the old token must not leave requests behind.
    await reg.db.prepare('DELETE FROM approvals WHERE agent = ?').bind(id).run()
    one(await reg.db.prepare("UPDATE agents SET token_hash = ?, signer = '' WHERE id = ?").bind(sha256(secret), id).run())
    return json({ ok: true, id, token: secret })
  } },
  // From now on only this person can use the address, by signing in at Cloudflare Access. The token stops working.
  { method: 'POST', path: new RegExp(`^agents/${ID}/browser$`), own: true, lock: 'tools.agent_browser', fresh: true, run: async (reg, [id], req) => {
    await unpaired(reg, id)
    // Already verified for this request, see app.ts.
    let sub: unknown
    try { sub = JSON.parse(Buffer.from((req.headers.get('Cf-Access-Jwt-Assertion') ?? '').split('.')[1], 'base64url').toString()).sub } catch { /* no Access in front, as in development */ }
    if (typeof sub !== 'string' || !sub) throw new HttpError(409, 'no_access_identity')
    await note(reg, 'tools.agent_browser', id)
    await reg.db.prepare('DELETE FROM approvals WHERE agent = ?').bind(id).run()
    one(await reg.db.prepare('UPDATE agents SET signer = ? WHERE id = ?').bind(sub, id).run())
    return json({ ok: true, id })
  } },
  // Every tool without asking. Giving it asks for the passkey, taking it back never does.
  { method: 'POST', path: new RegExp(`^agents/${ID}/trust$`), own: true, lock: 'tools.agent_trust', fresh: true, run: async (reg, [id], req) => {
    const b = await body(req)
    if (typeof b.confirm_destructive !== 'boolean') throw new HttpError(400, 'invalid_input')
    await note(reg, 'tools.agent_trusted', `${id}${b.confirm_destructive ? ', destructive asks' : ''}`)
    one(await reg.db.prepare('UPDATE agents SET trusted = 1, confirm_destructive = ? WHERE id = ?').bind(b.confirm_destructive ? 1 : 0, id).run())
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^agents/${ID}/trust$`), own: true, run: async (reg, [id]) => {
    await note(reg, 'tools.agent_untrusted', id)
    one(await reg.db.prepare('UPDATE agents SET trusted = 0 WHERE id = ?').bind(id).run())
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^agents/${ID}$`), own: true, run: async (reg, [id]) => {
    await note(reg, 'tools.agent_removed', id)
    await reg.db.prepare('DELETE FROM approvals WHERE agent = ?').bind(id).run()
    await reg.db.prepare('DELETE FROM app_links WHERE agent = ?').bind(id).run()
    one(await reg.db.prepare('DELETE FROM agents WHERE id = ?').bind(id).run())
    return json({ ok: true })
  } },
]

export const agentReads: Read[] = [
  { path: /^calls$/, run: async (reg) => ({ calls: (await reg.db.prepare('SELECT id, at, agent, connection, tool, outcome, ms, bytes FROM tool_calls ORDER BY id DESC LIMIT 100').all()).results }) },
]
