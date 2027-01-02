// Guards and routes. Order for every request: Cloudflare Access JWT, then for the API:
// passkey session, origin check on writes, module switch, audit.
import { poke } from './board-hub.ts'
import { accessClaims } from './access.ts'
import { version } from './version.ts'
import { pushDevices, pushServices, pushAI, pushGateway, pushUsage, pushVault, sendVault, helloOffice, pairOffice, pushOffice } from './agent.ts'
import { configured, readConfig, sendTest, snoozeFor, writeConfig } from './alerts.ts'
import { markRead, mute, noticeStmt, readNotices, unreadCount } from './notices.ts'
import { entries, intact, record } from './audit.ts'
import { demoMode, devMode, type Env, type Deps, realDeps } from './env.ts'
import { keepEvents } from './events.ts'
import { serveAgent } from './hub.ts'
import { exportLog, facets, search } from './log.ts'
import { FIXED, LOCKS, type LockId, locked, lockState, saveLockdown, saveOff } from './locks.ts'
import { connectMachine } from './machines.ts'
import { serveApp } from './paired-hub.ts'
import { apps } from './modules/apps.ts'
import { cloudflare } from './modules/cloudflare.ts'
import { context } from './modules/context.ts'
import { usage } from './modules/usage.ts'
import { devices } from './modules/devices.ts'
import { github } from './modules/github.ts'
import { jev } from './modules/jev.ts'
import { databases } from './modules/databases.ts'
import { mail } from './modules/mail.ts'
import { kanban } from './modules/kanban.ts'
import { renewal } from './modules/renewal.ts'
import { office } from './modules/office.ts'
import { proof } from './modules/proof.ts'
import { costs } from './modules/costs.ts'
import { gateway } from './modules/gateway.ts'
import { pushCheck } from './gateway-checks.ts'
import { pollGateway } from './gateway-control.ts'
import { security } from './modules/security.ts'
import { t3 } from './modules/t3.ts'
import { browser } from './modules/browser.ts'
import { tools } from './modules/tools.ts'
import { vault } from './modules/vault.ts'
// After the modules: kanban and runs import each other, and kanban has to be first.
import { letAgentsGoOn, lockEverything } from './emergency.ts'
import { closeTerminals } from './terminal.ts'
import { topology } from './topology.ts'
import { receiveSkill, receiveTexts, sendMarks } from './skill-imports.ts'
import { sendSkillFiles, sendSkills } from './skills.ts'
import { clientDocument } from './oauth.ts'
import { Passkeys } from './passkey.ts'
import { today } from './modules/today.ts'
import { setPin, verifyPin } from './pin.ts'
import { add, readPush, remove, start as startPush, testPush } from './push.ts'
import { known } from './upstreams.ts'
import { Registry } from './registry.ts'
import { away, idle, length, Sessions } from './session.ts'
import { type Change, describe, loosens, moved, owner } from './settings.ts'
import { body, HttpError, json, sha256 } from './util.ts'
import { hasKey } from './vault.ts'

export const modules = [apps, devices, cloudflare, github, renewal, vault, tools, t3, browser, kanban, usage, jev, mail, databases, context, today, security, costs, office, proof, gateway]

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' http://127.0.0.1:*"

type Ctx = {
  req: Request
  url: URL
  env: Env
  reg: Registry
  sessions: Sessions
  passkeys: Passkeys
  token: string
  params: string[]
  secure: boolean
  audit: (action: string, target?: string) => Promise<void>
}
type Handler = (c: Ctx) => Promise<Response>
type Route = { method: string; path: RegExp; run: Handler; limited?: boolean; session?: boolean }

const ok = () => json({ ok: true })

const cookieName = (secure: boolean) => (secure ? '__Host-orbit' : 'orbit')

const cookie = (secure: boolean, value: string, maxAge: number) =>
  `${cookieName(secure)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`

async function start(c: Ctx) {
  const t = await c.sessions.create(c.req.headers.get('User-Agent') ?? '')
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(c.secure, t, await c.reg.setting(length)) })
}

/** One owner, one bucket per group: 30 attempts a minute. */
async function limit(c: Ctx, bucket: string) {
  const now = c.reg.now()
  const r = await c.reg.db.prepare(`INSERT INTO limits VALUES (?1, ?2, 1) ON CONFLICT(bucket) DO UPDATE SET
    n = CASE WHEN ?2 - since >= 60 THEN 1 ELSE n + 1 END, since = CASE WHEN ?2 - since >= 60 THEN ?2 ELSE since END RETURNING n`)
    .bind(bucket, now).first<{ n: number }>()
  if (r!.n > 30) throw new HttpError(429, 'rate_limited')
}

