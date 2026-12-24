// The first MCP transport (2024-11-05), which some servers still have as their only one. The
// answers arrive on one open stream and requests go to a second address that the stream names.
// This turns it into a normal fetch, so that the client in mcp.ts does not have to know.
import { McpError, text } from './mcp.ts'

type Event = { event: string; data: string }

async function* events(res: Response): AsyncGenerator<Event> {
  let buffer = ''
  for await (const part of text(res)) {
    buffer = (buffer + part).replaceAll('\r\n', '\n')
    for (let end; (end = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(end + 2)) {
      const lines = buffer.slice(0, end).split('\n')
      const field = (name: string) => lines.filter((l) => l.startsWith(`${name}:`)).map((l) => l.slice(name.length + 1).replace(/^ /, '')).join('\n')
      yield { event: field('event') || 'message', data: field('data') }
    }
  }
}

/** Opens the stream, runs `work` with a fetch that answers from it, and closes it again. */
export async function overSse<T>(o: { url: string; headers: Record<string, string>; fetch: typeof fetch; timeout: number }, work: (fetcher: typeof fetch) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(o.timeout)])
  try {
    const res = await o.fetch(o.url, { redirect: 'manual', signal, headers: { ...o.headers, Accept: 'text/event-stream' } }).catch(() => { throw new McpError('no_answer') })
    if (res.status !== 200 || !res.headers.get('Content-Type')?.includes('text/event-stream')) {
      await res.body?.cancel().catch(() => {})
      throw new McpError('not_mcp')
    }
    const stream = events(res)
    const next = async () => {
      const e = await stream.next().catch((x) => { throw x instanceof McpError ? x : new McpError('no_answer') })
      if (e.done) throw new McpError('no_answer')
      return e.value
    }
    const first = await next()
    const target = first.event === 'endpoint' && URL.canParse(first.data, o.url) ? new URL(first.data, o.url) : null
    // The credential goes along, so the stream must not send it to another host.
    if (!target || target.origin !== new URL(o.url).origin) throw new McpError('not_mcp')
    // A key that belongs in the address belongs in this one too.
    for (const [k, v] of new URL(o.url).searchParams) if (!target.searchParams.has(k)) target.searchParams.set(k, v)

    return await work((async (_: string, init: RequestInit) => {
      const id = (JSON.parse(String(init.body)) as { id?: number }).id
      const sent = await o.fetch(target.href, { ...init, signal })
      // Without an id it is a notification. A refusal is for the caller to read.
      if (!sent.ok || id === undefined) return sent
      await sent.body?.cancel().catch(() => {})
      for (;;) {
        const { event, data } = await next()
        if (event !== 'message') continue
        let message: { id?: unknown; method?: unknown } | null = null
        try { message = JSON.parse(data) } catch { continue }
        if (message?.id === id && message.method === undefined) return Response.json(message)
      }
    }) as typeof fetch)
  } finally {
    stop.abort()
  }
}
