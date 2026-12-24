// A small MCP client for Streamable HTTP. It speaks the stateless 2026-07-28 protocol and
// falls back to the older one that starts with `initialize`. Errors are fixed codes, since
// text from the other server could contain the credential.
import { overSse } from './sse.ts'
import { sha256 } from './util.ts'

export const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'
/** Marks a server that only has the first transport, see sse.ts. */
const SSE = 'sse '
const TIMEOUT = 15_000
const CALL_TIMEOUT = 45_000
const MAX_BYTES = 1024 * 1024
const MAX_PAGES = 10
export const MAX_TOOLS = 300

/** `detail` is the server's own text. It is only for the agent that made the call, with the credential removed. */
export class McpError extends Error {
  detail = ''
  /** The server did not accept the token itself, as opposed to what was asked with it. */
  spent = false
}
/** The server answered, but not with a result. */
class Refused extends McpError {}

export type Definition = { title?: string; description: string; inputSchema: unknown; annotations?: Record<string, unknown> }
export type Found = { name: string; definition: string; hash: string }

/** Where the token goes: '' is the Authorization header, else 'header:Name' or 'query:name'. */
export const PLACE = /^$|^header:(?!(host|cookie|origin|accept|connection|content-.*|transfer-.*|mcp-.*|cf-.*)$)[a-z][\w-]{0,63}$|^query:[\w.-]{1,64}$/i

type Peer = { timeout?: number; url: string; token: string | null; place?: string; fetch: typeof fetch; version: string; session?: string; next: number }
type Reply = { id?: unknown; result?: Record<string, unknown>; error?: { code?: number; message?: unknown } }

const client = { name: 'orbit', version: '1' }

const safe = (v: string) => (/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(v) && !/^=\?base64\?.*\?=$/.test(v) ? v : `=?base64?${Buffer.from(v).toString('base64')}?=`)

export async function* text(res: Response) {
  const decoder = new TextDecoder()
  let size = 0
  for await (const c of res.body ?? []) {
    size += (c as Uint8Array).byteLength
    if (size > MAX_BYTES) throw new McpError('too_large')
    yield decoder.decode(c as Uint8Array, { stream: true })
  }
}

/** The answer to request `id`, from a JSON body or from an event stream. */
async function answer(res: Response, id: number): Promise<Reply | null> {
  const parse = (v: string) => { try { return JSON.parse(v) as Reply } catch { return null } }
  let buffer = ''
  if (!res.headers.get('Content-Type')?.includes('text/event-stream')) {
    for await (const part of text(res)) buffer += part
    return parse(buffer)
  }
  for await (const part of text(res)) {
    buffer = (buffer + part).replaceAll('\r\n', '\n')
    for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
      const data = buffer.slice(0, end).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
      const message = data && parse(data)
      // Leaving the loop closes the stream.
      if (message && message.id === id) return message
    }
  }
  return null
}

/** The address and headers that carry the token. */
function keyed({ url, token, place = '' }: Peer): { url: string; headers: Record<string, string> } {
  if (!token) return { url, headers: {} }
  const [kind, name] = place.split(':')
  if (kind === 'query') return { url: `${url}?${new URLSearchParams({ [name]: token })}`, headers: {} }
  return { url, headers: kind === 'header' ? { [name]: token } : { Authorization: `Bearer ${token}` } }
}

async function post(peer: Peer, method: string, params: Record<string, unknown>, o: { notification?: boolean; headers?: Record<string, string> } = {}) {
  const notification = !!o.notification
  const modern = peer.version === MODERN
  const id = peer.next++
  const key = keyed(peer)
  const headers: Record<string, string> = { ...key.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...o.headers }
  if (method !== 'initialize') headers['MCP-Protocol-Version'] = peer.version
  if (peer.session) headers['Mcp-Session-Id'] = peer.session
  if (modern) {
    headers['Mcp-Method'] = method
    if (typeof params.name === 'string') headers['Mcp-Name'] = safe(params.name)
    params = { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': client, 'io.modelcontextprotocol/clientCapabilities': {} } }
  }
  let res: Response
  try {
    // Never follow a redirect: it could lead the credential to another host.
    res = await peer.fetch(key.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(peer.timeout ?? TIMEOUT), headers, body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params }) })
  } catch (e) {
    throw e instanceof McpError ? e : new McpError('no_answer')
  }
  const stop = async (e: McpError) => { await res.body?.cancel().catch(() => {}); return e }
  if (res.status >= 300 && res.status < 400) throw await stop(new McpError('redirected'))
  if (res.status === 401 || res.status === 403) throw await stop(Object.assign(new McpError('unauthorized'), { spent: res.status === 401 }))
  if (res.status >= 500 || res.status === 429) throw await stop(new McpError(`http_${res.status}`))
  if (notification) { await res.body?.cancel(); return { res, result: {} } }
  let reply: Reply | null
  try {
    reply = await answer(res, id)
  } catch (e) {
    throw e instanceof McpError ? e : new McpError('no_answer')
  }
  if (!res.ok || !reply?.result || typeof reply.result !== 'object') {
    const e = new Refused(reply?.error ? 'refused' : res.ok ? 'not_mcp' : `http_${res.status}`)
    if (typeof reply?.error?.message === 'string') e.detail = reply.error.message.slice(0, 500)
    throw e
  }
  return { res, result: reply.result }
}

