// MCP connections and the rules for their tools: which server is trusted with which
// credential, and what an agent may run. hub.ts asks `verdict` before every call.
import { pairedWrites } from '../paired.ts'
import { agentReads, agentWrites, listAgents, pruneCalls } from '../agents.ts'
import { approvalReads, approvalWrites, pruneApprovals, waiting } from '../approvals.ts'
import { record } from '../audit.ts'
import { apiFetch, checkOperations, fetchSpec } from '../api.ts'
import { SELF, selfFetch } from '../builtin.ts'
import { appOf, catalogue, forbiddenHost, reachable } from '../catalogue.ts'
import { demoMode, type Env } from '../env.ts'
import { configReads, configWrites } from '../link-config.ts'
import { linkFetch, listMachines, machineOf, machineWrites, startOver } from '../machines.ts'
import { registryReads, registryWrites } from '../mcpregistry.ts'
import { callTool, type Definition, discover, type Found, McpError, PLACE } from '../mcp.ts'
import { accessToken, type ApiSignIn, callbackUrl, checkSignIn, listClients, oauthWrites, refused, revoke } from '../oauth.ts'
import { importReads, importWrites } from '../skill-imports.ts'
import { versionReads, versionWrites } from '../skill-versions.ts'
import { skillReads, skillWrites } from '../skills.ts'
import type { Item, Module, Read, Registry, Settled, Source, Write } from '../registry.ts'
import { type Rule, ruleQuery, ruleWrites, strictest } from '../rules.ts'
import { body, HttpError, json, sha256 } from '../util.ts'
import { anyDue, type RunReader, runDue, viewReads, viewWrites } from '../views.ts'
import { hasKey, type Sealed, seal, unseal } from '../vault.ts'
import { publicUrl } from './apps.ts'
import type { Operation } from '../../../web/src/operation.ts'
import { vaultLink } from '../../../web/src/vault.ts'
import type { Piece } from '../topology.ts'

export type Policy = 'allow' | 'ask' | 'block'
export type Connection = Partial<Sealed> & { id: string; name: string; url: string; auth: 'none' | 'bearer' | 'oauth'; place: string; kind: string; app: string; oauth: string | null; token_until: number | null; expires_at: number | null; enabled: number; protocol: string; server: string; checked_at: number; ok_at: number; error: string; created_at: number; vault_url: string; outside: number }
export type ToolRow = { connection: string; name: string; definition: string; hash: string; approved: string | null; policy: Policy; dangerous: number; gone: number; seen: string }

const MAX_CONNECTIONS = 24
const HOUR = 3600
const DAY = 86400
const WARN_EXPIRY = 14 * DAY

/**
 * Never allowed, on any server: orders, job applications, sending mail, reading a vault.
 * Matching names is a safety net under the rules, not a replacement for a read-only token.
 */
const FORBIDDEN_TOOL = /bitwarden|vaultwarden|send_?e?mail|(place|submit|create)_?(stock_?|trade_?|buy_?|sell_?)?order|submit_?(job_?)?application|apply_?(to_?)?job/i
export const forbidden = (name: string, url: string) => FORBIDDEN_TOOL.test(name.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[-./:]/g, '_'))
  // Gmail's own names for sending mail do not mention mail.
  || (appOf(url)?.id === 'gmail' && /^(send|reply|forward)/i.test(name))

export type Verdict = Policy | 'review'
/** The one place that says what happens when an agent calls a tool. */
export function verdict(t: Omit<ToolRow, 'connection' | 'hash' | 'seen'> & Partial<ToolRow> & { url: string }, rules: Rule[] = []): Verdict {
  if (t.gone || t.policy === 'block' || forbidden(t.name, t.url)) return 'block'
  const rule = strictest(rules, `${t.connection}/${t.name}`)?.policy
  if (rule === 'block') return 'block'
  // The owner has not looked at this tool. A rule can allow it, but only the version that came first.
  if (t.approved === null) return rule === 'allow' && t.seen === t.hash && !t.dangerous ? 'allow' : 'ask'
  // Someone changed what was approved, so the old answer no longer counts.
  if (t.approved !== t.definition) return 'review'
  return t.dangerous || rule === 'ask' ? 'ask' : t.policy
}

