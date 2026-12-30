// Apps on a computer that runs Orbit Link (ezlink, see docs/ezlink.md). Such an app has no
// token: orbit-link signs each request with the key of the computer, and the agent row only
// says which tools the app of that computer may use.
import { serveAgent } from './hub.ts'
import type { Registry } from './registry.ts'
import { json, sha256 } from './util.ts'

const CLOCK = 5 * 60_000
const MAX_BODY = 256 * 1024

/** What a computer signs for one request, as internal/link/hub.go does. */
export const signed = (origin: string, time: string, nonce: string, app: string, text: string) => `orbit-hub-1\n${origin}\n${time}\n${nonce}\n${app}\n${sha256(text)}`

const no = (message: string, status = 401) => json({ jsonrpc: '2.0', id: null, error: { code: -32001, message } }, status)

/** POST /api/agent/hub: the same MCP server as /mcp/<agent>, for a signed request of a computer. */
export async function serveApp(reg: Registry, req: Request): Promise<Response> {
  const key = req.headers.get('Orbit-Key') ?? ''
  const time = req.headers.get('Orbit-Time') ?? ''
  const nonce = req.headers.get('Orbit-Nonce') ?? ''
  const app = req.headers.get('Orbit-App') ?? ''
  const signature = req.headers.get('Orbit-Signature') ?? ''
  if (!/^[\w-]{43}$/.test(key) || !/^\d{13}$/.test(time) || !/^[\w-]{22}$/.test(nonce) || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(app) || !/^[\w-]{86}$/.test(signature)) return no('Unauthorized')
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) return no('Send at most 256 KB', 413)
  const text = await req.text()
  if (text.length > MAX_BODY) return no('Send at most 256 KB', 413)
  const machine = await reg.db.prepare('SELECT id, name, enabled FROM machines WHERE public_key = ?').bind(key).first<{ id: string; name: string; enabled: number }>()
  if (!machine || Math.abs(Number(time) - reg.deps.now()) > CLOCK) return no('Unauthorized. Check that this computer is added in Orbit and that its clock is right.')
  const known = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), 'Ed25519', false, ['verify'])
  if (!(await crypto.subtle.verify('Ed25519', known, Buffer.from(signature, 'base64url'), Buffer.from(signed(reg.env.ORBIT_ORIGIN!, time, nonce, app, text))))) return no('Unauthorized')
  if (!machine.enabled) return no('This computer is switched off in Orbit', 403)
  const now = reg.now()
  const [, fresh] = await reg.db.batch([
    reg.db.prepare('DELETE FROM link_nonces WHERE at < ?').bind(now - 2 * (CLOCK / 1000)),
    reg.db.prepare('INSERT OR IGNORE INTO link_nonces VALUES (?,?)').bind(`${machine.id}:${nonce}`, now),
  ])
  if (fresh.meta.changes !== 1) return no('This request was used before')
  const link = await reg.db.prepare('SELECT agent, ok_at, error FROM app_links WHERE machine = ? AND app = ?').bind(machine.id, app).first<{ agent: string; ok_at: number; error: string }>()
  if (!link) return no(`${machine.name} has no connection for "${app}". In Orbit: MCP hub > Agents > Connect app.`, 403)

  const passed = new Request(req.url, { method: 'POST', headers: req.headers, body: text })
  const res = await serveAgent(reg, passed, link.agent, null, true)
  await outcome(reg, link, text, res.clone())
  return res
}

/** Keeps what the last real tool call said. Written only when that changes, or once a minute. */
async function outcome(reg: Registry, link: { agent: string; ok_at: number; error: string }, sent: string, res: Response) {
  let method = '', reply: { error?: unknown; result?: { isError?: boolean; content?: { text?: string }[] } } = {}
  try {
    method = JSON.parse(sent).method
    reply = await res.json()
  } catch { return }
  if (method !== 'tools/call') return
  const said = reply.result?.content?.[0]?.text ?? ''
  const error = reply.error ? 'refused' : reply.result?.isError ? 'tool_failed' : said.startsWith('{"status":"needs_approval"') ? 'tool_blocked' : ''
  const now = reg.now()
  if (error) await reg.db.prepare('UPDATE app_links SET error = ?, error_at = ? WHERE agent = ?').bind(error, now, link.agent).run()
  else if (link.error || now - link.ok_at >= 60) await reg.db.prepare("UPDATE app_links SET ok_at = ?, error = '' WHERE agent = ?").bind(now, link.agent).run()
}
