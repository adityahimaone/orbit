// Notifications on the owner's own devices, also while Orbit is closed: what modules remind of,
// what broke, approvals that wait, and the message of the morning. Each is said once.
import { itemPath } from '../../web/src/paths.ts'
import words from '../../web/src/i18n/today.en.ts'
import kata from '../../web/src/i18n/today.id.ts'
import { hourOf, isQuiet, language, title, wait } from './alerts.ts'
import { demoMode } from './env.ts'
import { categoryOf, inBell } from './notices.ts'
import type { Registry, Reminder } from './registry.ts'
import { choice, type Setting } from './settings.ts'
import { HttpError, json, sha256 } from './util.ts'
import { hasKey, seal, type Sealed, unseal } from './vault.ts'
import { authorization, encrypt, newSigner, type Signer, type Subscription, subscription } from './webpush.ts'

export const MAX_DEVICES = 5
/** Messages of one cron run. The rest follows a minute later. */
const PER_RUN = 2
const TIMEOUT = 8000
const KEEP = 30 * 86400
const PLACE = 'push://store'

const problems = choice('notifications.push.problems', { options: ['off', 'danger', 'all'], default: 'danger' })
const approvals = choice('notifications.push.approvals', { options: [true, false], default: true })
export const pushSettings: Setting[] = [problems, approvals]

type Row = Sealed & { id: string; agent: string; created_at: number; sent_at: number; retry_at: number; error: string }

async function signer(reg: Registry): Promise<Signer | null> {
  const r = await reg.db.prepare('SELECT * FROM push_key').first<Sealed & { public: string }>()
  if (!r) return null
  return unseal(reg.env, 'push:key', PLACE, r).then((v) => ({ public: r.public, jwk: JSON.parse(v) as JsonWebKey }), () => null)
}

/** The public key a browser needs to subscribe. Made once, and again when the vault key was replaced. */
export async function start(reg: Registry) {
  if (!hasKey(reg.env)) throw new HttpError(409, 'vault_not_configured')
  const old = await signer(reg)
  if (old) return { key: old.public }
  const made = await newSigner()
  const s = await seal(reg.env, 'push:key', PLACE, JSON.stringify(made.jwk))
  // Browsers that signed up with the lost key can not be reached any more.
  await reg.db.batch([
    reg.db.prepare('DELETE FROM push_devices'),
    reg.db.prepare('INSERT OR REPLACE INTO push_key (id, public, secret, nonce, key_id) VALUES (1,?,?,?,?)').bind(made.public, s.secret, s.nonce, s.key_id),
  ])
  return { key: made.public }
}

export async function add(reg: Registry, input: Record<string, unknown>, agent: string) {
  if (!(await signer(reg))) throw new HttpError(409, 'push_no_key')
  const sub = subscription(input.subscription)
  const id = sha256(sub.endpoint).slice(0, 32)
  const others = await reg.db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE id <> ?').bind(id).first<{ n: number }>()
  if (others!.n >= MAX_DEVICES) throw new HttpError(409, 'push_too_many')
  const s = await seal(reg.env, `push:${id}`, PLACE, JSON.stringify(sub))
  await reg.db.prepare(`INSERT INTO push_devices (id, agent, secret, nonce, key_id, created_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET agent = excluded.agent, secret = excluded.secret, nonce = excluded.nonce, key_id = excluded.key_id, error = '', retry_at = 0`)
    .bind(id, agent.slice(0, 300), s.secret, s.nonce, s.key_id, reg.now()).run()
  return { ok: true, id }
}

export async function remove(reg: Registry, id: string) {
  const r = await reg.db.prepare('DELETE FROM push_devices WHERE id = ?').bind(id).run()
  if (!r.meta.changes) throw new HttpError(404, 'not_found')
  return json({ ok: true })
}

const rows = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM push_devices ORDER BY created_at').all<Row>()).results

export async function readPush(reg: Registry) {
  return { ready: hasKey(reg.env), devices: (await rows(reg)).map(({ id, agent, created_at, sent_at, error }) => ({ id, agent, created_at, sent_at, error })) }
}

/** Sends one message to every device that can take it now. `reached` is false when none did, so it can be tried again. */
async function push(reg: Registry, m: Reminder, silent: boolean, devices: Row[], key: Signer) {
  const now = reg.now()
  // An address of the browser maker can carry more than Orbit knows, so errors only name a status.
  const one = async (d: Row): Promise<{ stmt: D1PreparedStatement; ok: boolean }> => {
    const failed = (error: string, after = 300) => ({ ok: false, stmt: reg.db.prepare('UPDATE push_devices SET error = ?, retry_at = ? WHERE id = ?').bind(error, now + after, d.id) })
    let sub: Subscription
    try {
      sub = JSON.parse(await unseal(reg.env, `push:${d.id}`, PLACE, d)) as Subscription
    } catch {
      return failed('vault_key_changed', 86400)
    }
    const good = () => ({ ok: true, stmt: reg.db.prepare("UPDATE push_devices SET error = '', retry_at = 0, sent_at = ? WHERE id = ?").bind(now, d.id) })
    if (demoMode(reg.env)) return good()
    const body = await encrypt(sub, JSON.stringify({ title: m.title.slice(0, 120), body: m.body.slice(0, 600), href: m.href, tag: m.key.slice(0, 100), silent }))
    let res: Response
    try {
      res = await reg.deps.fetch(sub.endpoint, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), body,
        headers: { Authorization: await authorization(key, sub.endpoint, reg.env.ORBIT_ORIGIN!, now), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(m.ttl), Urgency: 'high' },
      })
      await res.body?.cancel()
    } catch {
      return failed('no_answer')
    }
    // The browser took its permission back or is gone.
    if (res.status === 404 || res.status === 410) return { ok: false, stmt: reg.db.prepare('DELETE FROM push_devices WHERE id = ?').bind(d.id) }
    return res.ok ? good() : failed(`HTTP ${res.status}`, Math.min(3600, Math.max(300, Number(res.headers.get('Retry-After')) || 0)))
  }
  const results = await Promise.all(devices.map(one))
  await reg.db.batch(results.map((r) => r.stmt))
  return results.some((r) => r.ok)
}

