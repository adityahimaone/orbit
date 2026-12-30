// Calls that wait for the owner. An approval belongs to one agent, one version of one tool on
// one server and one set of arguments. It waits as long as the owner chose and works once.
import { notify } from './alerts.ts'
import { pushApproval } from './push.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { choice } from './settings.ts'
import { HttpError, json, sha256, token } from './util.ts'
import { type Sealed, seal, unseal } from './vault.ts'

/** How long a request waits for an answer. Counts for the next request. */
export const wait = choice('agents.approvals.wait', { options: [300, 900, 1800, 3600, 4 * 3600, 12 * 3600], default: 900, unit: 'duration', safer: 'first' })
/** How long the agent has to use the answer. Fixed, so that a long wait does not leave approved calls lying around. */
const PICK_UP = 15 * 60
const KEEP = 86400
const MAX_PENDING = 10
/** Longer input can not be read before approving it. */
const MAX_ARGS = 20_000

type Approval = Sealed & { id: string; agent: string; connection: string; tool: string; hash: string; url: string; state: 'pending' | 'approved' | 'denied' | 'used'; dangerous: number; caution: number; created_at: number; expires_at: number }
type Target = { connection: string; name: string; hash: string; url: string }

// Connection ids have no colon, so the two kinds of sealed value can not be swapped.
const bound = (id: string) => `approval:${id}`
const label = (a: { agent: string; connection: string; tool: string; id: string }) => `${a.agent}: ${a.connection}/${a.tool} #${a.id}`
const refresh = (reg: Registry, actor: 'agent' | 'user') => reg.settle(reg.module('tools')!, actor)

