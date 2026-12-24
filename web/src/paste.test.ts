import { describe, expect, it } from 'vitest'
import { linkEntry, read } from './paste'

describe('pasting a server', () => {
  it('reads an address, and takes a key out of it', () => {
    expect(read(' https://mcp.linear.app/mcp ')).toEqual([{ name: 'linear', url: 'https://mcp.linear.app/mcp', token: '', place: '' }])
    expect(read('https://mcp.tavily.com/mcp/?tavilyApiKey=tvly-1')).toEqual([{ name: 'tavily', url: 'https://mcp.tavily.com/mcp/', token: 'tvly-1', place: 'query:tavilyApiKey' }])
    expect(read('https://mcp.tavily.com/mcp/?tavilyApiKey=<your-key>')).toMatchObject([{ token: '', place: 'query:tavilyApiKey' }])
    expect(read('mcp.linear.app/mcp')).toMatchObject([{ url: 'https://mcp.linear.app/mcp' }])
  })

  it('reads what claude mcp add would add', () => {
    expect(read('claude mcp add --transport http --scope user stripe https://mcp.stripe.com --header "Authorization: Bearer sk_1"')).toEqual([{ name: 'stripe', url: 'https://mcp.stripe.com/', token: 'sk_1', place: '' }])
    expect(read('$ claude mcp add ctx https://mcp.context7.com/mcp \\\n  -H "CONTEXT7_API_KEY: abc"')).toMatchObject([{ name: 'ctx', token: 'abc', place: 'header:CONTEXT7_API_KEY' }])
    expect(read('claude mcp add airtable --env AIRTABLE_API_KEY=secret -- npx -y airtable-mcp-server@1.2.3')).toEqual([{ name: 'airtable', command: ['npx', '-y', 'airtable-mcp-server@1.2.3'], secrets: ['AIRTABLE_API_KEY'] }])
  })

  it('reads a command, and an address behind mcp-remote', () => {
    expect(read('KEY=1 npx -y @scope/files-mcp@1.0.0 "/my notes"')).toEqual([{ name: 'files-mcp', command: ['npx', '-y', '@scope/files-mcp@1.0.0', '/my notes'], secrets: ['KEY'] }])
    expect(read('npx -y mcp-remote@latest https://mcp.sentry.dev/mcp')).toMatchObject([{ name: 'sentry', url: 'https://mcp.sentry.dev/mcp' }])
  })

  it('reads the settings of other agents, whole or in part', () => {
    const block = { mcpServers: { Docs: { type: 'http', url: 'https://docs.example.dev/mcp', headers: { 'X-Api-Key': 'k' } }, fs: { command: 'npx', args: ['fs@1.0.0'], env: { TOKEN: 'secret' } }, bad: 3 } }
    const want = [{ name: 'Docs', url: 'https://docs.example.dev/mcp', token: 'k', place: 'header:X-Api-Key' }, { name: 'fs', command: ['npx', 'fs@1.0.0'], secrets: ['TOKEN'] }]
    expect(read(JSON.stringify(block))).toEqual(want)
    expect(read(`"mcpServers": ${JSON.stringify(block.mcpServers)},`)).toEqual(want)
    expect(read(JSON.stringify({ mcp: { fs: { type: 'local', command: ['node', '/srv/server.js'], environment: {} } } }))).toEqual([{ name: 'fs', command: ['node', '/srv/server.js'], secrets: [] }])
  })

  it('sends private addresses to a computer, and never writes a value into its file', () => {
    const [local] = read('{"notes":{"url":"http://100.100.1.2:8080/mcp","headers":{"Authorization":"Bearer hidden"}}}')
    expect(JSON.parse(linkEntry(local as never))).toEqual({ name: 'notes', url: 'http://100.100.1.2:8080/mcp', bearer: 'TOKEN', tools: ['*'] })
    expect(read('http://localhost:3000/mcp')).toMatchObject([{ url: 'http://localhost:3000/mcp', secrets: [] }])
  })

  it('says nothing about other text', () => {
    for (const x of ['', 'hello', '{', '[]', '{"a":1}', 'ftp://x.dev/mcp']) expect(read(x), x).toEqual([])
  })
})
