// Signing in to another service so that its MCP server accepts Orbit: the owner approves in
// the browser, Orbit keeps the tokens encrypted and renews them. Agents never see any of it.
import { appOf, reachable } from './catalogue.ts'
import type { Env } from './env.ts'
import type { Connection } from './modules/tools.ts'
import type { Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256, token as random } from './util.ts'
import { type Sealed, seal, unseal } from './vault.ts'

const TIMEOUT = 10_000
const MAX_BYTES = 256 * 1024
const FLOW_LASTS = 600
/** Renew a little early, so a token does not run out during a call. */
const EARLY = 60
const LOCK = 30

/** What a sign-in needs to know about the other side. None of it is secret. */
type Server = { issuer: string; authorize: string; token: string; register: string | null; revoke: string | null; says_iss: boolean; methods: string[]; document: boolean; resource: string; scope: string }
type Client = { id: string; secret: string | null; method: string }
type ClientRow = Partial<Sealed> & { issuer: string; client_id: string; method: string; source: 'auto' | 'manual'; redirect_uri: string; until: number | null }
type Tokens = { access: string; refresh: string | null }

const PRINTABLE = /^[\x21-\x7e]{1,8192}$/
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export const callbackUrl = (env: Env) => `${env.ORBIT_ORIGIN}/tools/callback`
const documentUrl = (env: Env) => `${env.ORBIT_ORIGIN}/oauth/client.json`

/** Orbit's public description. Some services read it instead of a registration. It holds no secret. */
export const clientDocument = (env: Env) => json({
  client_id: documentUrl(env), client_name: 'Orbit', client_uri: env.ORBIT_ORIGIN, redirect_uris: [callbackUrl(env)],
  grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'web',
})

/** Never follows a redirect and never reads an endless answer. Null when there is no JSON object. */
async function ask(reg: Registry, url: string, init: RequestInit = {}) {
  let res: Response
  try {
    res = await reg.deps.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), ...init, headers: { Accept: 'application/json', ...(init.headers as Record<string, string>) } })
  } catch {
    throw new HttpError(502, 'no_answer')
  }
  return { status: res.status, data: await body(res as unknown as Request, MAX_BYTES).catch(() => null) }
}

const wellKnown = async (reg: Registry, urls: (string | null)[]) => {
  for (const u of new Set(urls)) {
    const { status, data } = u ? await ask(reg, u) : { status: 0, data: null }
    if (status === 200 && data) return data
  }
  return null
}

/** What the server says when Orbit comes without a token. */
async function challenge(reg: Registry, url: string) {
  let header = ''
  try {
    const res = await reg.deps.fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'orbit', version: '1' } } }),
    })
    if (res.status === 401) header = res.headers.get('WWW-Authenticate') ?? ''
    await res.body?.cancel()
  } catch {
    throw new HttpError(502, 'no_answer')
  }
  const field = (name: string) => new RegExp(`(?:^|[\\s,])${name}="([^"]*)"`).exec(header)?.[1] ?? ''
  return { metadata: field('resource_metadata'), scope: field('scope') }
}

const slashless = (v: string) => v.replace(/\/$/, '')