async function broken(reg: Registry, since: number, quiet: boolean, lang: 'en' | 'id') {
  const which = await reg.setting(problems)
  if (which === 'off') return []
  const settle = await reg.setting(wait)
  const [seen, mutes] = await reg.db.batch<any>([
    reg.db.prepare('SELECT key, first_seen FROM attention WHERE resolved_at IS NULL'),
    reg.db.prepare('SELECT module, code FROM notice_mutes'),
  ])
  const first = new Map((seen.results as { key: string; first_seen: number }[]).map((r) => [r.key, r.first_seen]))
  const muted = new Set((mutes.results as { module: string; code: string }[]).map((r) => `${r.module}/${r.code}`))
  const out = []
  for (const i of await reg.open()) {
    const at = first.get(i.key) ?? 0
    // An approval has its own message. What broke before the first device signed up is old news.
    if (i.code === 'mcp_approval' || at < since || muted.has(`${i.module}/${i.code}`)) continue
    if (i.severity !== 'danger' && (which === 'danger' || quiet || reg.now() - at < settle)) continue
    if (!(await reg.setting(inBell[categoryOf(reg, i.module)]))) continue
    out.push({ key: `problem:${i.key}:${at}`, href: itemPath(i), title: title(lang, i.code, JSON.stringify(i.params)) })
  }
  return out
}

/** One cron run. Says how many outside calls it made, because they count towards the limit of the run. */
export async function pushes(reg: Registry): Promise<number> {
  const all = await rows(reg)
  const devices = all.filter((d) => d.retry_at <= reg.now())
  const key = devices.length ? await signer(reg) : null
  if (!key) return 0
  const now = reg.now()
  const lang = await language(reg)
  const quiet = await isQuiet(reg, now)
  const off = await reg.disabled()
  const queue: (Reminder & { keys?: string[] })[] = []
  for (const m of reg.modules) {
    if (off.has(m.id)) continue
    if (m.reminders) queue.push(...(await m.reminders(reg, lang)))
    if (m.briefing && (await reg.setting(m.briefing.at)) === hourOf(now)) {
      const day = Math.floor((now + 7 * 3600) / 86400)
      const k = `briefing:${m.id}:${day}`
      if (!(await reg.db.prepare('SELECT 1 FROM push_sent WHERE key = ?').bind(k).first())) {
        // The first part is the heading, the last the address.
        const [head, ...rest] = (await m.briefing.text(reg, lang)).split('\n\n')
        queue.push({ key: k, title: head.replace(/^[^\p{L}]+/u, ''), body: rest.slice(0, -1).join('\n'), href: `/${m.id}`, ttl: 4 * 3600 })
      }
    }
  }
  const sent = new Set((await reg.db.prepare('SELECT key FROM push_sent').all<{ key: string }>()).results.map((r) => r.key))
  const bad = (await broken(reg, Math.min(...all.map((d) => d.created_at)), quiet, lang)).filter((b) => !sent.has(b.key))
  if (bad.length) {
    const w = (lang === 'id' ? kata : words).today.message
    queue.push({
      key: bad[0].key, keys: bad.map((b) => b.key), ttl: 4 * 3600, href: bad.length === 1 ? bad[0].href : '/today',
      title: bad.length === 1 ? bad[0].title : w.problems.replace('{{n}}', String(bad.length)), body: bad.length === 1 ? '' : bad.slice(0, 5).map((b) => b.title).join('\n'),
    })
  }
  const next = queue.filter((m) => !sent.has(m.key)).slice(0, PER_RUN)
  for (const m of next) {
    if (await push(reg, m, quiet, devices, key)) await reg.db.batch((m.keys ?? [m.key]).map((k) => reg.db.prepare('INSERT OR REPLACE INTO push_sent VALUES (?, ?)').bind(k, now)))
  }
  if (next.length) await reg.db.prepare('DELETE FROM push_sent WHERE at < ?').bind(now - KEEP).run()
  return next.length * devices.length
}

async function now(reg: Registry, m: Reminder) {
  const devices = (await rows(reg)).filter((d) => d.retry_at <= reg.now())
  const key = devices.length ? await signer(reg) : null
  return key ? push(reg, m, await isQuiet(reg, reg.now()), devices, key) : null
}

/** An agent waits, so this does not wait for the next run. A failure here must not fail the agent's call. */
export async function pushApproval(reg: Registry, params: Record<string, string | number>, detail: string, href: string) {
  try {
    if (await reg.setting(approvals)) await now(reg, { key: href, title: title(await language(reg), 'mcp_approval', JSON.stringify(params)), body: detail.slice(0, 200), href, ttl: 900 })
  } catch (e) {
    console.error('approval not pushed', e)
  }
}

export async function testPush(reg: Registry) {
  // A test is also how the owner finds out that a device works again.
  await reg.db.prepare('UPDATE push_devices SET retry_at = 0').run()
  const w = ((await language(reg)) === 'id' ? kata : words).today.message
  const ok = await now(reg, { key: 'test', title: 'Orbit', body: w.test, href: '/today', ttl: 300 })
  if (ok === null) throw new HttpError(409, 'push_no_device')
  if (!ok) throw new HttpError(502, 'push_failed')
}
