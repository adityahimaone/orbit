import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { quietNow } from '../src/alerts.ts'
import { harness, sha } from './harness.ts'

const BOT = `123456:${'B'.repeat(35)}`
const TOKEN = 'a'.repeat(43)
let h: Awaited<ReturnType<typeof harness>>
let answers: Record<string, () => Response>
let telegram: () => Response
let sent: { text: string; disable_notification: boolean; chat_id: string }[]

beforeEach(async () => {
  h = await harness({ ORBIT_TELEGRAM_TOKEN: BOT, ORBIT_TELEGRAM_CHAT: '42' })
  await h.signIn()
  answers = {}
  sent = []
  telegram = () => Response.json({ ok: true, result: {} })
  h.outbound.handler = (url, init) => {
    if (!url.startsWith('https://api.telegram.org/')) return (answers[new URL(url).hostname.split('.')[0]] ?? (() => new Response('{}')))()
    const res = telegram()
    if (res.ok) sent.push(JSON.parse(String(init!.body)))
    return res
  }
  await h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind('ag1', 'vps', sha(TOKEN), 'devices,services').run()
  for (const id of ['one', 'two', 'three']) await h.db.prepare("INSERT INTO monitors (id, name, grp, url, unit, created_at) VALUES (?1, ?1, 'vps', ?2, ?3, 0)").bind(id, `https://${id}.example.dev/health`, `vps-${id}`).run()
})
afterEach(async () => { await h.close() })

const push = (failed: string[] = [], backup = 'success') => h.call('POST', '/api/agent/services', { services: {
  collected_at: new Date(h.clock.now).toISOString(),
  units: ['vps-one', 'vps-two', 'vps-three', 'syncthing'].map((name) => ({ name, active: failed.includes(name) ? 'failed' : 'active', sub: 'x' })),
  timers: [{ name: 'vps-backup', active: 'active', result: backup }],
} }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
const minutes = async (n: number, before?: () => Promise<unknown>) => {
  for (let i = 0; i < n; i++) { h.advance(60); await before?.(); await h.app.scheduled(h.env) }
  await h.db.prepare('UPDATE sessions SET last_seen_at = ?').bind(Math.floor(h.clock.now / 1000)).run()
}
const down = () => new Response(null, { status: 502 })
const config = (over = {}) => h.call('PUT', '/api/alerts', { enabled: true, quiet: true, quiet_from: 22, quiet_to: 7, ...over })
/** Moves the clock to the next given hour in WIB. */
const wib = (hour: number) => { const t = new Date(h.clock.now); t.setUTCHours(hour - 7, 0, 0, 0); while (t.getTime() <= h.clock.now) t.setUTCDate(t.getUTCDate() + 1); h.clock.now = t.getTime() }

describe('one outage', () => {
  it('sends one message and one recovery', async () => {
    await minutes(2, push)
    answers.one = down
    await minutes(8, () => push(['vps-one']))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ chat_id: '42', disable_notification: false })
    expect(sent[0].text).toContain('🔴 one has stopped on the VPS\nHTTP 502, since 16:')
    delete answers.one
    await minutes(5, push)
    expect(sent).toHaveLength(2)
    expect(sent[1].text).toMatch(/^🟢 Resolved: one has stopped on the VPS\nafter \d+ min/)
  })

  it('sends one message when the whole VPS is gone, and one when it is back', async () => {
    await minutes(2, push)
    answers = { one: down, two: down, three: down }
    await minutes(12)
    expect(sent.map((m) => m.text.split('\n')[0])).toEqual(['🔴 The VPS cannot be reached, 3 apps are down'])
    answers = {}
    await minutes(10, push)
    expect(sent).toHaveLength(2)
    expect(sent[1].text).toContain('🟢 Resolved: The VPS cannot be reached')
  })

  it('groups everything that is due in the same run', async () => {
    await minutes(2, push)
    answers = { one: down, two: down }
    await minutes(4, () => push(['vps-one', 'vps-two']))
    expect(sent).toHaveLength(1)
    expect(sent[0].text.match(/🔴/g)).toHaveLength(2)
    answers = {}
    await minutes(3, push)
    expect(sent).toHaveLength(2)
    expect(sent[1].text.match(/🟢/g)).toHaveLength(2)
  })
})

describe('what is not a recovery', () => {
  it('a silent agent', async () => {
    await minutes(1, () => push(['syncthing']))
    expect(sent).toHaveLength(1)
    await minutes(12)
    expect(sent.some((m) => m.text.includes('🟢'))).toBe(false)
    await minutes(1, push)
    expect(sent.at(-1)!.text).toContain('🟢 Resolved: Service syncthing is not running')
  })

  it('a paused app, maintenance, or a module switched off', async () => {
    answers.one = down
    await minutes(4, push)
    expect(sent).toHaveLength(1)
    await h.call('POST', '/api/m/apps/maintenance', { monitor: 'one', minutes: 30, note: '' })
    await minutes(2, push)
    expect(sent).toHaveLength(1)
    expect((await h.db.prepare('SELECT * FROM alerts').all()).results).toEqual([])
    answers.two = down
    await minutes(4, push)
    expect(sent).toHaveLength(2)
    await h.call('PUT', '/api/modules/apps', { enabled: false })
    await minutes(2)
    expect(sent).toHaveLength(2)
    expect((await h.db.prepare('SELECT * FROM alerts').all()).results).toEqual([])
  })
})