/** Keys in a fixed order, so that a server listing them differently is not a change. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable)
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, stable(x)]))
}

async function list(peer: Peer): Promise<Found[]> {
  const out = new Map<string, Found>()
  let cursor: unknown
  for (let page = 0; page < MAX_PAGES; page++) {
    const { result } = await post(peer, 'tools/list', cursor === undefined ? {} : { cursor })
    if (!Array.isArray(result.tools)) throw new McpError('not_mcp')
    for (const t of result.tools) {
      if (typeof t?.name !== 'string' || !/^[\w./:-]{1,128}$/.test(t.name)) continue
      if (peer.version === MODERN && !mirrored(t.inputSchema)) continue
      const d: Definition = { description: typeof t.description === 'string' ? t.description : '', inputSchema: t.inputSchema ?? {} }
      if (typeof t.title === 'string') d.title = t.title
      if (t.annotations && typeof t.annotations === 'object') d.annotations = t.annotations
      const definition = JSON.stringify(stable(d))
      if (definition.length > 64 * 1024) throw new McpError('too_large')
      out.set(t.name, { name: t.name, definition, hash: sha256(definition) })
    }
    if (out.size > MAX_TOOLS) throw new McpError('too_large')
    cursor = result.nextCursor
    if (typeof cursor !== 'string' || !cursor) return [...out.values()]
  }
  throw new McpError('too_large')
}

const label = (v: unknown) => {
  const i = v as { name?: unknown; version?: unknown } | undefined
  return typeof i?.name === 'string' ? `${i.name} ${typeof i.version === 'string' ? i.version : ''}`.trim().slice(0, 80) : ''
}

/** Runs `work` in a session of the older protocol and leaves none behind. */
async function withSession<T>(peer: Peer, work: (server: string) => Promise<T>): Promise<T> {
  const { res, result } = await post(peer, 'initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: client })
  if (typeof result.protocolVersion !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(result.protocolVersion)) throw new McpError('not_mcp')
  peer.version = result.protocolVersion
  const session = res.headers.get('Mcp-Session-Id')
  if (session) peer.session = session
  try {
    await post(peer, 'notifications/initialized', {}, { notification: true })
    return await work(label(result.serverInfo))
  } finally {
    if (session) {
      const key = keyed(peer)
      await peer.fetch(key.url, { method: 'DELETE', redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { ...key.headers, 'Mcp-Session-Id': session, 'MCP-Protocol-Version': peer.version } })
        .then((r) => r.body?.cancel(), () => {})
    }
  }
}

function old<T>(peer: Peer, timeout: number, work: (p: Peer) => Promise<T>) {
  const key = keyed(peer)
  return overSse({ ...key, fetch: peer.fetch, timeout }, (fetcher) => work({ ...peer, fetch: fetcher, version: LEGACY, session: undefined, next: 1 }))
}

/** Connects and reads every tool. */
export async function discover(url: string, token: string | null, fetcher: typeof fetch, place = ''): Promise<{ protocol: string; server: string; tools: Found[] }> {
  try {
    return { protocol: MODERN, server: '', tools: await list({ url, token, place, fetch: fetcher, version: MODERN, next: 1 }) }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
  }
  const peer: Peer = { url, token, place, fetch: fetcher, version: LEGACY, next: 1 }
  const read = (p: Peer) => withSession(p, async (server) => ({ protocol: p.version, server, tools: await list(p) }))
  try {
    return await read(peer)
  } catch (e) {
    // These answers to a POST say that the address may only take the older GET.
    if (!(e instanceof Refused) || !/^http_(400|404|405)$/.test(e.message)) throw e
    try {
      const found = await old(peer, TIMEOUT, read)
      return { ...found, protocol: SSE + found.protocol }
    } catch {
      throw e
    }
  }
}

type Mirrored = { path: string[]; header: string }

/** Parameters the server wants repeated as headers. Null when an annotation breaks the protocol's rules. */
export function mirrored(schema: unknown): Mirrored[] | null {
  const out: Mirrored[] = []
  const walk = (s: any, path: string[]) => {
    for (const [key, p] of Object.entries<any>(s?.properties && typeof s.properties === 'object' ? s.properties : {})) {
      const header = p?.['x-mcp-header']
      if (header !== undefined) out.push({ path: [...path, key], header: ['string', 'integer', 'boolean'].includes(p.type) ? header : '' })
      walk(p, [...path, key])
    }
  }
  walk(schema, [])
  const every = JSON.stringify(schema ?? null).split('"x-mcp-header":').length - 1
  const names = new Set(out.map((m) => String(m.header).toLowerCase()))
  return every === out.length && names.size === out.length && out.every((m) => typeof m.header === 'string' && /^[\w!#$%&'*+.^`|~-]+$/.test(m.header)) ? out : null
}

/** Runs one tool and returns the server's result as it is. */
export async function callTool(c: { url: string; token: string | null; place?: string; protocol: string }, name: string, args: Record<string, unknown>, schema: unknown, fetcher: typeof fetch) {
  const modern = c.protocol === MODERN
  const peer: Peer = { url: c.url, token: c.token, place: c.place, fetch: fetcher, version: modern ? MODERN : LEGACY, next: 1, timeout: CALL_TIMEOUT }
  const params = { name, arguments: args }
  const run = (p: Peer) => withSession(p, async () => (await post(p, 'tools/call', params)).result)
  if (c.protocol.startsWith(SSE)) return old(peer, CALL_TIMEOUT, run)
  if (!modern) return run(peer)
  const headers: Record<string, string> = {}
  for (const m of mirrored(schema) ?? []) {
    const v = m.path.reduce<any>((o, k) => (o && typeof o === 'object' ? o[k] : undefined), args)
    if (['string', 'number', 'boolean'].includes(typeof v)) headers[`Mcp-Param-${m.header}`] = safe(String(v))
  }
  const { result } = await post(peer, 'tools/call', params, { headers })
  // The server wants an answer from a person, which an agent can not give through Orbit.
  if (result.resultType === 'input_required') throw new McpError('input_required')
  return result
}
