import { afterEach, describe, expect, it } from 'vitest'
import { dueDate, facts, mask, matches, sort } from '../src/mail-rules.ts'
import { MODERN } from '../src/mcp.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1'
const letter = (subject: string, from = 'a@example.com', labels: string[] = []) => ({ from, subject, snippet: '', labels })

describe('sorting without a model', () => {
  it('uses the owner rules first, then built-in ones, else nothing', () => {
    expect(sort(letter('Security alert', 'x <no-reply@accounts.google.com>'), [])).toMatchObject({ category: 'security', level: 'urgent' })
    expect(sort(letter('Run failed: deploy', 'GitHub <notifications@github.com>'), [])).toMatchObject({ category: 'dev', level: 'important' })
    expect(sort(letter('Tagihan jatuh tempo'), [])).toMatchObject({ category: 'money', level: 'important' })
    expect(sort(letter('50% off', 'a@shop.example', ['CATEGORY_PROMOTIONS']), [])).toMatchObject({ level: 'low' })
    expect(sort(letter('Hello there'), [])).toBeNull()
    expect(sort(letter('Security alert', 'boss@corp.example'), [{ id: 3, field: 'domain', op: 'is', value: 'corp.example', category: 'personal', level: 'normal' }])).toMatchObject({ reason: 'rule:3', level: 'normal' })
  })

  it('does not take a look-alike domain for the real one', () => {
    const r = { field: 'domain' as const, op: 'is' as const, value: 'github.com' }
    expect(matches(r, { from: 'a@mail.github.com', subject: '' })).toBe(true)
    expect(matches(r, { from: 'a@notgithub.com', subject: '' })).toBe(false)
    expect(matches(r, { from: 'a@github.com.evil.example', subject: '' })).toBe(false)
  })

  it('masks codes and links, and reads amounts and dates', () => {
    expect(mask('Your verification code is 482913, or open https://x.example/reset?t=abc123')).toBe('Your verification code is [code], or open [link x.example]')
    expect(mask('Invoice 2026 for 375000')).toBe('Invoice 2026 for 375000')
    expect(facts('Tagihan Rp 375.000 jatuh tempo 28 Desember 2026')).toEqual(['Rp 375.000', '28 Desember 2026'])
    const now = Date.parse('2026-12-25T00:00:00Z') / 1000
    expect(dueDate('due 28 Des', now)).toBe('2026-12-28')
    expect(dueDate('due 3 Jan', now)).toBe('2027-01-03')
    expect(dueDate('due 15 May 2027', now)).toBe('2027-05-15')
    expect(dueDate('nothing here', now)).toBeUndefined()
  })
})

type Msg = { id: string; sender: string; subject: string; snippet: string; labelIds?: string[] }

/** A hub with two Gmail connections whose two reading tools are approved, and a fake Google. */
async function start(mails: Msg[]) {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32), ORBIT_JEV_KEY: 'jev-key' })
  await h.signIn()
  const now = Math.floor(h.clock.now / 1000)
  for (const id of ['home', 'office']) {
    await h.db.prepare("INSERT INTO connections (id, name, url, protocol, created_at, app, checked_at) VALUES (?,?,?,?,?,'gmail',?)").bind(id, `Gmail ${id}`, GMAIL, MODERN, now, now).run()
    for (const name of ['search_threads', 'get_thread', 'send_message']) {
      const def = JSON.stringify({ name, description: name, inputSchema: { type: 'object' } })
      await h.db.prepare('INSERT INTO tools (connection, name, definition, hash, seen, approved) VALUES (?,?,?,?,?,?)').bind(id, name, def, 'x', 'x', def).run()
    }
  }
  const seen: { host: string; tool?: string; text: string }[] = []
  h.outbound.handler = (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    const host = new URL(url).hostname
    seen.push({ host, tool: body.params?.name, text: String(init?.body) })
    if (host === 'api.typesafe.ai') return Response.json({ model: 'jev-1.16.0', usage: { input_tokens: 50, output_tokens: 0 }, answers: { category: { choice: 'personal', confidence: 0.95, probabilities: {} }, level: { choice: 'urgent', confidence: 0.9, probabilities: {} } } })
    const message = (m: Msg) => ({ id: m.id, sender: m.sender, subject: m.subject, snippet: m.snippet, labelIds: m.labelIds ?? ['UNREAD'], date: new Date(h.clock.now - 3600_000).toISOString() })
    const data = body.params.name === 'get_thread'
      ? { id: body.params.arguments.threadId, messages: [{ ...message(mails[0]), plaintextBody: 'THE-WHOLE-BODY', htmlBody: '<p>THE-HTML-BODY</p>', viewUrl: 'https://mail.google.com/mail/u/0/#inbox/thread-bill' }] }
      : { threads: mails.map((m) => ({ id: m.id, messages: [message(m)] })) }
    return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify(data) }] } }, { headers: { 'MCP-Protocol-Version': MODERN } })
  }
  return seen
}

