// Orbit Link, the Cloudflare half: one Durable Object per computer holds the connection that
// the computer opened. It passes a request down and an answer up, and decides nothing.
// The computer has the last word on what it runs: Orbit can name a server, never a command.
import type { Env } from './env.ts'

export type Call = { server: string; hash: string; method: string; params: Record<string, unknown>; ms: number }
export type Answer = { type: 'result'; result: Record<string, unknown> } | { type: 'error'; code: string; message?: string }
export type Offer = { name: string; kind: string; hash: string }

/** The computer sends "ping" every 25 seconds. Longer silence than this means it is gone. */
const SILENT = 70_000
const MAX_FRAME = 2 * 1024 * 1024
const MAX_OFFERS = 30
const REPLACED = 4000

const now = () => Date.now()

/** Rebuilds the list from known fields only. */
export function offers(v: unknown): Offer[] | null {
  if (!Array.isArray(v) || v.length > MAX_OFFERS) return null
  const out: Offer[] = []
  for (const o of v) {
    if (typeof o?.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.name) || !['command', 'http', 'socket'].includes(o.kind) || !/^[0-9a-f]{16}$/.test(o.hash) || out.some((x) => x.name === o.name)) return null
    out.push({ name: o.name, kind: o.kind, hash: o.hash })
  }
  return out
}

export class LinkHub {
  private state: DurableObjectState
  private env: Env
  private waiting = new Map<string, (a: Answer) => void>()

  constructor(state: DurableObjectState, env: Env) {
    this.state = state
    this.env = env
    // Answered by Cloudflare without waking this object.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private live(): WebSocket | undefined {
    return this.state.getWebSockets().find((ws) => {
      const heard = Math.max((ws.deserializeAttachment() as { at: number }).at, this.state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0)
      return ws.readyState === 1 && now() - heard < SILENT
    })
  }

  /** Only the Worker can reach this, after it checked who asks. */
  async fetch(req: Request): Promise<Response> {
    switch (new URL(req.url).pathname) {
      case '/connect': {
        this.drop(REPLACED, 'replaced')
        const { 0: theirs, 1: ours } = new WebSocketPair()
        this.state.acceptWebSocket(ours)
        ours.serializeAttachment({ machine: req.headers.get('Orbit-Machine'), at: now() })
        return new Response(null, { status: 101, webSocket: theirs })
      }
      case '/call': return Response.json(await this.call(await req.json<Call>()))
      case '/state': return Response.json({ online: !!this.live() })
      case '/close': this.drop(1000, 'closed'); return Response.json({ ok: true })
      default: return new Response(null, { status: 404 })
    }
  }

  private drop(code: number, reason: string) {
    for (const ws of this.state.getWebSockets()) try { ws.close(code, reason) } catch { /* already gone */ }
    this.lost()
  }

  /** The request was sent, so the tool may have run. That is not the same as offline. */
  private lost() {
    for (const done of this.waiting.values()) done({ type: 'error', code: 'link_lost' })
  }

  private async call({ ms, ...c }: Call): Promise<Answer> {
    const ws = this.live()
    if (!ws) return { type: 'error', code: 'machine_offline' }
    const id = crypto.randomUUID()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<Answer>((done) => {
        this.waiting.set(id, done)
        timer = setTimeout(() => done({ type: 'error', code: 'no_answer' }), ms)
        try { ws.send(JSON.stringify({ type: 'call', id, ms, ...c })) } catch { done({ type: 'error', code: 'machine_offline' }) }
      })
    } finally {
      clearTimeout(timer)
      this.waiting.delete(id)
    }
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > MAX_FRAME) return ws.close(1009, 'too large')
    let m: Record<string, any>
    try { m = JSON.parse(data) } catch { return ws.close(1007, 'not JSON') }
    if (m?.type === 'result' && m.result && typeof m.result === 'object') this.waiting.get(m.id)?.({ type: 'result', result: m.result })
    else if (m?.type === 'error') this.waiting.get(m.id)?.({ type: 'error', code: String(m.code), message: typeof m.message === 'string' ? m.message.slice(0, 500) : undefined })
    else if (m?.type === 'hello') await this.hello(ws, m)
  }

  private async hello(ws: WebSocket, m: Record<string, unknown>) {
    const list = offers(m.servers)
    if (!list) return ws.close(1008, 'bad hello')
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    await db.batch([
      db.prepare('UPDATE machines SET offers = ?, version = ?, seen_at = ? WHERE id = ?').bind(JSON.stringify(list), String(m.version ?? '').slice(0, 40), Math.floor(now() / 1000), machine),
      // Whatever was wrong may be fixed now, so the next run checks these servers again.
      db.prepare('UPDATE connections SET checked_at = 0 WHERE url LIKE ?').bind(`link://${machine}/%`),
      changed(db),
    ])
  }

  async webSocketClose(ws: WebSocket) {
    if (this.live()) return // the old connection of a computer that is already back
    this.lost()
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    await db.batch([db.prepare('UPDATE machines SET seen_at = ? WHERE id = ?').bind(Math.floor(now() / 1000), machine), changed(db)])
  }

  webSocketError(ws: WebSocket) { return this.webSocketClose(ws) }
}

/** Tells open pages to read again, as Registry.changed does. */
const changed = (db: D1Database) => db.prepare("INSERT INTO meta VALUES ('rev', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1")
