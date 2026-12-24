// Reads what people copy from an MCP server's documentation or from another agent's settings:
// an address, a command, or a JSON block. Nothing leaves the browser here.

/** A server that Orbit can reach by itself, with the key that stood next to it. */
export type Remote = { name: string; url: string; token: string; place: string }
/** A server that runs on a computer, as an entry for its link.json. Only names of variables are kept, never values. */
export type Local = { name: string; command?: string[]; url?: string; secrets: string[] }
export type Pasted = Remote | Local
export const isRemote = (p: Pasted): p is Remote => 'place' in p

export const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '')

const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[789]\d|1[01]\d|12[0-7])\.|\[)|\.(ts\.net|local|internal)$/

function named(url: URL) {
  const parts = url.hostname.split('.').filter((p) => !['mcp', 'www', 'api'].includes(p))
  return (parts.length > 1 ? parts.at(-2) : parts[0]) ?? url.hostname
}

/** A key that is written as a placeholder, such as ${KEY} or <token>, is not a key. */
const real = (v: string) => (/^[\x21-\x7e]+$/.test(v) && !/[<>{}$]|your|xxx/i.test(v) ? v : '')

function address(raw: string, name = '', headers: Record<string, unknown> = {}): Pasted | null {
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if (!/^https?:$/.test(url.protocol)) return null
  const id = name || named(url)
  let token = '', place = ''
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v !== 'string' || /^(accept|content-type|user-agent)$/i.test(k)) continue
    const bearer = /^authorization$/i.test(k) && /^bearer\s+(.*)$/i.exec(v)
    token = real(bearer ? bearer[1] : v)
    place = bearer ? '' : `header:${k}`
    break
  }
  const [query] = [...url.searchParams]
  if (query && !token) { token = real(query[1]); place = `query:${query[0]}` }
  url.search = ''
  url.hash = ''
  if (url.protocol === 'http:' || PRIVATE.test(url.hostname)) return { name: slug(id), url: url.href, secrets: token ? ['TOKEN'] : [] }
  return { name: id.slice(0, 60), url: url.href, token, place }
}

/** Splits a command the way a shell does, for the quotes that documentation uses. */
function words(line: string) {
  return [...line.replace(/\\\r?\n/g, ' ').matchAll(/(?:"((?:\\.|[^"\\])*)"|'([^']*)'|[^\s"']+)+/g)].map(([w]) =>
    w.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_, d, s) => (d === undefined ? s : d.replace(/\\(.)/g, '$1'))))
}

function command(argv: string[], name = '', env: string[] = []): Pasted | null {
  const secrets = [...env]
  while (/^[A-Za-z_]\w*=/.test(argv[0] ?? '')) secrets.push(argv.shift()!.split('=')[0])
  if (!argv.length) return null
  // mcp-remote only carries an address to agents that can not use one. Orbit can.
  const at = argv.findIndex((a) => /^mcp-remote(@|$)/.test(a))
  const url = at >= 0 ? argv.slice(at + 1).find((a) => /^https?:/.test(a)) : undefined
  if (url) return address(url, name, Object.fromEntries(argv.flatMap((a, i) => (a === '--header' && argv[i + 1]?.includes(':') ? [header(argv[i + 1])] : []))))
  const pkg = argv.slice(1).find((a) => !a.startsWith('-') && !['exec', 'dlx', 'x', 'run', 'tool'].includes(a)) ?? argv[0]
  const id = name || pkg.replace(/(.)@[^/]*$/, '$1').split('/').at(-1)!.replace(/\.\w+$/, '')
  return { name: slug(id) || 'server', command: argv, secrets: [...new Set(secrets)] }
}

const header = (v: string): [string, string] => [v.slice(0, v.indexOf(':')).trim(), v.slice(v.indexOf(':') + 1).trim()]

/** `claude mcp add` and look-alikes. */
function adding(argv: string[]): Pasted | null {
  const rest: string[] = [], headers: [string, string][] = [], env: string[] = []
  let own: string[] | null = null
  for (let i = argv.indexOf('add') + 1; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') { own = argv.slice(i + 1); break }
    if (a === '--header' || a === '-H') { if (argv[++i]?.includes(':')) headers.push(header(argv[i])) }
    else if (a === '--env' || a === '-e') env.push((argv[++i] ?? '').split('=')[0])
    else if (['--transport', '-t', '--scope', '-s'].includes(a)) i++
    else if (a === '--url') rest.push(argv[++i] ?? '')
    else if (!a.startsWith('-') || rest.length > 1) rest.push(a)
  }
  const [name, ...more] = rest
  if (own) return command(own, name, env)
  return /^https?:/.test(more[0] ?? '') ? address(more[0], name, Object.fromEntries(headers)) : command(more, name, env)
}

const record = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

function entry(name: string, e: unknown): Pasted | null {
  if (!record(e)) return null
  const url = e.url ?? e.httpUrl ?? e.serverUrl
  if (typeof url === 'string') return address(url, name, record(e.headers) ? e.headers : record(e.http_headers) ? e.http_headers : {})
  const argv = [e.command, e.args].flat().filter((a): a is string => typeof a === 'string')
  return command(argv, name, Object.keys(record(e.env) ? e.env : record(e.environment) ? e.environment : {}))
}

function settings(text: string): Pasted[] {
  // People often copy the inside of the block without its outer braces.
  let v: unknown
  try { v = JSON.parse(text) } catch { try { v = JSON.parse(`{${text.replace(/,\s*$/, '')}}`) } catch { return [] } }
  if (!record(v)) return []
  const inner = v.mcpServers ?? v.mcp_servers ?? v.servers ?? v.context_servers ?? v.mcp?.servers ?? v.mcp ?? v
  if (record(inner) && (typeof inner.command === 'string' || typeof inner.url === 'string')) return [entry('', inner)].filter((p) => p !== null)
  return record(inner) ? Object.entries(inner).map(([name, e]) => entry(name, e)).filter((p) => p !== null) : []
}

export function read(raw: string): Pasted[] {
  const text = raw.trim().replace(/^```\w*\s*|\s*```$/g, '').replace(/^\$\s+/, '')
  if (!text) return []
  if (/^["{]/.test(text)) return settings(text)
  const argv = words(text)
  const one = argv.length === 1 && !/^https?:/.test(argv[0]) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(argv[0]) ? address(`https://${argv[0]}`)
    : /^https?:/.test(argv[0]) ? address(argv[0]) : argv.includes('mcp') && argv.includes('add') ? adding(argv) : argv.length > 1 ? command(argv) : null
  return one ? [one] : []
}

/** The entry for link.json on the computer that has the server. */
export const linkEntry = (l: Local) => JSON.stringify({ name: l.name, ...(l.command ? { command: l.command } : { url: l.url }), ...(l.secrets.length ? (l.command ? { secrets: l.secrets } : { bearer: l.secrets[0] }) : {}), tools: ['*'] }, null, 2)
