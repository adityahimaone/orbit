// Tells open pages that something changed, the moment it does. The message carries nothing:
// a page that hears it reads again with its own session. Sockets hibernate, so an open page
// costs nothing while nothing happens. Polling stays as the fallback.
import type { Env } from './env.ts'

const MAX_PAGES = 20

export class BoardHub {
  private state: DurableObjectState

  constructor(state: DurableObjectState) {
    this.state = state
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname === '/poke') {
      for (const ws of this.state.getWebSockets()) try { ws.send('changed') } catch { /* already gone */ }
      return Response.json({ ok: true })
    }
    const open = this.state.getWebSockets()
    for (const ws of open.slice(0, Math.max(0, open.length - MAX_PAGES + 1))) try { ws.close(4000, 'too many') } catch { /* already gone */ }
    const { 0: theirs, 1: ours } = new WebSocketPair()
    this.state.acceptWebSocket(ours)
    return new Response(null, { status: 101, webSocket: theirs })
  }

  // A page only listens.
  webSocketMessage(ws: WebSocket) { ws.close(1008, 'listen only') }
  webSocketClose() {}
  webSocketError() {}
}

/** There is one owner, so one hub. A page that misses this still polls. */
export async function poke(env: Env) {
  try {
    await env.BOARD?.get(env.BOARD.idFromName('owner')).fetch('https://board/poke', { method: 'POST' })
  } catch { /* the poll finds it */ }
}