/** A new passkey login is required before anything that changes who can sign in. */
async function fresh(c: Ctx) {
  if (!(await c.sessions.fresh(c.token))) throw new HttpError(403, 'reauth')
}

/** As `fresh`, for an action the owner can switch off. */
async function gate(c: Ctx, lock: LockId) {
  if (await locked(c.reg.db, lock)) await fresh(c)
}

/** Five wrong PINs, wherever they were typed, remove the PIN and end the session they came from. */
async function checkPin(c: Ctx, pin: string, denied: string): Promise<Response | null> {
  const result = await verifyPin(c.reg.db, c.env.ORBIT_PIN_PEPPER!, pin)
  if (result === 'too_many') {
    await c.audit('pin.locked_out').catch(() => {})
    await noticeStmt(c.reg.db, c.reg.now(), { category: 'security', module: 'core', level: 'danger', code: 'pin_removed', key: 'pin:removed', href: '/settings/security/passkeys' }).run()
    await c.sessions.delete(c.token)
    await c.reg.db.prepare('DELETE FROM pin').run()
    return json({ error: 'pin_locked_out' }, 401, { 'Set-Cookie': cookie(c.secure, '', 0) })
  }
  if (result !== 'ok') {
    await c.audit(denied)
    return json({ error: 'wrong_pin', ...(result === 'none' ? {} : { left: result.left }) }, 403)
  }
  return null
}

/**
 * For a write marked `confirm`: the request itself carries a PIN or a passkey signature, so an
 * open screen is not enough, however recent the login. Returns a response only for a PIN that failed.
 */
async function proven(c: Ctx): Promise<Response | null> {
  await limit(c, 'auth')
  const proof = (await body(c.req.clone() as unknown as Request, 64 * 1024).catch(() => ({} as Record<string, unknown>))).proof as { pin?: unknown; passkey?: { id?: unknown; response?: unknown } } | undefined
  if (typeof proof?.pin === 'string') return checkPin(c, proof.pin, 'confirm.denied')
  if (typeof proof?.passkey?.id !== 'string') throw new HttpError(403, 'confirm')
  try {
    await c.passkeys.finishLogin(proof.passkey.id, proof.passkey.response)
  } catch {
    await c.audit('confirm.denied')
    throw new HttpError(403, 'confirm')
  }
  return null
}

/** Safer values are saved at once. A looser one needs a recent passkey login, so an open screen is not enough. */
async function change(c: Ctx, changes: Change[]) {
  if (changes.some(loosens)) await gate(c, 'core.settings')
  for (const x of changes) if (moved(x)) await c.audit('setting.change', describe(x))
  await c.sessions.settle()
  await c.reg.settings.save(changes)
  // The cron deletes old events once an hour. A shorter time chosen by hand applies now.
  if (changes.some((x) => moved(x) && x.def.key === keepEvents.key)) await c.reg.db.prepare('DELETE FROM events WHERE at < ?').bind(c.reg.now() - (await c.reg.setting(keepEvents))).run()
  // Choosing a value is input too. Without this a short lock could close the session that just chose it.
  await c.sessions.touch(c.token)
  // A new limit counts now, not only when the next data arrives.
  const off = await c.reg.disabled()
  for (const id of new Set(changes.filter((x) => moved(x) && x.def.key.startsWith('modules.')).map((x) => owner(x.def)!))) if (!off.has(id)) await c.reg.retune(c.reg.module(id)!)
  await c.reg.changed()
  return ok()
}

const route = (method: string, path: string, run: Handler, opts: { limited?: boolean; session?: boolean } = {}): Route =>
  ({ method, path: new RegExp(`^/api/${path}$`), run, session: true, ...opts })

const read = (path: string, load: (c: Ctx) => Promise<unknown>) => route('GET', path, async (c) => json(await load(c)))

const open = { session: false }
const guarded = { session: false, limited: true }

