import { afterEach, beforeEach, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>
let access: string, token: string
const ran: string[] = []
beforeEach(async () => {
  ran.length = 0
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  h.outbound.handler = (_, init) => {
    const rpc = JSON.parse(String(init!.body))
    if (rpc.method === 'tools/call') ran.push(rpc.params.name)
    return Response.json({ jsonrpc: '2.0', id: rpc.id, result: rpc.method === 'tools/list' ? { tools: [{ name: 'read', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'write', inputSchema: { type: 'object' } }] } : { content: [] } })
  }
  for (const name of ['web', 'board']) expect((await h.call('POST', `${M}/connections`, { name, url: `https://${name}.example.dev/mcp`, auth: 'none', token: '', expires_at: null, enabled: true })).status).toBe(200)
  await h.call('PUT', `${M}/connections/board/outside`, { outside: false })
  await h.call('POST', `${M}/rules`, { pattern: '*/*', policy: 'allow' })
  token = (await h.call('POST', `${M}/agents`, { name: 'Claude', connections: ['web', 'board'], enabled: true, cautious: true, expires_at: null })).data.token
})
afterEach(async () => { await h.close() })

const use = async (name: string, args: object) => {
  const r = await h.call('POST', '/mcp/claude', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25' })
  const text = r.data.result.content[0]?.text
  return text ? JSON.parse(text) : 'ran'
}
const call = (tool: string) => use('call', { tool })

it('asks before a change after the agent read text of others, for half an hour', async () => {
  expect(await call('board/read')).toBe('ran')
  expect(await call('board/write')).toBe('ran')
  expect(await call('web/read')).toBe('ran')
  const asked = await call('board/write')
  expect(asked.status).toBe('needs_approval')
  expect(await call('board/read')).toBe('ran')
  expect((await h.call('GET', `${M}/approvals`)).data.approvals[0]).toMatchObject({ tool: 'write', caution: true })
  await h.call('POST', `${M}/approvals/${asked.approval}/approve`)
  expect(await use('resume', { approval: asked.approval })).toBe('ran')
  h.advance(31 * 60)
  expect(await call('board/write')).toBe('ran')
  expect(ran).toEqual(['read', 'write', 'read', 'read', 'write', 'write'])
})

it('changes nothing for an agent without it', async () => {
  await h.call('PUT', `${M}/agents/claude`, { name: 'Claude', connections: ['web', 'board'], enabled: true, cautious: false, expires_at: null })
  await call('web/read')
  expect(await call('board/write')).toBe('ran')
})