/** Checks one connection a run, the one that has waited longest, so a run stays small. */
const connections: Source = {
  name: 'connections', interval: 300, cost: 6, staleAfter: 1800,
  fetch: async (reg) => {
    const c = await reg.db.prepare('SELECT * FROM connections WHERE enabled = 1 AND checked_at <= ? ORDER BY checked_at LIMIT 1').bind(reg.now() - HOUR).first<Connection>()
    if (c) await sync(reg, c)
    await pruneCalls(reg)
    await pruneApprovals(reg)
    return { payload: null, at: reg.now() }
  },
}

/** Runs saved views that are due, one at a time. */
const views: Source = {
  name: 'views', interval: 60, staleAfter: 1800, optional: true,
  due: anyDue,
  fetch: async (reg) => {
    await runDue(reg, reader)
    return { payload: null, at: reg.now() }
  },
}

async function one(reg: Registry, id: string) {
  const c = await reg.db.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first<Connection>()
  if (!c) throw new HttpError(404, 'not_found')
  return c
}

export const credential = (reg: Registry, c: Connection) => (c.auth === 'none' ? null : c.auth === 'oauth' ? accessToken(reg, c) : unseal(reg.env, c.id, c.url, c as Sealed))

/** How to reach a server: over HTTPS, or through the computer that shares it. */
export const outlet = (reg: Registry, { id, url, kind }: Pick<Connection, 'id' | 'url' | 'kind'>, who = '') => (kind === 'api' ? apiFetch(reg, id, url) : url === SELF ? selfFetch(reg, who) : machineOf(url) ? linkFetch(reg) : reg.deps.fetch)

export type Content = { content: unknown[]; structuredContent?: unknown; isError?: boolean }

export function callLog(reg: Registry, who: string, connection: string, tool: string) {
  const start = reg.deps.now()
  return (outcome: string, bytes = 0) => reg.db.prepare('INSERT INTO tool_calls (at, agent, connection, tool, outcome, ms, bytes) VALUES (?,?,?,?,?,?,?)')
    .bind(reg.now(), who, connection, tool, outcome, reg.deps.now() - start, bytes).run()
}

/** Runs one tool and writes it in the history. Whoever calls this has checked the rules. */
export async function runTool(reg: Registry, who: string, t: Pick<ToolRow, 'connection' | 'name' | 'definition'>, args: Record<string, unknown>): Promise<Content | { error: string; detail: string }> {
  const log = callLog(reg, who, t.connection, t.name)
  let token: string | null = null
  let c: Connection | undefined
  // The answer must not hand the credential to anyone, wherever the server put it.
  const escaped = () => JSON.stringify(token).slice(1, -1)
  try {
    c = await one(reg, t.connection)
    token = await credential(reg, c)
    const result: Record<string, unknown> = demoMode(reg.env) && c.url !== SELF ? { content: [{ type: 'text', text: `Sample answer of ${t.name}` }] }
      : await callTool({ url: c.url, token, place: c.place, protocol: c.protocol }, t.name, args, (JSON.parse(t.definition) as Definition).inputSchema, outlet(reg, c, who))
    const out: Content = { content: Array.isArray(result.content) ? result.content : [] }
    if (result.structuredContent !== undefined) out.structuredContent = result.structuredContent
    if (result.isError === true) out.isError = true
    const raw = JSON.stringify(out)
    await log(out.isError ? 'tool_error' : 'ok', raw.length)
    return token && raw.includes(escaped()) ? JSON.parse(raw.replaceAll(escaped(), '***')) : out
  } catch (e) {
    const error = e instanceof McpError || e instanceof HttpError ? e.message : 'failed'
    await log(error)
    if (e instanceof McpError && e.spent && c) await refused(reg, c)
    if (error === 'failed') console.error('tool call failed', t.connection, t.name)
    return { error, detail: e instanceof McpError && e.detail ? (token ? e.detail.replaceAll(token, '***') : e.detail) : '' }
  }
}