const routes: Route[] = [
  route('GET', 'auth/state', async (c) => {
    const state = await c.sessions.state(c.token)
    const pin = await c.reg.db.prepare('SELECT 1 FROM pin').first()
    return json({ authed: state === 'ok', locked: state === 'locked', has_passkey: (await c.passkeys.count()) > 0, has_pin: !!pin, demo: demoMode(c.env) })
  }, open),
  // Who may add a passkey: a fresh session, the one-time code from the admin CLI, or, from a
  // device that has none yet, the PIN. Finishing needs the ceremony id that only this hands out.
  route('POST', 'auth/register/start', async (c) => {
    const input = await body(c.req)
    let code = String(input.code ?? '')
    if ((await c.sessions.state(c.token)) === 'ok') {
      code = ''
      await fresh(c)
    } else if (typeof input.pin === 'string') {
      // The first passkey still needs the code: without one there is no owner to have set a PIN.
      if (!(await c.passkeys.count())) throw new HttpError(401, 'no_passkey')
      code = ''
      const refused = await checkPin(c, input.pin, 'passkey.register.denied')
      if (refused) return refused
      await c.audit('passkey.register.pin')
    } else if (!(await c.passkeys.codeValid(code))) {
      await c.audit('passkey.register.denied')
      throw new HttpError(401, 'bad_code')
    }
    return json(await c.passkeys.beginRegister(code))
  }, guarded),
  route('POST', 'auth/register/finish', async (c) => {
    let label = (c.url.searchParams.get('label') ?? '').trim()
    if (!label || label.length > 64) label = 'passkey'
    const response = await body(c.req, 64 * 1024)
    await c.audit('passkey.register', label)
    try {
      await c.passkeys.finishRegister(c.url.searchParams.get('id') ?? '', label, response)
    } catch {
      throw new HttpError(401, 'register_failed')
    }
    // Every passkey after the first is worth a word in the bell, so one that is not yours gets seen.
    if ((await c.passkeys.count()) > 1) await noticeStmt(c.reg.db, c.reg.now(), { category: 'security', module: 'core', level: 'warn', code: 'passkey_added', params: { label }, key: `passkey:${c.url.searchParams.get('id')}`, href: '/settings/security/passkeys' }).run()
    return start(c)
  }, guarded),
  route('POST', 'auth/login/start', async (c) => json(await c.passkeys.beginLogin()), guarded),
  route('POST', 'auth/login/finish', async (c) => {
    try {
      await c.passkeys.finishLogin(c.url.searchParams.get('id') ?? '', await body(c.req, 64 * 1024))
    } catch {
      await c.audit('login.denied')
      throw new HttpError(401, 'login_failed')
    }
    await c.audit('login')
    if (c.token) await c.sessions.delete(c.token)
    return start(c)
  }, guarded),
  route('POST', 'auth/logout', async (c) => {
    // Logout always ends the session, even if the audit write fails.
    await c.audit('logout').catch(() => {})
    await c.sessions.delete(c.token)
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(c.secure, '', 0) })
  }, open),
  // Only real user input calls ping, so background refresh can not keep an idle screen unlocked.
  route('POST', 'auth/ping', async (c) => { await c.sessions.touch(c.token); return ok() }),
  route('POST', 'auth/pin', async (c) => {
    const pin = String((await body(c.req)).pin ?? '')
    // Whoever knows the PIN can reopen this session, so an open screen is not enough to set one.
    await fresh(c)
    await c.audit('pin.set')
    if (pin.length < 6 || pin.length > 64) throw new HttpError(400, 'pin_length')
    await setPin(c.reg.db, c.env.ORBIT_PIN_PEPPER!, pin, c.reg.now())
    return ok()
  }, { limited: true }),
  route('POST', 'auth/unlock', async (c) => {
    const pin = String((await body(c.req)).pin ?? '')
    if ((await c.sessions.state(c.token)) !== 'locked') throw new HttpError(401, 'not_locked')
    const ended = await checkPin(c, pin, 'unlock.denied')
    if (ended) return ended
    await c.audit('unlock')
    await c.sessions.touch(c.token)
    return ok()
  }, guarded),
  // Stopping never waits for a passkey. Letting agents go on does.
  read('emergency', async (c) => ({ paused_at: await c.reg.paused() })),
  route('POST', 'emergency', async (c) => { await lockEverything(c.reg); return json({ ok: true }, 200, { 'Set-Cookie': cookie(c.secure, '', 0) }) }),
  route('DELETE', 'emergency', async (c) => { await gate(c, 'core.emergency'); await letAgentsGoOn(c.reg); return ok() }),
  route('POST', 'auth/lock', async (c) => { await c.audit('lock'); await c.sessions.lock(c.token); return ok() }),

  // Visible tabs poll this instead of holding a stream open: whether data changed, and when to lock.
  read('events', async (c) => {
    await c.sessions.visible(c.token)
    return { rev: await c.reg.rev(), idle: await c.reg.setting(idle), away: await c.reg.setting(away) }
  }),
  read('attention', (c) => c.reg.open()),
  read('topology', (c) => topology(c.reg)),
  read('attention/snoozed', (c) => c.reg.snoozed()),
  route('POST', 'attention/([^/]+)/(snooze|wake)', async (c) => {
    const key = decodeURIComponent(c.params[0])
    const snooze = c.params[1] === 'snooze'
    await c.audit(`attention.${c.params[1]}`, key)
    if (!(await c.reg.snooze(key, snooze ? c.reg.now() + (await c.reg.setting(snoozeFor)) : null))) throw new HttpError(404, 'not_found')
    await c.reg.changed()
    return ok()
  }),
  read('notices', (c) => readNotices(c.reg)),
  read('notices/count', (c) => unreadCount(c.reg)),
  route('POST', 'notices/read', async (c) => {
    const { id } = await body(c.req)
    if (id !== undefined && !Number.isInteger(id)) throw new HttpError(400, 'invalid_input')
    await markRead(c.reg, id as number | undefined)
    await c.reg.changed()
    return ok()
  }),
  route('POST', 'notices/mute', async (c) => {
    const { module, code, on } = await body(c.req)
    if (typeof module !== 'string' || typeof code !== 'string' || typeof on !== 'boolean' || !/^[a-z0-9_]{1,40}$/.test(module) || !/^[a-z0-9_]{1,60}$/.test(code)) throw new HttpError(400, 'invalid_input')
    await c.audit(on ? 'notices.mute' : 'notices.unmute', `${module}/${code}`)
    await mute(c.reg, module, code, on)
    await c.reg.changed()
    return ok()
  }),
  read('modules', async (c) => {
    const off = await c.reg.disabled()
    return modules.map((m) => ({ id: m.id, enabled: !off.has(m.id) }))
  }),
  route('PUT', 'modules/([^/]+)', async (c) => {
    const { enabled } = await body(c.req)
    if (typeof enabled !== 'boolean') throw new HttpError(400, 'bad_request')
    const id = c.params[0]
    await c.audit(enabled ? 'module.enable' : 'module.disable', id)
    if (!c.reg.module(id)) throw new HttpError(404, 'unknown_module')
    // The kill switch also ends what is already open.
    if (id === 'devices' && !enabled) await closeTerminals(c.reg)
    await c.reg.setEnabled(id, enabled)
    await c.reg.changed()
    return ok()
  }),

  // Turning a lock on is free. Turning one off, or ending lockdown, needs the passkey.
  read('locks', async (c) => ({ ...(await lockState(c.reg.db)), locks: LOCKS, fixed: FIXED })),
  route('PUT', 'locks', async (c) => {
    const { ids, on } = await body(c.req)
    if (typeof on !== 'boolean' || !Array.isArray(ids) || !ids.length || !ids.every((id) => (LOCKS as readonly unknown[]).includes(id))) throw new HttpError(400, 'bad_request')
    if (!on) await fresh(c)
    const s = await lockState(c.reg.db)
    if (!on && s.lockdown_at) throw new HttpError(409, 'lockdown')
    const off = LOCKS.filter((id) => (ids.includes(id) ? !on : s.off.includes(id)))
    const moved = LOCKS.filter((id) => off.includes(id) !== s.off.includes(id))
    if (moved.length) {
      await c.audit('lock.switch', `${on ? '+' : '-'} ${moved.join(' ')}`.slice(0, 300))
      await saveOff(c.reg.db, off)
      await c.reg.changed()
    }
    return ok()
  }),
  route('PUT', 'lockdown', async (c) => {
    const { on } = await body(c.req)
    if (typeof on !== 'boolean') throw new HttpError(400, 'bad_request')
    if (!on) await fresh(c)
    const s = await lockState(c.reg.db)
    if (on === !!s.lockdown_at) return ok()
    await c.audit(on ? 'lockdown.on' : 'lockdown.off')
    await saveLockdown(c.reg.db, on ? c.reg.now() : 0)
    // A shell that was opened without a passkey must not stay open.
    if (on && s.off.includes('devices.terminal')) await closeTerminals(c.reg)
    await c.reg.changed()
    return ok()
  }),

  read('account/passkeys', (c) => c.passkeys.list()),
  read('account/sessions', (c) => c.sessions.list(c.token)),
  route('PATCH', 'account/passkeys/([^/]+)', async (c) => {
    const label = String((await body(c.req)).label ?? '').trim()
    if (!label || label.length > 64) throw new HttpError(400, 'label_length')
    await c.audit('passkey.rename', label)
    if (!(await c.passkeys.rename(c.params[0], label))) throw new HttpError(404, 'not_found')
    return ok()
  }),
  // Removing a passkey usually means a device is gone, so other sessions end too.
  route('DELETE', 'account/passkeys/([^/]+)', async (c) => {
    await fresh(c)
    await c.audit('passkey.delete', c.params[0].slice(0, 12))
    const result = await c.passkeys.remove(c.params[0])
    if (result === 'last') throw new HttpError(409, 'last_passkey')
    if (result === 'unknown') throw new HttpError(404, 'not_found')
    await c.sessions.revokeOthers(c.token)
    // Or the removed device could register itself again with the PIN.
    await c.reg.db.batch([c.reg.db.prepare('DELETE FROM pin'), c.reg.db.prepare('DELETE FROM push_devices'), c.reg.db.prepare("UPDATE machines SET desk = ''")])
    return ok()
  }),
  route('DELETE', 'account/sessions/([0-9a-f]{16})', async (c) => {
    await c.audit('session.revoke', c.params[0])
    if (!(await c.sessions.revoke(c.params[0]))) throw new HttpError(404, 'not_found')
    return ok()
  }),
  read('account/agents', async (c) => (await c.reg.db.prepare('SELECT id, label, scopes, created_at, used_at FROM agent_tokens WHERE revoked_at = 0 ORDER BY created_at').all()).results),
  // Kill switch for one agent token. New tokens are only made from the admin CLI.
  route('DELETE', 'account/agents/([^/]+)', async (c) => {
    await c.audit('agent.revoke', c.params[0].slice(0, 16))
    const r = await c.reg.db.prepare('UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at = 0').bind(c.reg.now(), c.params[0]).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  }),

  read('audit', async (c) => ({ entries: await entries(c.reg.db, Number(c.url.searchParams.get('before')) || 0, 50), intact: await intact(c.reg.db) })),
  read('log', (c) => search(c.reg.db, c.url.searchParams)),
  read('log/facets', (c) => facets(c.reg.db)),
  route('GET', 'log/export', (c) => exportLog(c.reg.db, c.url.searchParams)),
  // The language choice follows the account to other browsers.
  read('prefs', async (c) => Object.fromEntries((await c.reg.db.prepare('SELECT key, value FROM prefs').all<{ key: string; value: string }>()).results.map((r) => [r.key, r.value]))),
  route('PUT', 'prefs', async (c) => {
    const data = await body(c.req)
    const hasLang = 'lang' in data
    const hasName = 'name' in data
    if (!hasLang && !hasName) throw new HttpError(400, 'bad_request')
    if (hasLang) {
      if (data.lang !== 'en' && data.lang !== 'id') throw new HttpError(400, 'bad_request')
      await c.reg.db.prepare("INSERT INTO prefs VALUES ('lang', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(data.lang).run()
    }
    if (hasName) {
      if (typeof data.name !== 'string') throw new HttpError(400, 'bad_request')
      const trimmed = data.name.trim().slice(0, 60)
      if (trimmed) await c.reg.db.prepare("INSERT INTO prefs VALUES ('name', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(trimmed).run()
      else await c.reg.db.prepare("DELETE FROM prefs WHERE key = 'name'").run()
    }
    return ok()
  }),
  // Only the owner's session reaches these. Agents have no tool for settings.
  read('settings', async (c) => c.reg.settings.list(await c.reg.disabled())),
  route('PUT', 'settings', async (c) => change(c, await c.reg.settings.plan((await body(c.req)).changes))),
  route('DELETE', 'settings/([a-z0-9._-]+)', async (c) => change(c, await c.reg.settings.planReset(c.params[0]))),
  read('alerts', (c) => readConfig(c.reg)),
  route('PUT', 'alerts', async (c) => {
    const { enabled } = await body(c.req)
    if (typeof enabled !== 'boolean') throw new HttpError(400, 'invalid_input')
    await c.audit('alerts.change', enabled ? 'on' : 'off')
    await writeConfig(c.reg, enabled)
    return ok()
  }),
  route('POST', 'alerts/test', async (c) => {
    await c.audit('alerts.test')
    await sendTest(c.reg)
    return ok()
  }, { limited: true }),
  read('push', (c) => readPush(c.reg)),
  // A device that gets notifications sees titles without signing in, so adding one asks for the passkey.
  route('POST', 'push/start', async (c) => { await gate(c, 'core.push'); return json(await startPush(c.reg)) }, { limited: true }),
  route('POST', 'push', async (c) => {
    await gate(c, 'core.push')
    const input = await body(c.req)
    await c.audit('push.add')
    return json(await add(c.reg, input, c.req.headers.get('User-Agent') ?? ''))
  }, { limited: true }),
  route('DELETE', 'push/([0-9a-f]{32})', async (c) => { await c.audit('push.remove', c.params[0].slice(0, 12)); return remove(c.reg, c.params[0]) }),
  route('POST', 'push/test', async (c) => { await c.audit('push.test'); await testPush(c.reg); return ok() }, { limited: true }),
  read('sources', (c) => c.reg.sourceList()),
  // Every service Orbit has a key for, plus any that failed or was cut off by hand (mail accounts).
  read('upstreams', async (c) => {
    const seen = new Map((await c.reg.upstreams.list()).map((u) => [u.id, u]))
    for (const id of known(c.env)) if (!seen.has(id)) seen.set(id, { id, cut: false, reason: '', since: 0, retry_at: null, by_owner: false, failures: 0 })
    return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id))
  }),
  route('POST', 'upstreams/([a-z0-9:-]{1,60})/(cut|try)', async (c) => {
    const [id, action] = c.params
    await c.audit(`upstream.${action}`, id)
    await (action === 'cut' ? c.reg.upstreams.cut(id) : c.reg.upstreams.reset(id))
    await c.reg.changed()
    return ok()
  }, { limited: true }),
  read('history', (c) => c.reg.history()),
  read('version', (c) => version(c.reg)),
  read('activity', (c) => c.reg.activity(40)),
  read('integrations', async (c) => {
    const e = c.env
    return [
      { id: 'agent', name: 'VPS agent (Tailscale, Tailmon)', configured: !!(await c.reg.db.prepare('SELECT 1 FROM agent_tokens WHERE revoked_at = 0').first()), env: '/etc/orbit/agent.env on the VPS', scope: 'write device and service snapshots only' },
      { id: 'cloudflare', name: 'Cloudflare', configured: !!e.ORBIT_CF_TOKEN, env: 'ORBIT_CF_TOKEN, ORBIT_CF_ACCOUNT_ID', scope: 'Zone, DNS, SSL and Certificates, Workers Scripts, R2: Read' },
      { id: 'usage', name: 'Cloudflare analytics', configured: !!e.ORBIT_CF_ANALYTICS_TOKEN, env: 'ORBIT_CF_ANALYTICS_TOKEN, ORBIT_CF_ACCOUNT_ID', scope: 'Account Analytics: Read' },
      { id: 'github', name: 'GitHub', configured: !!e.ORBIT_GITHUB_TOKEN, env: 'ORBIT_GITHUB_TOKEN', scope: 'Metadata, Pull requests, Actions, Dependabot alerts: Read' },
      { id: 'vault', name: 'MCP credentials', configured: hasKey(e), env: 'ORBIT_VAULT_KEY', scope: 'encrypts the tokens of MCP servers' },
      { id: 'jev', name: 'Jev (TypeSafe)', configured: !!e.ORBIT_JEV_KEY, env: 'ORBIT_JEV_KEY', scope: 'ask Jev questions; it has no other permissions' },
      { id: 'telegram', name: 'Telegram', configured: configured(e), env: 'ORBIT_TELEGRAM_TOKEN, ORBIT_TELEGRAM_CHAT', scope: 'send messages to one chat' },
    ]
  }),
  route('POST', 'sources/([^/]+)/refresh', async (c) => {
    await c.audit('source.refresh', c.params[0])
    await c.reg.pollNow(c.params[0])
    return ok()
  }, { limited: true }),
]