/** Finds out where to sign in for an MCP server, as the 2026-07-28 protocol describes. */
export async function inspect(reg: Registry, url: string): Promise<Server> {
  const at = new URL(url)
  const path = slashless(at.pathname)
  const asked = await challenge(reg, url)
  const named = reachable(asked.metadata)
  const about = await wellKnown(reg, [
    named && new URL(named).origin === at.origin ? named : null,
    `${at.origin}/.well-known/oauth-protected-resource${path}`, `${at.origin}/.well-known/oauth-protected-resource`,
  ])
  let resource = slashless(url)
  if (about) {
    // Metadata about another resource would send a token to the wrong place.
    const r = reachable(about.resource)
    if (!r || new URL(r).origin !== at.origin || !`${path}/`.startsWith(`${slashless(new URL(r).pathname)}/`)) throw new HttpError(502, 'sign_in_unclear')
    resource = about.resource as string
  }
  // Older servers have no such document and sign in at their own address.
  const issuer = reachable(about ? strings(about.authorization_servers)[0] : at.origin)
  if (!issuer) throw new HttpError(502, 'sign_in_unclear')
  const i = new URL(issuer), sub = slashless(i.pathname)
  const meta = await wellKnown(reg, [`${i.origin}/.well-known/oauth-authorization-server${sub}`, `${i.origin}/.well-known/openid-configuration${sub}`, `${i.origin}${sub}/.well-known/openid-configuration`])
  const authorize = reachable(meta?.authorization_endpoint), token = reachable(meta?.token_endpoint)
  if (!meta || !authorize || !token || typeof meta.issuer !== 'string' || slashless(meta.issuer) !== slashless(issuer)) throw new HttpError(502, 'sign_in_unclear')
  // Without this a stolen code could be used by someone else.
  if (!strings(meta.code_challenge_methods_supported).includes('S256')) throw new HttpError(502, 'sign_in_unsafe')
  const app = appOf(url)
  const scopes = app?.scopes ?? (asked.scope ? asked.scope.split(/\s+/) : strings(about?.scopes_supported))
  if (!app?.scopes && strings(meta.scopes_supported).includes('offline_access')) scopes.push('offline_access')
  return {
    issuer: meta.issuer, authorize, token, register: reachable(meta.registration_endpoint), revoke: reachable(meta.revocation_endpoint), says_iss: meta.authorization_response_iss_parameter_supported === true,
    methods: Array.isArray(meta.token_endpoint_auth_methods_supported) ? strings(meta.token_endpoint_auth_methods_supported) : ['client_secret_basic'],
    document: meta.client_id_metadata_document_supported === true, resource, scope: [...new Set(scopes)].join(' '),
  }
}

export type ApiSignIn = { authorize: string; token: string; scope: string }

/** Checks the sign-in addresses that the owner entered for an API. */
export function checkSignIn(v: unknown): ApiSignIn {
  const s = (v ?? {}) as Record<string, unknown>
  const authorize = reachable(text(s.authorize)), token = reachable(text(s.token)), scope = text(s.scope).split(/[\s,]+/).filter(Boolean).join(' ')
  // RFC 6749, 3.3: the characters a scope may have.
  if (!authorize || !token || scope.length > 2000 || !/^[\x21\x23-\x5b\x5d-\x7e ]*$/.test(scope)) throw new HttpError(400, 'sign_in_addresses')
  return { authorize, token, scope }
}

/** An API does not say where to sign in, so the owner did. Its client is always the owner's own. */
async function serverOf(reg: Registry, c: Connection): Promise<Server> {
  if (c.kind !== 'api') return inspect(reg, c.url)
  const row = await reg.db.prepare('SELECT sign_in FROM apis WHERE connection = ?').bind(c.id).first<{ sign_in: string | null }>()
  const s = checkSignIn(JSON.parse(row?.sign_in ?? 'null'))
  // The token address stands for the service, because that is where the client secret goes.
  return { ...s, issuer: s.token, register: null, revoke: null, says_iss: false, methods: ['client_secret_basic'], document: false, resource: '' }
}

/** The service may name itself in its answer. For an API only its sign-in address is known. */
const sameService = (s: Server, iss: unknown) => iss === s.issuer || (!s.resource && URL.canParse(String(iss)) && new URL(String(iss)).origin === new URL(s.authorize).origin)

const vaultId = 'oauth-client'

async function saved(reg: Registry, issuer: string): Promise<Client | null> {
  const r = await reg.db.prepare('SELECT * FROM oauth_clients WHERE issuer = ?').bind(issuer).first<ClientRow>()
  if (!r || (r.source === 'auto' && (r.redirect_uri !== callbackUrl(reg.env) || (r.until !== null && r.until <= reg.now() + FLOW_LASTS)))) return null
  return { id: r.client_id, method: r.method, secret: r.secret ? await unseal(reg.env, vaultId, issuer, r as Sealed) : null }
}