describe('timing', () => {
  it('waits five minutes with a warning, and reports a failed backup', async () => {
    await minutes(2, () => push([], 'exit-code'))
    expect(sent).toHaveLength(0)
    await minutes(5, () => push([], 'exit-code'))
    expect(sent.map((m) => m.text.split('\n').slice(0, 2))).toEqual([['🟡 The last run of vps-backup failed', expect.stringMatching(/^exit-code, since/)]])
  })

  it('holds warnings in quiet hours and sends urgent ones without a sound', async () => {
    wib(23)
    answers.one = down
    await minutes(10, () => push([], 'exit-code'))
    expect(sent).toHaveLength(1)
    expect(sent[0].disable_notification).toBe(true)
    expect(sent[0].text).not.toContain('backup')
    wib(7)
    await minutes(1, () => push([], 'exit-code'))
    expect(sent).toHaveLength(2)
    expect(sent[1]).toMatchObject({ disable_notification: false, text: expect.stringContaining('vps-backup') })
  })

  it('knows quiet hours over midnight and within a day', () => {
    const at = (hour: number) => Date.parse(`2026-12-24T${String(hour).padStart(2, '0')}:00:00+07:00`) / 1000
    const c = { enabled: true, quiet: true, quiet_from: 22, quiet_to: 7 }
    expect([21, 22, 0, 6, 7].map((x) => quietNow(c, at(x)))).toEqual([false, true, true, true, false])
    expect([8, 9, 16, 17].map((x) => quietNow({ ...c, quiet_from: 9, quiet_to: 17 }, at(x)))).toEqual([false, true, true, false])
    expect(quietNow({ ...c, quiet: false }, at(23))).toBe(false)
  })

  it('says nothing about a snoozed item', async () => {
    await minutes(1, () => push([], 'exit-code'))
    expect((await h.call('POST', '/api/attention/apps%3Atimer%3Avps-backup/snooze')).status).toBe(200)
    await minutes(8, () => push([], 'exit-code'))
    expect(sent).toHaveLength(0)
  })
})

describe('delivery', () => {
  it('tries again after a failure, waits as long as Telegram asks, and logs the failure once', async () => {
    answers.one = down
    telegram = () => Response.json({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 150 } }, { status: 429 })
    await minutes(4, push)
    const tries = () => h.outbound.calls.filter((u) => u.includes('telegram')).length
    expect(tries()).toBe(1)
    await minutes(4, push)
    expect(tries()).toBe(2)
    expect((await h.call('GET', '/api/alerts')).data.error).toBe('HTTP 429 Too Many Requests')
    expect((await h.call('GET', '/api/log?action=alert.failed')).data.total).toBe(1)
    telegram = () => Response.json({ ok: true })
    await minutes(3, push)
    expect(sent).toHaveLength(1)
    expect((await h.call('GET', '/api/alerts')).data).toMatchObject({ error: '', configured: true })
  })

  it('never shows the bot token, and drops queries from redirect addresses', async () => {
    telegram = () => { throw new Error(`fetch failed https://api.telegram.org/bot${BOT}/sendMessage`) }
    expect(await h.call('POST', '/api/alerts/test')).toMatchObject({ status: 502, data: { error: 'telegram_failed' } })
    telegram = () => Response.json({ ok: false, description: `bad ${BOT}` }, { status: 401 })
    await h.call('POST', '/api/alerts/test')
    const stored = JSON.stringify([(await h.db.prepare('SELECT * FROM events').all()).results, (await h.db.prepare('SELECT * FROM alert_config').all()).results, (await h.db.prepare('SELECT * FROM audit').all()).results, (await h.call('GET', '/api/integrations')).data])
    expect(stored).toContain('HTTP 401 bad ***')
    expect(stored).not.toContain(BOT)
    telegram = () => Response.json({ ok: true })
    answers.one = () => new Response(null, { status: 302, headers: { Location: 'https://login.example.dev/x?token=SECRET' } })
    await minutes(4, push)
    expect(sent[0].text).toContain('https://login.example.dev/x')
    expect(sent[0].text).not.toContain('SECRET')
  })

  it('sends nothing without the secrets or when switched off', async () => {
    answers.one = down
    await config({ enabled: false })
    await minutes(5, push)
    delete h.env.ORBIT_TELEGRAM_TOKEN
    expect(await h.call('POST', '/api/alerts/test')).toMatchObject({ status: 409, data: { error: 'telegram_not_configured' } })
    await config()
    await minutes(3, push)
    expect(h.outbound.calls.some((u) => u.includes('telegram'))).toBe(false)
    h.env.ORBIT_TELEGRAM_TOKEN = BOT
    await minutes(1, push)
    expect(sent).toHaveLength(1)
  })
})

describe('settings', () => {
  it('needs a session, checks input, and is audited', async () => {
    expect((await config({ quiet_from: 24 })).status).toBe(400)
    expect((await config({ quiet_from: 7 })).status).toBe(400)
    expect((await config({ enabled: 1 })).status).toBe(400)
    expect((await config({ quiet_from: 21 })).status).toBe(200)
    expect((await h.call('GET', '/api/alerts')).data).toMatchObject({ quiet_from: 21, enabled: true })
    expect((await h.call('POST', '/api/alerts/test')).status).toBe(200)
    expect((await h.call('GET', '/api/log?log=audit&action=alerts.test')).data.total).toBe(1)
    h.cookie = ''
    for (const [method, path] of [['GET', '/api/alerts'], ['PUT', '/api/alerts'], ['POST', '/api/alerts/test']]) expect((await h.call(method, path, method === 'PUT' ? {} : undefined)).status).toBe(401)
  })

  it('writes in the language of the account', async () => {
    await h.call('PUT', '/api/prefs', { lang: 'id' })
    answers.one = down
    await minutes(4, () => push(['vps-one']))
    expect(sent[0].text).toContain('one berhenti di VPS')
  })

  it('tells the agent when the cron last ran', async () => {
    await minutes(1)
    const at = Math.floor(h.clock.now / 1000)
    h.advance(600)
    expect((await push()).data).toEqual({ ok: true, cron_at: at })
  })
})