async function moduleRoute(c: Ctx, id: string, rest: string): Promise<Response> {
  const module = c.reg.module(id)
  if (!module) throw new HttpError(404, 'not_found')
  const reading = c.req.method === 'GET' || c.req.method === 'HEAD'
  if (!reading && !module.writes) throw new HttpError(405, 'read_only')
  if (!(await c.reg.enabled(id))) throw new HttpError(403, 'module_off')
  if (reading) {
    if (rest === 'list') return json(await module.read(c.reg))
    for (const r of module.reads ?? []) {
      const match = r.path.exec(rest)
      if (match) return json(await r.run(c.reg, match.slice(1), c.url.searchParams))
    }
    throw new HttpError(404, 'not_found')
  }
  await c.audit('module.write', `${c.req.method} ${c.url.pathname}`)
  for (const w of module.writes!) {
    const match = w.method === c.req.method && w.path.exec(rest)
    if (!match) continue
    if (typeof w.fresh === 'function' ? await w.fresh(c.reg, match.slice(1)) : w.fresh) await gate(c, w.lock!)
    const ended = w.confirm && (await locked(c.reg.db, w.lock)) ? await proven(c) : null
    if (ended) return ended
    const res = await w.run(c.reg, match.slice(1), c.req)
    c.reg.forget()
    if (!w.own) for (const s of module.sources(c.env)) if (s.fetch) await c.reg.poll(module, s, 'user')
    await c.reg.settle(module, 'user')
    return res
  }
  throw new HttpError(404, 'not_found')
}

