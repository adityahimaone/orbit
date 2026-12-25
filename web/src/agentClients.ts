// The assistants a connection can be made for, and what each one needs to reach Orbit. The setup
// follows each maker's documentation (checked 2026-12-25). No snippet ever holds a token.

export const clientIds = ['claude-code', 'codex', 'opencode', 'antigravity', 'dsh', 'muse', 'claude', 'chatgpt', 'other'] as const
export type ClientId = (typeof clientIds)[number]

export type Client = {
  id: ClientId
  name: string
  /** `browser`: it has no place for our headers, so it signs in through Cloudflare Access. */
  way: 'token' | 'browser'
  /** `unproven`: the maker documents too little to promise it. `broken`: a known fault stops it. */
  state?: 'unproven' | 'broken'
  file?: string
}

export const clients: Client[] = [
  { id: 'claude-code', name: 'Claude Code', way: 'token' },
  { id: 'codex', name: 'Codex', way: 'token', file: '~/.codex/config.toml' },
  { id: 'opencode', name: 'OpenCode', way: 'token', file: '~/.config/opencode/opencode.json' },
  { id: 'antigravity', name: 'Antigravity (agy)', way: 'token', file: '~/.gemini/config/mcp_config.json' },
  { id: 'dsh', name: 'DeepSeek Harness', way: 'token' },
  { id: 'muse', name: 'Muse', way: 'token', state: 'unproven' },
  { id: 'claude', name: 'Claude', way: 'browser', state: 'broken' },
  { id: 'chatgpt', name: 'ChatGPT', way: 'browser', state: 'unproven' },
  { id: 'other', name: 'Other', way: 'token' },
]

export const clientOf = (id: string) => clients.find((c) => c.id === id) ?? clients[clients.length - 1]

export const VARIABLES = ['ORBIT_MCP_TOKEN', 'ORBIT_MCP_ACCESS_ID', 'ORBIT_MCP_ACCESS_SECRET'] as const
const HEADERS = ['Authorization', 'CF-Access-Client-Id', 'CF-Access-Client-Secret'] as const

export const mcpUrl = (origin: string, agent: string) => `${origin}/mcp/${agent}`

/** What to paste. `browser`: the agent signs in itself, so there are no headers. */
export function snippet(id: ClientId, url: string, browser: boolean): string {
  const [token, access, secret] = VARIABLES
  const json = (v: unknown) => JSON.stringify(v, null, 2)
  if (id === 'claude-code') {
    const add = `claude mcp add --transport http --scope user orbit ${url}`
    if (browser) return add
    // The variables stay as names: Claude Code fills them in, so no secret ends up in its settings file.
    return `${add} \\
  --header 'Authorization: Bearer \${${token}}' \\
  --header 'CF-Access-Client-Id: \${${access}}' \\
  --header 'CF-Access-Client-Secret: \${${secret}}'`
  }
  if (browser) return url
  if (id === 'codex') {
    return `[mcp_servers.orbit]
url = "${url}"
bearer_token_env_var = "${token}"
env_http_headers = { "${HEADERS[1]}" = "${access}", "${HEADERS[2]}" = "${secret}" }`
  }
  if (id === 'opencode') {
    return json({ mcp: { orbit: { type: 'remote', url, oauth: false, headers: { [HEADERS[0]]: `Bearer {env:${token}}`, [HEADERS[1]]: `{env:${access}}`, [HEADERS[2]]: `{env:${secret}}` } } } })
  }
  if (id === 'antigravity') {
    // Its documentation names no variables, so the values go in the file itself.
    return json({ mcpServers: { orbit: { serverUrl: url, headers: { [HEADERS[0]]: `Bearer <${token}>`, [HEADERS[1]]: `<${access}>`, [HEADERS[2]]: `<${secret}>` } } } })
  }
  if (id === 'dsh') {
    return `- id: mcp-orbit
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: orbit
    transport: streamable-http
    url: ${url}
    headers:
      ${HEADERS[0]}: !!js '\`Bearer \${process.env.${token}}\`'
      ${HEADERS[1]}: !!js 'process.env.${access}'
      ${HEADERS[2]}: !!js 'process.env.${secret}'`
  }
  return `${url}
${HEADERS[0]}: Bearer <${token}>
${HEADERS[1]}: <${access}>
${HEADERS[2]}: <${secret}>`
}

/** Words to hand to an agent so it adds Orbit itself. English, because it is read by the agent. */
export function agentPrompt(url: string, browser: boolean): string {
  const [token, access, secret] = VARIABLES
  const auth = browser
    ? 'It asks for OAuth: open the sign-in page it gives and wait for me to sign in.'
    : `Send these HTTP headers, taking the values from the environment variables of the same names, without printing them: "${HEADERS[0]}: Bearer $${token}", "${HEADERS[1]}: $${access}", "${HEADERS[2]}: $${secret}". If a variable is missing, stop and tell me which one.`
  return `Add an MCP server named "orbit" to your own settings. It uses Streamable HTTP at ${url}. ${auth} Then list its tools and tell me what you can see.`
}