/** For saved views: only a tool that says it reads, and only while the rules let it run without asking. */
const reader: RunReader = async (reg, view, connection, name, args) => {
  const [ts, rs] = await reg.db.batch<any>([
    reg.db.prepare('SELECT t.*, c.url FROM tools t JOIN connections c ON c.id = t.connection WHERE c.enabled = 1 AND t.connection = ? AND t.name = ?').bind(connection, name),
    ruleQuery(reg),
  ])
  const t = ts.results[0] as (ToolRow & { url: string }) | undefined
  if (!t || (JSON.parse(t.definition) as Definition).annotations?.readOnlyHint !== true || verdict(t, rs.results as Rule[]) !== 'allow') return { error: 'view_not_allowed' }
  return runTool(reg, `view:${view}`, t, args)
}

/** Reads the tool list. A failure is stored with the connection and keeps the last known tools. */
async function sync(reg: Registry, c: Connection) {
  const now = reg.now()
  let found: Awaited<ReturnType<typeof discover>>
  try {
    found = demoMode(reg.env) && c.url !== SELF && c.kind !== 'api' ? demo(c.id) : await discover(c.url, await credential(reg, c), outlet(reg, c), c.place)
  } catch (e) {
    const code = e instanceof McpError || e instanceof HttpError ? e.message : 'failed'
    if (e instanceof McpError && e.spent) await refused(reg, c)
    await reg.db.prepare('UPDATE connections SET checked_at = ?, error = ? WHERE id = ?').bind(now, code, c.id).run()
    return
  }
  const { results } = await reg.db.prepare('SELECT name, hash, gone FROM tools WHERE connection = ?').bind(c.id).all<{ name: string; hash: string; gone: number }>()
  const known = new Map(results.map((r) => [r.name, r]))
  const names = new Set(found.tools.map((t) => t.name))
  await reg.db.batch([
    reg.db.prepare("UPDATE connections SET checked_at = ?1, ok_at = ?1, error = '', protocol = ?2, server = ?3 WHERE id = ?4").bind(now, found.protocol, found.server, c.id),
    ...found.tools.filter((t) => known.get(t.name)?.hash !== t.hash || known.get(t.name)?.gone).map((t) =>
      reg.db.prepare('INSERT INTO tools (connection, name, definition, hash, seen, dangerous) VALUES (?1,?2,?3,?4,?4,?5) ON CONFLICT(connection, name) DO UPDATE SET definition = excluded.definition, hash = excluded.hash, gone = 0')
        // Orbit knows its own tools: one that destroys always asks, whatever a rule for many tools says.
        .bind(c.id, t.name, t.definition, t.hash, c.url === SELF && (JSON.parse(t.definition) as Definition).annotations?.destructiveHint === true ? 1 : 0)),
    // The row stays, so that a blocked tool can not come back as a new one.
    ...results.filter((r) => !names.has(r.name) && !r.gone).map((r) => reg.db.prepare('UPDATE tools SET gone = 1 WHERE connection = ? AND name = ?').bind(c.id, r.name)),
  ])
}

const state = (t: ToolRow) => (t.gone ? 'gone' : t.approved === null ? 'new' : t.approved === t.definition ? 'ok' : 'changed')