/** For code that runs outside a request or a cron tick, such as a Durable Object. */
export const registryFor = (env: Env) => new Registry(env, realDeps, modules)

export function createApp(deps: Deps = realDeps) {
  async function api(req: Request, url: URL, env: Env): Promise<Response> {
    const reg = new Registry(env, deps, modules)
    const origin = env.ORBIT_ORIGIN!
    const secure = origin.startsWith('https://')
    const name = cookieName(secure)
    const token = req.headers.get('Cookie')?.split(/;\s*/).find((p) => p.startsWith(name + '='))?.slice(name.length + 1) ?? ''
    const c: Ctx = {
      req, url, env, reg, token, secure, params: [],
      sessions: new Sessions(env.DB, deps, reg.settings),
      passkeys: new Passkeys(env.DB, deps, origin),
      // The entry is written before the action; no entry means no action.
      audit: (action, target = '') => record(env.DB, reg.now(), 'owner', action, target),
    }

    // The agent is not a browser: no Origin header, no session, its own token.
    if (url.pathname.startsWith('/api/agent/')) {
      if (url.pathname === '/api/agent/devices' && req.method === 'POST') return pushDevices(reg, req)
      if (url.pathname === '/api/agent/services' && req.method === 'POST') return pushServices(reg, req)
      if (url.pathname === '/api/agent/vault' && req.method === 'POST') return pushVault(reg, req)
      if (url.pathname === '/api/agent/ai' && req.method === 'POST') return pushAI(reg, req)
      if (url.pathname === '/api/agent/gateway' && req.method === 'POST') return pushGateway(reg, req)
      if (url.pathname === '/api/agent/gateway/change' && req.method === 'POST') return pollGateway(reg, req)
      if (url.pathname === '/api/agent/gateway/check' && req.method === 'POST') return pushCheck(reg, req)
      if (url.pathname === '/api/agent/usage' && req.method === 'POST') return pushUsage(reg, req)
      if (url.pathname === '/api/agent/office' && req.method === 'POST') return pushOffice(reg, req)
      if (url.pathname === '/api/agent/office/hello' && req.method === 'POST') return helloOffice(reg, req)
      if (url.pathname === '/api/agent/office/pair' && req.method === 'POST') {
        await limit(c, 'pair')
        return pairOffice(reg, req)
      }
      // Sending readings goes on while agents are paused, so monitoring does. Reading from Orbit does not, and neither do new skills.
      if ((/^\/api\/agent\/skill(s|-texts|-marks)(\/|$)/.test(url.pathname) || (url.pathname === '/api/agent/vault' && req.method === 'GET')) && (await reg.paused())) throw new HttpError(403, 'agents_paused')
      if (url.pathname === '/api/agent/vault' && req.method === 'GET') return sendVault(reg, req)
      if (url.pathname === '/api/agent/skills' && req.method === 'GET') return sendSkills(reg, req)
      if (url.pathname === '/api/agent/skills' && req.method === 'POST') return receiveSkill(reg, req)
      if (url.pathname === '/api/agent/skill-texts' && req.method === 'POST') return receiveTexts(reg, req)
      if (url.pathname === '/api/agent/skill-marks' && req.method === 'GET') return sendMarks(reg, req)
      const skill = /^\/api\/agent\/skills\/([a-z0-9][a-z0-9-]{0,63})$/.exec(url.pathname)?.[1]
      if (skill && req.method === 'GET') return sendSkillFiles(reg, req, skill, url.searchParams.get('after') ?? '')
      if (url.pathname === '/api/agent/link' && req.method === 'GET') return connectMachine(reg, req)
      if (url.pathname === '/api/agent/hub' && req.method === 'POST') return serveApp(reg, req)
      throw new HttpError(404, 'not_found')
    }

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.get('Origin') !== origin) throw new HttpError(403, 'bad_origin')

    const requireSession = async () => {
      const state = await c.sessions.state(token)
      if (state === 'locked') throw new HttpError(423, 'locked')
      if (state !== 'ok') throw new HttpError(401, 'unauthorized')
    }

    if (url.pathname === '/api/live') {
      await requireSession()
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || req.headers.get('Origin') !== origin) throw new HttpError(403, 'bad_origin')
      const hub = env.BOARD?.get(env.BOARD.idFromName('owner'))
      if (!hub) throw new HttpError(404, 'not_found')
      return hub.fetch('https://board/connect', { headers: { Upgrade: 'websocket' } })
    }

    // A terminal is a WebSocket, so it has no method that the checks above would see.
    const terminal = /^\/api\/terminal\/([a-z0-9-]+)$/.exec(url.pathname)
    if (terminal) {
      await requireSession()
      // Browsers send an Origin with every WebSocket, and another site must not open one.
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || req.headers.get('Origin') !== origin) throw new HttpError(403, 'bad_origin')
      if (!(await c.reg.enabled('devices'))) throw new HttpError(403, 'module_off')
      const on = await env.DB.prepare('SELECT 1 FROM machines WHERE id = ? AND enabled = 1').bind(terminal[1]).first()
      const link = on ? env.LINK?.get(env.LINK.idFromName(terminal[1])) : undefined
      if (!link) throw new HttpError(404, 'not_found')
      // The connection object ends the shell when this session locks or ends.
      url.searchParams.set('session', sha256(token))
      return link.fetch(`https://link/term${url.search}`, { headers: { Upgrade: 'websocket' } })
    }

    const m = /^\/api\/m\/([^/]+)\/(.*)$/.exec(url.pathname)
    if (m) {
      await requireSession()
      const res = await moduleRoute(c, m[1], m[2])
      // Another open page of the board shows the change at once.
      if (m[1] === 'kanban' && req.method !== 'GET' && res.ok) await poke(env)
      return res
    }
    for (const r of routes) {
      const match = r.method === req.method && r.path.exec(url.pathname)
      if (!match) continue
      c.params = match.slice(1)
      if (r.limited) await limit(c, /sources|alerts|upstreams|push/.test(r.path.source) ? 'refresh' : 'auth')
      if (r.session) await requireSession()
      return r.run(c)
    }
    throw new HttpError(404, 'not_found')
  }

  async function handle(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url)
    const dev = devMode(env, url)
    // Fail closed: a half-configured deployment serves nothing.
    if (!env.ORBIT_ORIGIN || (env.ORBIT_PIN_PEPPER?.length ?? 0) < 32 || (!dev && (!env.ORBIT_ORIGIN.startsWith('https://') || !env.ORBIT_ACCESS_TEAM_DOMAIN || !env.ORBIT_ACCESS_AUD))) {
      return json({ error: 'not_configured' }, 500)
    }
    // Another service reads this without signing in. It says who Orbit is and holds nothing private.
    if (url.pathname === '/oauth/client.json' && req.method === 'GET' && env.ORBIT_OAUTH_DOCUMENT === '1') return clientDocument(env)
    const hub = /^\/mcp(\/|$)/.test(url.pathname)
    const agent = hub || url.pathname.startsWith('/api/agent/')
    let person: string | null = null
    if (!dev) {
      // Agent paths sit behind their own Access application, which only admits a service token.
      const aud = hub ? env.ORBIT_ACCESS_MCP_AUD : agent ? env.ORBIT_ACCESS_AGENT_AUD : env.ORBIT_ACCESS_AUD
      const claims = await accessClaims(req.headers.get('Cf-Access-Jwt-Assertion'), env.ORBIT_ACCESS_TEAM_DOMAIN!, aud ?? '', deps.accessKey)
      // Service tokens carry common_name; people do not. Neither may use the other's paths,
      // except that a person can sign in for an agent that was set up that way.
      person = hub && claims && !claims.common_name && typeof claims.sub === 'string' ? claims.sub : null
      if (!claims || (!!claims.common_name !== agent && !person)) return json({ error: 'access_required' }, 403)
    }
    if (hub) return serveAgent(new Registry(env, deps, modules), req, url.pathname.slice('/mcp/'.length), person)
    if (!url.pathname.startsWith('/api/')) {
      const res = await env.ASSETS.fetch(req)
      const asset = url.pathname.startsWith('/assets/')
      // A file of an older deploy: unknown paths get the page, which must never be cached as a script.
      if (asset && res.headers.get('Content-Type')?.startsWith('text/html')) return json({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' })
      const out = new Response(res.body, res)
      out.headers.set('Cache-Control', asset ? 'private, max-age=31536000, immutable' : 'no-cache')
      return out
    }
    try {
      return await api(req, url, env)
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status)
      console.error('request failed', url.pathname, e)
      return json({ error: 'internal' }, 500)
    }
  }

  return {
    async fetch(req: Request, env: Env) {
      const res = await handle(req, env)
      // A connection that was opened for a computer: there is no page to protect.
      if (res.status === 101) return res
      const out = new Response(res.body, res)
      out.headers.set('Content-Security-Policy', CSP)
      out.headers.set('X-Content-Type-Options', 'nosniff')
      out.headers.set('Referrer-Policy', 'no-referrer')
      if (/^\/(api|mcp)(\/|$)/.test(new URL(req.url).pathname)) out.headers.set('Cache-Control', 'no-store')
      return out
    },
    scheduled: (env: Env) => new Registry(env, deps, modules).tick(),
  }
}