/** Stores the call and tells the owner. The same call asked twice stays one request. */
export async function ask(reg: Registry, agent: { id: string; name: string }, t: Target, args: Record<string, unknown>, caution = false): Promise<string> {
  const now = reg.now()
  const text = JSON.stringify(args)
  if (text.length > MAX_ARGS) throw new HttpError(400, 'too_long_to_review')
  const hash = sha256(text)
  const { results } = await reg.db.prepare("SELECT id, agent, connection, tool, hash, url, args_hash FROM approvals WHERE state = 'pending' AND expires_at > ?").bind(now)
    .all<Approval & { args_hash: string }>()
  const mine = results.filter((a) => a.agent === agent.id)
  const same = mine.find((a) => a.connection === t.connection && a.tool === t.name && a.hash === t.hash && a.url === t.url && a.args_hash === hash)
  if (same) return same.id
  if (mine.length >= MAX_PENDING) throw new HttpError(429, 'too_many_waiting')
  const id = token(9)
  const s = await seal(reg.env, bound(id), t.url, text)
  await record(reg.db, now, `agent:${agent.id}`, 'tools.approval_asked', label({ id, agent: agent.id, connection: t.connection, tool: t.name }))
  await reg.db.prepare('INSERT INTO approvals (id, agent, connection, tool, hash, url, args_hash, secret, nonce, key_id, created_at, expires_at, caution) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, agent.id, t.connection, t.name, t.hash, t.url, hash, s.secret, s.nonce, s.key_id, now, now + (await reg.setting(wait)), caution ? 1 : 0).run()
  await refresh(reg, 'agent')
  // Whoever opens Orbit for the first one sees the others too.
  if (!results.length) await notify(reg, 'mcp_approval', { name: agent.name, count: 1 }, `${t.connection}/${t.name}`, approvalPath(id))
  if (!results.length) await pushApproval(reg, { name: agent.name, count: 1 }, `${t.connection}/${t.name}`, approvalPath(id))
  return id
}

/** The page that shows this request first. */
export const approvalPath = (id: string) => `/tools?approval=${id}`

export type Outcome = { state: 'unknown' | 'expired' | 'pending' | 'denied' | 'used' } | { state: 'approved'; approval: Approval }

export async function look(reg: Registry, agent: string, id: unknown): Promise<Outcome> {
  const a = typeof id === 'string' ? await reg.db.prepare('SELECT * FROM approvals WHERE id = ? AND agent = ?').bind(id, agent).first<Approval>() : null
  if (!a) return { state: 'unknown' }
  if ((a.state === 'pending' || a.state === 'approved') && a.expires_at <= reg.now()) return { state: 'expired' }
  return a.state === 'approved' ? { state: 'approved', approval: a } : { state: a.state }
}

/** Uses the approval up and returns the arguments that were approved, or null when another request was first. */
export async function take(reg: Registry, a: Approval): Promise<Record<string, unknown> | null> {
  const args = JSON.parse(await unseal(reg.env, bound(a.id), a.url, a)) as Record<string, unknown>
  const r = await reg.db.prepare("UPDATE approvals SET state = 'used', secret = '' WHERE id = ? AND state = 'approved' AND expires_at > ?").bind(a.id, reg.now()).run()
  return r.meta.changes === 1 ? args : null
}

export const waiting = (reg: Registry) => reg.db.prepare(`SELECT p.agent, a.name, COUNT(*) AS n FROM approvals p JOIN agents a ON a.id = p.agent
  WHERE p.state = 'pending' AND p.expires_at > ? GROUP BY p.agent`).bind(reg.now())

export const pruneApprovals = (reg: Registry) => reg.db.batch([
  reg.db.prepare("UPDATE approvals SET secret = '' WHERE expires_at <= ? AND secret <> ''").bind(reg.now()),
  reg.db.prepare('DELETE FROM approvals WHERE created_at < ?').bind(reg.now() - KEEP),
])

export const approvalReads: Read[] = [
  { path: /^approvals$/, run: async (reg) => {
    const { results } = await reg.db.prepare(`SELECT p.*, t.dangerous AS risky, t.hash AS current FROM approvals p LEFT JOIN tools t ON t.connection = p.connection AND t.name = p.tool
      WHERE p.state = 'pending' AND p.expires_at > ? ORDER BY p.created_at`).bind(reg.now()).all<Approval & { risky: number | null; current: string | null }>()
    return { approvals: await Promise.all(results.map(async (a) => ({
      id: a.id, agent: a.agent, connection: a.connection, tool: a.tool, dangerous: !!a.risky, caution: !!a.caution, changed: a.current !== a.hash, created_at: a.created_at, expires_at: a.expires_at,
      // Null when the vault key was replaced meanwhile. It can only be denied then.
      args: await unseal(reg.env, bound(a.id), a.url, a).then((v) => JSON.parse(v), () => null),
    }))) }
  } },
]

const risky = (reg: Registry, id: string) => reg.db.prepare('SELECT t.dangerous FROM approvals p JOIN tools t ON t.connection = p.connection AND t.name = p.tool WHERE p.id = ?').bind(id).first<{ dangerous: number }>()

/** What waits, without the arguments: those are only shown where the owner is signed in. */
export const pending = async (reg: Registry) => (await reg.db.prepare(`SELECT p.id, a.name AS agent, p.connection || '/' || p.tool AS tool, COALESCE(t.dangerous, 0) AS dangerous, p.created_at AS at, p.expires_at AS until
  FROM approvals p JOIN agents a ON a.id = p.agent LEFT JOIN tools t ON t.connection = p.connection AND t.name = p.tool WHERE p.state = 'pending' AND p.expires_at > ? ORDER BY p.expires_at LIMIT 10`).bind(reg.now())
  .all<{ id: string; agent: string; tool: string; dangerous: number; at: number; until: number }>()).results.map((a) => ({ ...a, dangerous: !!a.dangerous, href: approvalPath(a.id) }))

/** A no needs no passkey anywhere, so the desktop app may say it too. */
export async function deny(reg: Registry, id: unknown) {
  if (typeof id !== 'string' || !/^[\w-]{12}$/.test(id)) throw new HttpError(400, 'invalid_input')
  await decide(reg, id, false)
}

async function decide(reg: Registry, id: string, approve: boolean) {
  const now = reg.now()
  const a = await reg.db.prepare("SELECT * FROM approvals WHERE id = ? AND state = 'pending' AND expires_at > ?").bind(id, now).first<Approval>()
  if (!a) throw new HttpError(409, 'approval_gone')
  if (approve) await unseal(reg.env, bound(a.id), a.url, a)
  await record(reg.db, now, 'owner', approve ? 'tools.approved' : 'tools.approval_denied', label(a))
  const r = approve
    // The time to use it starts now, however late the answer came.
    ? await reg.db.prepare("UPDATE approvals SET state = 'approved', dangerous = ?, expires_at = ? WHERE id = ? AND state = 'pending'").bind((await risky(reg, id))?.dangerous ?? 0, now + PICK_UP, id).run()
    : await reg.db.prepare("UPDATE approvals SET state = 'denied', secret = '' WHERE id = ? AND state = 'pending'").bind(id).run()
  if (r.meta.changes !== 1) throw new HttpError(409, 'approval_gone')
  return json({ ok: true })
}

export const approvalWrites: Write[] = [
  { method: 'POST', path: /^approvals\/([\w-]{12})\/approve$/, own: true, lock: 'tools.approve', fresh: async (reg, [id]) => !!(await risky(reg, id))?.dangerous, run: (reg, [id]) => decide(reg, id, true) },
  { method: 'POST', path: /^approvals\/([\w-]{12})\/deny$/, own: true, run: (reg, [id]) => decide(reg, id, false) },
]