async function view(reg: Registry) {
  const [cs, ts, rs] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM connections ORDER BY name'),
    reg.db.prepare('SELECT t.*, c.url FROM tools t JOIN connections c ON c.id = t.connection ORDER BY t.connection, t.name'),
    ruleQuery(reg),
  ])
  const rules = rs.results as Rule[]
  const { payload: _, ...source } = await reg.state(connections)
  return {
    vault: hasKey(reg.env),
    max_connections: MAX_CONNECTIONS,
    agents_ready: demoMode(reg.env) || !!reg.env.ORBIT_ACCESS_MCP_AUD,
    agents: await listAgents(reg),
    machines: await listMachines(reg, cs.results as Connection[]),
    catalogue: catalogue.map(({ id, name, url, access, help }) => ({ id, name, url, access, help })),
    clients: await listClients(reg),
    callback: callbackUrl(reg.env),
    document_ready: reg.env.ORBIT_OAUTH_DOCUMENT === '1',
    sources: [source],
    rules,
    connections: (cs.results as Connection[]).map((c) => ({
      id: c.id, name: c.name, url: c.url, machine: machineOf(c.url), auth: c.auth, place: c.place, kind: c.kind, vault_url: c.vault_url, outside: !!c.outside, app: c.app, created_at: c.created_at, has_secret: !!c.secret, expires_at: c.expires_at, enabled: !!c.enabled,
      protocol: c.protocol, server: c.server, checked_at: c.checked_at, ok_at: c.ok_at, error: c.error,
    })),
    tools: (ts.results as (ToolRow & { url: string })[]).map((t) => {
      const d = JSON.parse(t.definition) as Definition
      return {
        connection: t.connection, name: t.name, description: d.description.slice(0, 200), hash: t.hash, policy: t.policy, dangerous: !!t.dangerous,
        // The server says so itself: a hint for the owner, never a permission.
        read_only: d.annotations?.readOnlyHint === true, state: state(t), verdict: verdict(t, rules), rule: strictest(rules, `${t.connection}/${t.name}`)?.pattern ?? '', forbidden: forbidden(t.name, t.url),
      }
    }),
  }
}

const ID = '([a-z0-9][a-z0-9-]{0,39})'
const reads: Read[] = [
  { path: new RegExp(`^connections/${ID}/operations$`), run: async (reg, [id]) => {
    const r = await reg.db.prepare('SELECT operations, sign_in FROM apis WHERE connection = ?').bind(id).first<{ operations: string; sign_in: string | null }>()
    if (!r) throw new HttpError(404, 'not_found')
    return { operations: JSON.parse(r.operations), sign_in: r.sign_in && JSON.parse(r.sign_in) }
  } },
  ...agentReads,
  ...configReads,
  ...approvalReads,
  ...registryReads,
  ...skillReads,
  ...importReads, ...versionReads,
  ...viewReads,
  { path: new RegExp(`^connections/${ID}/tools/([^/]+)$`), run: async (reg, [id, name]) => {
    const t = await reg.db.prepare('SELECT * FROM tools WHERE connection = ? AND name = ?').bind(id, decode(name)).first<ToolRow>()
    if (!t) throw new HttpError(404, 'not_found')
    return { name: t.name, hash: t.hash, state: state(t), definition: JSON.parse(t.definition), approved: t.approved === null || t.approved === t.definition ? null : JSON.parse(t.approved) }
  } },
]

