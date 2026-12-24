import { describe, expect, it } from 'vitest'
import { callTool, discover } from '../src/mcp.ts'

const URL_ = 'https://old.example.dev/sse'
/** A server that only has the first transport: one stream, and a second address for requests. */
function server(endpoint = '/messages?session=1') {
  const seen: { method: string; url: string; key?: string }[] = []
  let out: ReadableStreamDefaultController<Uint8Array>
  let closed = false
  const push = (event: string, data: string) => out.enqueue(new TextEncoder().encode(`event: ${event}\r\ndata: ${data}\r\n\r\n`))
  const fetcher = (async (url: string, init: RequestInit) => {
    seen.push({ method: init.method ?? 'GET', url, key: (init.headers as Record<string, string>).Authorization })
    if (!init.method) {
      init.signal!.addEventListener('abort', () => { closed = true })
      return new Response(new ReadableStream<Uint8Array>({ start(c) { out = c; push('endpoint', endpoint) } }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
    }
    if (url === URL_) return new Response('Method Not Allowed', { status: 405 })
    const { id, method } = JSON.parse(String(init.body))
    if (id === undefined) return new Response('Accepted', { status: 202 })
    push('ping', 'x')
    push('message', JSON.stringify({ jsonrpc: '2.0', id: 'server-1', method: 'ping' }))
    push('message', JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? { protocolVersion: '2024-11-05', serverInfo: { name: 'old', version: '1' } } : method === 'tools/list' ? { tools: [{ name: 'read', description: 'Read', inputSchema: {} }] } : { content: [{ type: 'text', text: 'hi' }] } }))
    return new Response('Accepted', { status: 202 })
  }) as unknown as typeof fetch
  return { seen, fetcher, closed: () => closed }
}

describe('servers with only the first transport', () => {
  it('reads and runs their tools, and closes the stream', async () => {
    const s = server()
    const found = await discover(URL_, 'key', s.fetcher)
    expect(found).toMatchObject({ protocol: 'sse 2024-11-05', server: 'old 1', tools: [{ name: 'read' }] })
    expect(s.closed()).toBe(true)
    const again = server()
    expect(await callTool({ url: URL_, token: 'key', protocol: found.protocol }, 'read', {}, {}, again.fetcher)).toEqual({ content: [{ type: 'text', text: 'hi' }] })
    expect(again.seen.map((r) => [r.method, r.url])).toEqual([['GET', URL_], ...Array(3).fill(['POST', 'https://old.example.dev/messages?session=1'])])
    expect(again.seen.every((r) => r.key === 'Bearer key')).toBe(true)
    expect(again.closed()).toBe(true)
  })

  it('never sends the key to another host', async () => {
    const s = server('https://evil.example.dev/messages')
    await expect(discover(URL_, 'key', s.fetcher)).rejects.toThrow('http_405')
    expect(s.seen.some((r) => r.url.includes('evil'))).toBe(false)
  })
})