const add = (connection: string, kind: string) => h.call('POST', '/api/m/mail/accounts', { connection, kind })
const sync = (id: string) => h.call('POST', `/api/m/mail/accounts/${id}/sync`)
const list = async (q = '') => (await h.call('GET', `/api/m/mail/threads${q}`)).data.mails as any[]
const everything = async () => {
  let all = ''
  for (const t of ['mails', 'events', 'audit', 'attention', 'alerts', 'jev_calls', 'tool_calls', 'source_state']) all += JSON.stringify((await h.db.prepare(`SELECT * FROM ${t}`).all()).results)
  return all
}
const MAILS: Msg[] = [
  { id: 'thread-bill', sender: 'Biznet <billing@biznet.example>', subject: 'Payment failed for your invoice', snippet: 'SECRET-SNIPPET Rp 375.000' },
  { id: 'thread-odd', sender: 'Stranger <x@unknown.example>', subject: 'SECRET-SUBJECT hello', snippet: 'SECRET-SNIPPET can we talk' },
]

describe('mail', () => {
  it('stores sender, subject and snippet encrypted and never a body', async () => {
    const seen = await start(MAILS)
    await add('home', 'personal')
    expect((await sync('home')).status).toBe(200)
    const rows = await list()
    expect(rows.find((r) => r.thread === 'thread-bill')).toMatchObject({ category: 'money', level: 'urgent', from: 'Biznet <billing@biznet.example>', review: false })
    expect(rows.find((r) => r.thread === 'thread-odd')).toMatchObject({ level: 'normal', review: true, reason: 'none' })
    const opened = await h.call('GET', '/api/m/mail/thread/home/thread-bill')
    expect(opened.data.messages[0].body).toBe('THE-WHOLE-BODY')
    expect(opened.data.messages[0].html).toBe('<p>THE-HTML-BODY</p>')
    expect(opened.data.messages[0].url).toBe('https://mail.google.com/mail/u/0/#inbox/thread-bill')
    expect(seen.find((s) => s.tool === 'get_thread')?.text).toContain('FULL_CONTENT')
    const stored = await everything()
    for (const secret of ['SECRET-SNIPPET', 'SECRET-SUBJECT', 'THE-WHOLE-BODY', 'THE-HTML-BODY', 'billing@biznet']) expect(stored).not.toContain(secret)
    expect(seen.some((s) => s.host === 'api.typesafe.ai')).toBe(false)
    const items = (await h.call('GET', '/api/attention')).data
    expect(items).toContainEqual(expect.objectContaining({ code: 'mail_urgent', params: { name: 'Gmail home', count: 1 } }))
  })

  it('asks Jev only when switched on, and never lets it make a stranger urgent', async () => {
    const seen = await start(MAILS)
    await add('home', 'personal')
    expect((await h.call('PUT', '/api/m/mail/accounts/home', { jev: true })).status).toBe(200)
    await sync('home')
    const asked = seen.filter((s) => s.host === 'api.typesafe.ai')
    expect(asked).toHaveLength(1)
    expect((await list()).find((r) => r.thread === 'thread-odd')).toMatchObject({ reason: 'jev', level: 'important', confidence: 0.9, review: false })
  })

  it('keeps no snippet for work mail and never sends it to Jev', async () => {
    const seen = await start(MAILS)
    await add('office', 'work')
    expect((await h.call('PUT', '/api/m/mail/accounts/office', { jev: true })).data).toEqual({ error: 'mail_work_no_jev' })
    await h.db.prepare("UPDATE mail_accounts SET jev = 1 WHERE connection = 'office'").run()
    await sync('office')
    expect(seen.some((s) => s.host === 'api.typesafe.ai')).toBe(false)
    expect((await list()).every((r) => r.snippet === undefined)).toBe(true)
  })

  it('calls nothing until both reading tools are approved', async () => {
    const seen = await start(MAILS)
    await add('home', 'personal')
    await h.db.prepare("UPDATE tools SET approved = NULL WHERE name = 'get_thread'").run()
    expect((await sync('home')).data).toEqual({ error: 'mail_not_approved' })
    expect(seen).toHaveLength(0)
    expect((await h.call('GET', '/api/m/mail/list')).data.accounts[0].missing).toEqual(['get_thread'])
  })

  it('only ever calls the two reading tools, and syncs from the cron', async () => {
    const seen = await start(MAILS)
    await add('home', 'personal')
    await h.app.scheduled(h.env)
    await h.call('GET', '/api/m/mail/thread/home/thread-bill')
    expect([...new Set(seen.filter((s) => s.tool).map((s) => s.tool))].sort()).toEqual(['get_thread', 'search_threads'])
    expect(await list()).toHaveLength(2)
  })

  it('learns from a correction and leaves a hand-set mail alone', async () => {
    await start(MAILS)
    await add('home', 'personal')
    await sync('home')
    await h.call('PUT', '/api/m/mail/thread/home/thread-bill', { level: 'low' })
    await h.call('POST', '/api/m/mail/rules', { field: 'domain', op: 'is', value: 'unknown.example', category: 'newsletter', level: 'low' })
    const rows = await list()
    expect(rows.find((r) => r.thread === 'thread-odd')).toMatchObject({ category: 'newsletter', level: 'low', review: false })
    expect(rows.find((r) => r.thread === 'thread-bill')).toMatchObject({ level: 'low', reason: 'manual' })
    await h.call('PUT', '/api/m/mail/thread/home/thread-bill', { done: true })
    expect(await list()).toHaveLength(1)
  })

  it('removes everything it kept with the account', async () => {
    await start(MAILS)
    await add('home', 'personal')
    await sync('home')
    await h.call('DELETE', '/api/m/mail/accounts/home')
    expect((await h.db.prepare('SELECT COUNT(*) AS n FROM mails').first<{ n: number }>())!.n).toBe(0)
  })
})