function decode(v: string) {
  try { return decodeURIComponent(v) } catch { throw new HttpError(400, 'bad_request') }
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

async function input(reg: Registry, req: Request) {
  const b = await body(req, 1024 * 1024)
  const own = str(b.url) === SELF
  const url = own ? SELF : publicUrl(str(b.url))
  const name = str(b.name)
  const token = str(b.token)
  const place = str(b.place)
  if (!name || name.length > 60 || !url || /[?#]/.test(url) || !['none', 'bearer', 'oauth'].includes(b.auth as string) || typeof b.enabled !== 'boolean' || (own && b.auth !== 'none') || !PLACE.test(place)
    || (token && !/^[\x21-\x7e]{1,4096}$/.test(token)) || !(b.expires_at === null || (Number.isInteger(b.expires_at) && (b.expires_at as number) > 0))) throw new HttpError(400, 'invalid_input')
  const host = new URL(url).hostname
  if (!own && (forbiddenHost(host) || host === new URL(reg.env.ORBIT_ORIGIN!).hostname)) throw new HttpError(400, 'forbidden_server')
  const operations = b.operations === undefined ? null : checkOperations(b.operations, url)
  if (operations && own) throw new HttpError(400, 'invalid_input')
  const signIn = operations && b.auth === 'oauth' ? checkSignIn(b.sign_in) : null
  return { name, url, operations, signIn, auth: b.auth as Connection['auth'], token, place: b.auth === 'bearer' ? place : '', enabled: b.enabled, expires_at: b.auth !== 'bearer' ? null : (b.expires_at as number | null) }
}

const ok = () => json({ ok: true })
const saveApi = (reg: Registry, id: string, operations: Operation[], signIn: ApiSignIn | null) =>
  reg.db.prepare('INSERT OR REPLACE INTO apis (connection, operations, sign_in) VALUES (?,?,?)').bind(id, JSON.stringify(operations), signIn && JSON.stringify(signIn))

const writes: Write[] = [
  ...agentWrites,
  ...pairedWrites,
  ...approvalWrites,
  ...registryWrites,
  ...ruleWrites,
  ...skillWrites,
  ...importWrites, ...versionWrites,
  ...viewWrites(reader),
  ...configWrites,
  ...machineWrites(async (reg, id) => sync(reg, await one(reg, id)), MAX_CONNECTIONS),
  ...oauthWrites(async (reg, id) => sync(reg, await one(reg, id))),
  { method: 'POST', path: /^connections$/, own: true, run: async (reg, _, req) => {
    const i = await input(reg, req)
    if (i.auth === 'bearer' && !i.token) throw new HttpError(400, 'token_required')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM connections').first<{ n: number }>()
    if (n!.n >= MAX_CONNECTIONS) throw new HttpError(409, 'too_many_connections')
    const id = i.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '')
    if (!id) throw new HttpError(400, 'invalid_input')
    const s = i.auth === 'bearer' ? await seal(reg.env, id, i.url, i.token) : null
    const r = await reg.db.prepare('INSERT INTO connections (id, name, url, auth, place, kind, app, secret, nonce, key_id, expires_at, enabled, created_at, outside) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id, i.name, i.url, i.auth, i.place, i.operations ? 'api' : '', i.operations ? '' : appOf(i.url)?.id ?? '', s?.secret ?? null, s?.nonce ?? null, s?.key_id ?? null, i.expires_at, i.enabled ? 1 : 0, reg.now(), i.url === SELF ? 0 : 1).run()
    if (r.meta.changes !== 1) throw new HttpError(409, 'name_taken')
    if (i.operations) await saveApi(reg, id, i.operations, i.signIn).run()
    if (i.enabled) await sync(reg, await one(reg, id))
    return json({ ok: true, id })
  } },
  // The text of an API description. The browser reads it and the owner picks operations.
  { method: 'POST', path: /^spec$/, own: true, run: async (reg, _, req) => {
    const { url } = await body(req)
    if (typeof url !== 'string' || !reachable(url)) throw new HttpError(400, 'forbidden_server')
    return json({ text: await fetchSpec(reg, url) })
  } },
  { method: 'PUT', path: new RegExp(`^connections/${ID}$`), own: true, run: async (reg, [id], req) => {
    const old = await one(reg, id)
    // The computer says how a shared server is reached, and a sign-in belongs to one address, so only the name and switch can change here.
    if (old.url === SELF || machineOf(old.url) || old.auth === 'oauth') {
      const b = await body(req, 1024 * 1024)
      if (!str(b.name) || str(b.name).length > 60 || typeof b.enabled !== 'boolean') throw new HttpError(400, 'invalid_input')
      const picked = old.kind === 'api' && b.operations !== undefined ? saveApi(reg, id, checkOperations(b.operations, old.url), checkSignIn(b.sign_in)) : null
      await reg.db.batch([reg.db.prepare('UPDATE connections SET name = ?, enabled = ? WHERE id = ?').bind(str(b.name), b.enabled ? 1 : 0, id), ...(picked ? [picked] : [])])
      if (picked && b.enabled) await sync(reg, await one(reg, id))
      return ok()
    }
    const i = await input(reg, req)
    if (i.auth === 'oauth' || i.url === SELF || (i.operations && old.kind !== 'api')) throw new HttpError(400, 'invalid_input')
    let s: Partial<Sealed> | null = i.auth === 'bearer' ? old : null
    if (i.auth === 'bearer' && i.token) s = await seal(reg.env, id, i.url, i.token)
    // A saved token only ever goes to the host it was entered for.
    else if (i.auth === 'bearer' && (!old.secret || new URL(old.url).origin !== new URL(i.url).origin)) throw new HttpError(400, 'token_required')
    const moved = old.url !== i.url
    await reg.db.batch([
      reg.db.prepare('UPDATE connections SET name = ?, url = ?, auth = ?, place = ?, app = ?, secret = ?, nonce = ?, key_id = ?, expires_at = ?, enabled = ? WHERE id = ?')
        .bind(i.name, i.url, i.auth, i.place, old.kind ? '' : appOf(i.url)?.id ?? '', s?.secret ?? null, s?.nonce ?? null, s?.key_id ?? null, i.expires_at, i.enabled ? 1 : 0, id),
      ...(moved ? [startOver(reg, id)] : []),
      ...(i.operations ? [saveApi(reg, id, i.operations, null)] : []),
    ])
    if (i.enabled) await sync(reg, await one(reg, id))
    return ok()
  } },
  // Says whether only the owner writes what this server returns. That makes agents less careful, so it asks for the passkey.
  { method: 'PUT', path: new RegExp(`^connections/${ID}/outside$`), own: true, lock: 'tools.outside', fresh: true, run: async (reg, [id], req) => {
    const { outside } = await body(req)
    if (typeof outside !== 'boolean') throw new HttpError(400, 'invalid_input')
    await record(reg.db, reg.now(), 'owner', 'tools.outside', `${id}: ${outside ? 'text of others' : 'own text only'}`)
    const r = await reg.db.prepare('UPDATE connections SET outside = ? WHERE id = ?').bind(outside ? 1 : 0, id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  } },
  // Where the owner keeps the token of this account. Only a link: Orbit never reads Bitwarden.
  { method: 'PUT', path: new RegExp(`^connections/${ID}/vault$`), own: true, run: async (reg, [id], req) => {
    const text = str((await body(req)).url)
    const url = text && vaultLink(text)
    if (url === null) throw new HttpError(400, 'not_vault_link')
    const r = await reg.db.prepare('UPDATE connections SET vault_url = ? WHERE id = ?').bind(url, id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^connections/${ID}$`), own: true, run: async (reg, [id]) => {
    const c = await one(reg, id)
    await reg.db.batch([reg.db.prepare('DELETE FROM oauth_flows WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM tools WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM apis WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM views WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM t3_projects WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM approvals WHERE connection = ?').bind(id),
      // The copy of the notes goes with the server it came from.
      reg.db.prepare("DELETE FROM source_state WHERE source = 'context' AND EXISTS (SELECT 1 FROM context_source WHERE connection = ?)").bind(id),
      reg.db.prepare('DELETE FROM context_source WHERE connection = ?').bind(id),
      // A new server under the same name must not be visible to agents that could see this one.
      reg.db.prepare('UPDATE agents SET connections = (SELECT json_group_array(value) FROM json_each(connections) WHERE value <> ?1) WHERE EXISTS (SELECT 1 FROM json_each(connections) WHERE value = ?1)').bind(id), reg.db.prepare('DELETE FROM connections WHERE id = ?').bind(id)])
    if (c.auth === 'oauth') await revoke(reg, c)
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/sync$`), own: true, run: async (reg, [id]) => {
    const c = await one(reg, id)
    if (!c.enabled) throw new HttpError(409, 'connection_off')
    await sync(reg, c)
    return ok()
  } },
  // Rules name the hash that was on screen, so a definition that changed meanwhile is not approved unseen.
  { method: 'PUT', path: new RegExp(`^connections/${ID}/tools$`), own: true, run: async (reg, [id], req) => {
    const b = await body(req, 64 * 1024)
    const picked = b.tools as { name?: unknown; hash?: unknown }[]
    if (!Array.isArray(picked) || !picked.length || picked.length > 300 || picked.some((t) => typeof t?.name !== 'string' || typeof t.hash !== 'string')
      || !['allow', 'ask', 'block'].includes(b.policy as string) || !(b.dangerous === undefined || typeof b.dangerous === 'boolean')) throw new HttpError(400, 'invalid_input')
    const { url } = await one(reg, id)
    const { results } = await reg.db.prepare('SELECT name, hash, gone FROM tools WHERE connection = ?').bind(id).all<{ name: string; hash: string; gone: number }>()
    const known = new Map(results.map((r) => [r.name, r]))
    for (const t of picked) {
      const k = known.get(t.name as string)
      if (!k || k.gone) throw new HttpError(404, 'not_found')
      if (k.hash !== t.hash) throw new HttpError(409, 'tool_changed')
      if (b.policy !== 'block' && forbidden(k.name, url)) throw new HttpError(403, 'tool_forbidden')
    }
    await record(reg.db, reg.now(), 'owner', 'tools.rule', `${id}: ${b.policy}${b.dangerous === undefined ? '' : b.dangerous ? ', dangerous' : ', not dangerous'}: ${picked.map((t) => t.name).join(', ')}`.slice(0, 2000))
    const r = await reg.db.batch(picked.map((t) => reg.db.prepare('UPDATE tools SET policy = ?, approved = definition, dangerous = COALESCE(?, dangerous) WHERE connection = ? AND name = ? AND hash = ?')
      .bind(b.policy, b.dangerous === undefined ? null : b.dangerous ? 1 : 0, id, t.name, t.hash)))
    if (r.some((x) => x.meta.changes !== 1)) throw new HttpError(409, 'tool_changed')
    return ok()
  } },
]

async function attention(reg: Registry) {
  const now = reg.now()
  const [cs, changed, asked, broken] = await reg.db.batch<any>([
    reg.db.prepare('SELECT id, name, error, expires_at FROM connections WHERE enabled = 1'),
    reg.db.prepare("SELECT connection, COUNT(*) AS n FROM tools WHERE gone = 0 AND policy <> 'block' AND approved IS NOT NULL AND approved <> definition GROUP BY connection"),
    waiting(reg),
    reg.db.prepare("SELECT v.id, v.name, v.error FROM views v JOIN connections c ON c.id = v.connection WHERE v.every > 0 AND v.error <> '' AND c.enabled = 1 AND c.error = ''"),
  ])
  const review = new Map((changed.results as { connection: string; n: number }[]).map((r) => [r.connection, r.n]))
  const out: Item[] = (asked.results as { agent: string; name: string; n: number }[]).map((a) => ({ key: `tools:approval:${a.agent}`, module: 'tools', severity: 'warn', code: 'mcp_approval', params: { name: a.name, count: a.n } }))
  if (await reg.paused()) out.push({ key: 'tools:paused:all', module: 'tools', severity: 'warn', code: 'agents_paused', params: {} })
  for (const v of broken.results as { id: string; name: string; error: string }[]) out.push({ key: `tools:view:${v.id}`, module: 'tools', severity: 'warn', code: 'mcp_view', params: { name: v.name }, detail: v.error })
  for (const c of cs.results as Connection[]) {
    const item = (kind: string, severity: Item['severity'], code: string, params: Item['params'] = {}, detail?: string) => out.push({ key: `tools:${kind}:${c.id}`, module: 'tools', severity, code, params: { name: c.name, ...params }, detail })
    // Not signed in yet is the owner's own next step, not a fault.
    if (c.error === 'sign_in_again') item('sign_in', 'warn', 'mcp_sign_in')
    else if (c.error && c.error !== 'sign_in_needed') item('failed', 'warn', 'mcp_failed', {}, c.error)
    if (review.has(c.id)) item('review', 'warn', 'mcp_review', { count: review.get(c.id)! })
    if (c.expires_at !== null && c.expires_at - now < WARN_EXPIRY) item('expiry', c.expires_at <= now ? 'danger' : 'warn', c.expires_at <= now ? 'mcp_expired' : 'mcp_expiry', { count: Math.max(1, Math.ceil((c.expires_at - now) / DAY)) })
  }
  return out
}

/** For alerts. A server or view that was removed or switched off was not fixed. */
async function settled(reg: Registry, key: string): Promise<Settled> {
  const [, kind, id] = /^tools:([a-z_]+):(.+)$/.exec(key) ?? []
  if (kind === 'paused') return 'ok'
  const on = await reg.db.prepare(kind === 'view' ? 'SELECT 1 FROM views v JOIN connections c ON c.id = v.connection WHERE v.id = ? AND v.every > 0 AND c.enabled = 1' : 'SELECT 1 FROM connections WHERE id = ? AND enabled = 1').bind(id).first()
  return on ? 'ok' : 'gone'
}

/** Every service Orbit holds a connection to, and the computer it is reached through, if any. */
async function topologyPiece(reg: Registry): Promise<Piece> {
  const { results } = await reg.db.prepare('SELECT id, name, url, app, enabled, ok_at, checked_at, error FROM connections ORDER BY name').all<Pick<Connection, 'id' | 'name' | 'url' | 'app' | 'enabled' | 'ok_at' | 'checked_at' | 'error'>>()
  const nodes: NonNullable<Piece['nodes']> = []
  const edges: NonNullable<Piece['edges']> = []
  for (const c of results) {
    if (c.url === SELF) continue
    const id = `account:${c.id}`
    const mark = !c.enabled ? 'off' : c.error ? 'warn' : c.ok_at ? 'ok' : 'unknown'
    nodes.push({ id, kind: 'account', name: c.name, icon: c.app || undefined, mark, at: c.ok_at, href: '/tools' })
    edges.push({ from: 'module:tools', to: id, kind: 'depends' })
    const machine = machineOf(c.url)
    if (machine) edges.push({ from: id, to: `machine:${machine}`, kind: 'runs' })
  }
  return { nodes, edges }
}

export const tools: Module = { id: 'tools', category: 'agents', sources: (_: Env) => [connections, views], read: view, reads, writes, attention, settled, topology: topologyPiece }

/** Sample tools for local development, where no server is contacted. */
function demo(id: string) {
  const text: Record<string, string> = { list_boards: 'List boards', list_tasks: 'List tasks on a board, optionally by status', get_task: 'Get a task by id', create_task: 'Create a task', delete_task: 'Delete a task', get_telemetry: 'Run counts and durations', send_email: 'Send an email' }
  const tools = Object.entries(text).map(([name, description]): Found => {
    const definition = JSON.stringify({ ...(/^(list|get)_/.test(name) ? { annotations: { readOnlyHint: true } } : {}), description, inputSchema: { properties: { id: { type: 'string' } }, type: 'object' } })
    return { name, definition, hash: sha256(definition) }
  })
  return { protocol: '2026-07-28', server: `${id} (demo)`, tools }
}
