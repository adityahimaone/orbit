// A small MCP client for Streamable HTTP. It speaks the stateless 2026-07-28 protocol and
// falls back to the older one that starts with `initialize`. Errors are fixed codes: text
// from the other server is never repeated, since it could contain the credential.
import { sha256 } from './util.ts'

export const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'
const TIMEOUT = 15_000
const MAX_BYTES = 1024 * 1024
const MAX_PAGES = 10
export const MAX_TOOLS = 300

export class McpError extends Error {}
/** The server answered, but not with a result. */
class Refused extends McpError {}

export type Definition = { title?: string; description: string; inputSchema: unknown; annotations?: Record<string, unknown> }
export type Found = { name: string; definition: string; hash: string }

type Peer = { url: string; token: string | null; fetch: typeof fetch; version: string; session?: string; next: number }
type Reply = { id?: unknown; result?: Record<string, unknown>; error?: { code?: number } }

const client = { name: 'orbit', version: '1' }

const safe = (v: string) => (/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(v) && !/^=\?base64\?.*\?=$/.test(v) ? v : `=?base64?${Buffer.from(v).toString('base64')}?=`)

async function* text(res: Response) {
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

async function post(peer: Peer, method: string, params: Record<string, unknown>, notification = false) {
  const modern = peer.version === MODERN
  const id = peer.next++
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  if (peer.token) headers.Authorization = `Bearer ${peer.token}`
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
    res = await peer.fetch(peer.url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers, body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, params }) })
  } catch {
    throw new McpError('no_answer')
  }
  const stop = async (e: McpError) => { await res.body?.cancel().catch(() => {}); return e }
  if (res.status >= 300 && res.status < 400) throw await stop(new McpError('redirected'))
  if (res.status === 401 || res.status === 403) throw await stop(new McpError('unauthorized'))
  if (res.status >= 500 || res.status === 429) throw await stop(new McpError(`http_${res.status}`))
  if (notification) { await res.body?.cancel(); return { res, result: {} } }
  let reply: Reply | null
  try {
    reply = await answer(res, id)
  } catch (e) {
    throw e instanceof McpError ? e : new McpError('no_answer')
  }
  if (!res.ok || !reply?.result || typeof reply.result !== 'object') throw new Refused(res.ok || reply?.error ? 'not_mcp' : `http_${res.status}`)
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

/** Connects, reads every tool, and leaves no session behind. */
export async function discover(url: string, token: string | null, fetcher: typeof fetch): Promise<{ protocol: string; server: string; tools: Found[] }> {
  try {
    return { protocol: MODERN, server: '', tools: await list({ url, token, fetch: fetcher, version: MODERN, next: 1 }) }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
  }
  const peer: Peer = { url, token, fetch: fetcher, version: LEGACY, next: 1 }
  const { res, result } = await post(peer, 'initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: client })
  if (typeof result.protocolVersion !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(result.protocolVersion)) throw new McpError('not_mcp')
  peer.version = result.protocolVersion
  const session = res.headers.get('Mcp-Session-Id')
  if (session) peer.session = session
  try {
    await post(peer, 'notifications/initialized', {}, true)
    return { protocol: peer.version, server: label(result.serverInfo), tools: await list(peer) }
  } finally {
    if (session) {
      await fetcher(url, { method: 'DELETE', redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'Mcp-Session-Id': session, 'MCP-Protocol-Version': peer.version, ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
        .then((r) => r.body?.cancel(), () => {})
    }
  }
}