async function save(reg: Registry, issuer: string, c: Client, source: ClientRow['source'], until: number | null = null) {
  const s = c.secret ? await seal(reg.env, vaultId, issuer, c.secret) : null
  await reg.db.prepare('INSERT OR REPLACE INTO oauth_clients (issuer, client_id, method, source, redirect_uri, secret, nonce, key_id, until, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(issuer, c.id, c.method, source, callbackUrl(reg.env), s?.secret ?? null, s?.nonce ?? null, s?.key_id ?? null, until, reg.now()).run()
  return c
}

const SECRET_METHODS = ['client_secret_post', 'client_secret_basic']

/** Orbit's identity at this service: the owner's, then the public description, then a registration. */
async function client(reg: Registry, s: Server): Promise<Client> {
  const known = await saved(reg, s.issuer)
  if (known) return known
  if (s.document && reg.env.ORBIT_OAUTH_DOCUMENT === '1') return { id: documentUrl(reg.env), secret: null, method: 'none' }
  if (!s.register) throw new HttpError(409, s.document ? 'document_needed' : 'client_needed')
  const method = ['none', ...SECRET_METHODS].find((m) => s.methods.includes(m))
  if (!method) throw new HttpError(409, 'client_needed')
  const { status, data } = await ask(reg, s.register, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Orbit', redirect_uris: [callbackUrl(reg.env)], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: method, application_type: 'web', ...(s.scope ? { scope: s.scope } : {}) }),
  })
  if (status >= 500) throw new HttpError(502, 'no_answer')
  const id = data?.client_id, secret = data?.client_secret
  if (status >= 300 || typeof id !== 'string' || !PRINTABLE.test(id)) throw new HttpError(409, 'client_refused')
  const given = typeof data!.token_endpoint_auth_method === 'string' ? data!.token_endpoint_auth_method : method
  if (given !== 'none' && (!SECRET_METHODS.includes(given) || typeof secret !== 'string' || !secret)) throw new HttpError(409, 'client_refused')
  const until = data!.client_secret_expires_at
  return save(reg, s.issuer, { id, method: given, secret: given === 'none' ? null : (secret as string) }, 'auto', Number.isInteger(until) && (until as number) > 0 ? (until as number) : null)
}

