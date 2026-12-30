// Terminals. The browser and the computer that runs ssh each hold a WebSocket to the same
// connection object, which only carries bytes between them. Nothing typed or shown is stored.
import { record } from './audit.ts'
import type { Env } from './env.ts'
import type { Registry, Write } from './registry.ts'
import { HttpError, json } from './util.ts'

export type TerminalOffer = { id: string; device: string }
export type TerminalTarget = TerminalOffer & { machine: string }

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const TICKET = 30_000
const MAX_OPEN = 2
const MAX_INPUT = 64 * 1024
/** How often a session looks whether it is still allowed. */
const CHECK = 10_000

type Attachment = { term: string; machine: string; target: string; at: number; seen: number; cols: number; rows: number; session: string }
type Ticket = { machine: string; target: string; expires: number }

export function terminalOffer(v: unknown): TerminalOffer[] | null {
  if (!Array.isArray(v) || v.length > 8) return null
  const out: TerminalOffer[] = []
  for (const t of v) {
    if (typeof t?.id !== 'string' || !NAME.test(t.id) || typeof t.device !== 'string' || !t.device || t.device.length > 100) return null
    out.push({ id: t.id, device: t.device })
  }
  return out
}

export async function terminalTargets(reg: Registry): Promise<TerminalTarget[]> {
  const { results } = await reg.db.prepare("SELECT id, terminals FROM machines WHERE enabled = 1 AND terminals <> ''").all<{ id: string; terminals: string }>()
  return results.flatMap((m) => (JSON.parse(m.terminals) as TerminalOffer[]).map((t) => ({ ...t, machine: m.id })))
}

export const termSocket = (ws: WebSocket) => (ws.deserializeAttachment() as { term?: string }).term !== undefined

/** The part of a connection object that serves terminals. */
export class Terminals {
  constructor(private state: DurableObjectState, private env: Env, private send: (m: Record<string, unknown>) => boolean) {}

  private sockets(id?: string) {
    return this.state.getWebSockets(id === undefined ? undefined : `term:${id}`).filter((ws) => termSocket(ws) && ws.readyState === 1)
  }

  async ticket(machine: string, target: string): Promise<string> {
    const ticket = crypto.randomUUID()
    await this.state.storage.put(`t:${ticket}`, { machine, target, expires: Date.now() + TICKET } satisfies Ticket)
    return ticket
  }

  /** Turns a ticket, which works once, into a session. */
  async attach(url: URL): Promise<Response> {
    const key = `t:${url.searchParams.get('ticket')}`
    const ticket = await this.state.storage.get<Ticket>(key)
    await this.state.storage.delete(key)
    if (!ticket || ticket.expires < Date.now()) return new Response('expired', { status: 401 })
    if (this.sockets().length >= MAX_OPEN) return new Response('too many', { status: 429 })
    const size = (name: string, def: number) => Math.min(500, Math.max(2, Number(url.searchParams.get(name)) || def))
    const { 0: theirs, 1: ours } = new WebSocketPair()
    const id = crypto.randomUUID()
    const a: Attachment = { term: id, machine: ticket.machine, target: ticket.target, at: Date.now(), seen: Date.now(), cols: size('cols', 80), rows: size('rows', 24), session: url.searchParams.get('session') ?? '' }
    this.state.acceptWebSocket(ours, [`term:${id}`])
    ours.serializeAttachment(a)
    if (!this.send({ type: 'term-open', id, target: a.target, cols: a.cols, rows: a.rows })) await this.end(ours, 'the computer is offline')
    return new Response(null, { status: 101, webSocket: theirs })
  }

  /** Keystrokes and size changes from the browser. */
  async browser(ws: WebSocket, data: string) {
    const a = ws.deserializeAttachment() as Attachment
    let m: { d?: unknown; r?: unknown }
    try { m = JSON.parse(data) } catch { return this.end(ws, 'closed') }
    if (Date.now() - a.seen > CHECK) {
      // A locked, ended or revoked sign-in ends the shell that it opened.
      const signed = await this.env.DB.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND last_seen_at > 0 AND expires_at > ?').bind(a.session, Math.floor(Date.now() / 1000)).first()
      if (!signed) return this.end(ws, 'signed out or locked')
      // Switching the module or the computer off ends a session that is already open.
      const on = await this.env.DB.prepare("SELECT 1 FROM machines WHERE id = ? AND enabled = 1 AND NOT EXISTS (SELECT 1 FROM modules WHERE id = 'devices' AND enabled = 0)").bind(a.machine).first()
      if (!on) return this.end(ws, 'switched off')
      ws.serializeAttachment({ ...a, seen: Date.now() })
    }
    if (typeof m.d === 'string' && m.d.length <= MAX_INPUT) this.send({ type: 'term-in', id: a.term, data: m.d })
    else if (Array.isArray(m.r) && m.r.every((n) => Number.isInteger(n) && n > 1 && n <= 500)) this.send({ type: 'term-size', id: a.term, cols: m.r[0], rows: m.r[1] })
  }

  /** Output, or the end, from the computer. */
  async computer(id: unknown, data: unknown, closed: boolean) {
    const ws = typeof id === 'string' ? this.sockets(id)[0] : undefined
    if (!ws) {
      if (!closed && typeof id === 'string') this.send({ type: 'term-close', id })
      return
    }
    if (closed) return this.end(ws, typeof data === 'string' ? data.slice(0, 200) : '')
    if (typeof data === 'string') ws.send(JSON.stringify({ d: data }))
  }

  async end(ws: WebSocket, why: string) {
    const a = ws.deserializeAttachment() as Attachment & { over?: boolean }
    if (a.over) return
    ws.serializeAttachment({ ...a, over: true })
    this.send({ type: 'term-close', id: a.term })
    try { ws.send(JSON.stringify({ x: why })) } catch { /* already gone */ }
    try { ws.close(1000, 'closed') } catch { /* already gone */ }
    // Who, where and for how long. Never what was typed.
    await record(this.env.DB, Math.floor(Date.now() / 1000), 'owner', 'terminal.closed', `${a.machine}/${a.target} ${Math.round((Date.now() - a.at) / 1000)}s`)
  }

  async endAll(why: string) {
    for (const ws of this.sockets()) await this.end(ws, why)
  }
}

const stub = (reg: Registry, machine: string) => reg.env.LINK?.get(reg.env.LINK.idFromName(machine))

export async function closeTerminals(reg: Registry) {
  const machines = new Set((await terminalTargets(reg)).map((t) => t.machine))
  await Promise.all([...machines].map((m) => stub(reg, m)?.fetch('https://link/term-end').then(() => {}, () => {})))
}

export const terminalWrites: Write[] = [
  { method: 'POST', path: /^terminal\/([^/]+)\/([^/]+)$/, lock: 'devices.terminal', confirm: true, run: async (reg, [machine, target]) => {
    if (!(await terminalTargets(reg)).some((t) => t.machine === machine && t.id === target)) throw new HttpError(404, 'not_found')
    const link = stub(reg, machine)
    if (!link) throw new HttpError(409, 'machine_offline')
    const res = await link.fetch('https://link/ticket', { method: 'POST', body: JSON.stringify({ machine, target }) })
    return json(await res.json())
  } },
  { method: 'DELETE', path: /^terminals$/, run: async (reg) => { await closeTerminals(reg); return json({ ok: true }) } },
]