/** Asks for tokens. `gone` means the service said no for good, not that it could not be reached. */
async function exchange(reg: Registry, s: Server, c: Client, params: Record<string, string>): Promise<Tokens & { until: number | null } | 'gone'> {
  const form = new URLSearchParams({ ...params, ...(s.resource ? { resource: s.resource } : {}) })
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (c.method === 'client_secret_basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.id)}:${encodeURIComponent(c.secret ?? '')}`).toString('base64')}`
  else form.set('client_id', c.id)
  if (c.method === 'client_secret_post') form.set('client_secret', c.secret ?? '')
  const { status, data } = await ask(reg, s.token, { method: 'POST', headers, body: form.toString() })
  if (status === 429 || status >= 500 || (status >= 300 && status < 400)) throw new HttpError(502, 'no_answer')
  const access = data?.access_token, refresh = data?.refresh_token, lasts = Number(data?.expires_in)
  if (status !== 200 || typeof access !== 'string' || !PRINTABLE.test(access) || String(data!.token_type).toLowerCase() !== 'bearer') return 'gone'
  return { access, refresh: typeof refresh === 'string' && PRINTABLE.test(refresh) ? refresh : null, until: lasts > 0 ? reg.now() + Math.floor(lasts) : null }
}

const sealTokens = (reg: Registry, c: Pick<Connection, 'id' | 'url'>, t: Tokens) => seal(reg.env, c.id, c.url, JSON.stringify({ access: t.access, refresh: t.refresh }))
const openTokens = async (reg: Registry, c: Connection) => JSON.parse(await unseal(reg.env, c.id, c.url, c as Sealed)) as Tokens
const reread = (reg: Registry, id: string) => reg.db.prepare('SELECT * FROM connections WHERE id = ?').bind(id).first<Connection>()

/**
 * The access token of a signed-in account, renewed when it is about to run out. Many services
 * accept a refresh token only once, so one request renews and the others wait for its result.
 */
export async function accessToken(reg: Registry, first: Connection): Promise<string> {
  let c = first
  for (let turn = 0; turn < 12; turn++) {
    if (!c.secret || !c.oauth) throw new HttpError(409, 'sign_in_needed')
    const t = await openTokens(reg, c)
    if (c.token_until === null || c.token_until > reg.now() + EARLY) return t.access
    if (!t.refresh) throw new HttpError(409, 'sign_in_again')
    const mine = await reg.db.prepare('UPDATE connections SET refreshing_at = ?1 WHERE id = ?2 AND secret = ?3 AND refreshing_at <= ?1 - ?4').bind(reg.now(), c.id, c.secret, LOCK).run()
    if (mine.meta.changes === 1) return renew(reg, c, t)
    await new Promise((done) => setTimeout(done, 500))
    const next = await reread(reg, c.id)
    if (!next) throw new HttpError(404, 'not_found')
    c = next
  }
  throw new HttpError(502, 'no_answer')
}

async function renew(reg: Registry, c: Connection, t: Tokens) {
  const s = JSON.parse(c.oauth!) as Server
  let got: Awaited<ReturnType<typeof exchange>>
  try {
    const me = (await saved(reg, s.issuer)) ?? (s.document && reg.env.ORBIT_OAUTH_DOCUMENT === '1' ? { id: documentUrl(reg.env), secret: null, method: 'none' } : null)
    got = me ? await exchange(reg, s, me, { grant_type: 'refresh_token', refresh_token: t.refresh! }) : 'gone'
  } catch (e) {
    await reg.db.prepare('UPDATE connections SET refreshing_at = 0 WHERE id = ?').bind(c.id).run()
    throw e
  }
  if (got === 'gone') {
    // The refresh token is spent, so it is dropped instead of being tried every hour.
    const left = await sealTokens(reg, c, { access: t.access, refresh: null })
    await reg.db.prepare('UPDATE connections SET secret = ?, nonce = ?, key_id = ?, refreshing_at = 0 WHERE id = ? AND secret = ?').bind(left.secret, left.nonce, left.key_id, c.id, c.secret).run()
    throw new HttpError(409, 'sign_in_again')
  }
  const next = await sealTokens(reg, c, { access: got.access, refresh: got.refresh ?? t.refresh })
  // Nothing is written if the owner signed in again or out meanwhile.
  await reg.db.prepare('UPDATE connections SET secret = ?, nonce = ?, key_id = ?, token_until = ?, refreshing_at = 0 WHERE id = ? AND secret = ?').bind(next.secret, next.nonce, next.key_id, got.until, c.id, c.secret).run()
  return got.access
}

/** The server refused a token that should still work: the next use renews it first. */
export const refused = (reg: Registry, c: Connection) =>
  reg.db.prepare("UPDATE connections SET token_until = 0 WHERE id = ? AND auth = 'oauth' AND secret = ?").bind(c.id, c.secret ?? '').run()

const ID = '([a-z0-9][a-z0-9-]{0,39})'

async function account(reg: Registry, id: string) {
  const c = await reread(reg, id)
  if (!c || c.auth !== 'oauth') throw new HttpError(404, 'not_found')
  return c
}

export const oauthWrites = (sync: (reg: Registry, id: string) => Promise<void>): Write[] => [
  // Giving Orbit access to an account asks for the passkey, like adding an agent does.
  { method: 'POST', path: new RegExp(`^connections/${ID}/sign-in$`), own: true, lock: 'tools.sign_in', fresh: true, run: async (reg, [id], req) => {
    const b = await body(req, 8192)
    const c = await account(reg, id)
    const s = await serverOf(reg, c)
    const given = { id: text(b.client_id), secret: text(b.client_secret) }
    if (given.id) {
      if (!PRINTABLE.test(given.id) || (given.secret && !PRINTABLE.test(given.secret))) throw new HttpError(400, 'invalid_input')
      const method = given.secret ? SECRET_METHODS.find((m) => s.methods.includes(m)) : 'none'
      if (!method) throw new HttpError(409, 'client_refused')
      await save(reg, s.issuer, { id: given.id, secret: given.secret || null, method }, 'manual')
    }
    const me = await client(reg, s)
    const state = random(), verifier = random(48)
    const key = sha256(state)
    const v = await seal(reg.env, `flow:${key}`, c.url, verifier)
    await reg.db.batch([
      reg.db.prepare('DELETE FROM oauth_flows WHERE connection = ? OR created_at < ?').bind(id, reg.now() - FLOW_LASTS),
      reg.db.prepare('INSERT INTO oauth_flows (state, connection, data, secret, nonce, key_id, created_at) VALUES (?,?,?,?,?,?,?)').bind(key, id, JSON.stringify(s), v.secret, v.nonce, v.key_id, reg.now()),
    ])
    const to = new URL(s.authorize)
    const params: Record<string, string> = {
      ...appOf(c.url)?.params, response_type: 'code', client_id: me.id, redirect_uri: callbackUrl(reg.env), state, ...(s.resource ? { resource: s.resource } : {}),
      code_challenge: Buffer.from(sha256(verifier), 'hex').toString('base64url'), code_challenge_method: 'S256', ...(s.scope ? { scope: s.scope } : {}),
    }
    for (const [k, x] of Object.entries(params)) to.searchParams.set(k, x)
    return json({ url: to.href })
  } },
  // The browser comes back to a page of Orbit, which hands the answer over here.
  { method: 'POST', path: /^sign-in\/finish$/, own: true, run: async (reg, _, req) => {
    const b = await body(req, 16 * 1024)
    const key = sha256(text(b.state))
    const flow = await reg.db.prepare('DELETE FROM oauth_flows WHERE state = ? AND created_at >= ? RETURNING *').bind(key, reg.now() - FLOW_LASTS).first<Sealed & { connection: string; data: string }>()
    if (!flow) throw new HttpError(409, 'sign_in_expired')
    const c = await account(reg, flow.connection)
    const s = JSON.parse(flow.data) as Server
    // An answer from another service must not be sent to this one.
    if (b.iss !== undefined ? !sameService(s, b.iss) : s.says_iss) throw new HttpError(409, 'sign_in_unclear')
    const code = text(b.code)
    if (!code || code.length > 8192) throw new HttpError(409, 'sign_in_denied')
    const me = await client(reg, s)
    const got = await exchange(reg, s, me, { grant_type: 'authorization_code', code, redirect_uri: callbackUrl(reg.env), code_verifier: await unseal(reg.env, `flow:${key}`, c.url, flow) })
    if (got === 'gone') throw new HttpError(409, 'sign_in_failed')
    const t = await sealTokens(reg, c, got)
    await reg.db.batch([
      reg.db.prepare('UPDATE connections SET secret = ?, nonce = ?, key_id = ?, oauth = ?, token_until = ?, refreshing_at = 0 WHERE id = ?').bind(t.secret, t.nonce, t.key_id, flow.data, got.until, c.id),
      // It may be another account now, so nothing that was approved for the old one may run.
      reg.db.prepare('DELETE FROM approvals WHERE connection = ?').bind(c.id),
    ])
    await sync(reg, c.id)
    return json({ ok: true, id: c.id })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/sign-out$`), own: true, run: async (reg, [id]) => {
    const c = await account(reg, id)
    await reg.db.batch([
      reg.db.prepare("UPDATE connections SET secret = NULL, nonce = NULL, key_id = NULL, token_until = NULL, refreshing_at = 0, error = 'sign_in_needed' WHERE id = ?").bind(id),
      reg.db.prepare('DELETE FROM oauth_flows WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM approvals WHERE connection = ?').bind(id),
    ])
    return json({ ok: true, revoked: await revoke(reg, c) })
  } },
  { method: 'DELETE', path: /^clients$/, own: true, lock: 'tools.clients', fresh: true, run: async (reg, _, req) => {
    const r = await reg.db.prepare('DELETE FROM oauth_clients WHERE issuer = ?').bind(text((await body(req)).issuer)).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]

/** Tells the service as well. Orbit has already forgotten the tokens if this fails. */
export async function revoke(reg: Registry, c: Connection): Promise<boolean> {
  try {
    if (!c.secret || !c.oauth) return false
    const s = JSON.parse(c.oauth) as Server
    const t = await openTokens(reg, c), me = await saved(reg, s.issuer)
    if (!s.revoke || !me) return false
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
    const form = new URLSearchParams({ token: t.refresh ?? t.access })
    if (me.method === 'client_secret_basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(me.id)}:${encodeURIComponent(me.secret ?? '')}`).toString('base64')}`
    else form.set('client_id', me.id)
    if (me.method === 'client_secret_post') form.set('client_secret', me.secret ?? '')
    return (await ask(reg, s.revoke, { method: 'POST', headers, body: form.toString() })).status === 200
  } catch {
    return false
  }
}

export const listClients = async (reg: Registry) =>
  (await reg.db.prepare('SELECT issuer, client_id, source, created_at FROM oauth_clients ORDER BY issuer').all<{ issuer: string; client_id: string; source: 'auto' | 'manual'; created_at: number }>()).results
