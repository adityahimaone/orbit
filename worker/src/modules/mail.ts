// Mail, read through the Gmail MCP server the hub already knows. Only two tools are ever
// called, only after the owner approved them, and message bodies are never written down.
import { demoMode, type Env } from '../env.ts'
import { askJev, hasKey as hasJev, sure } from '../jev.ts'
import { address, type Category, CATEGORIES, dueDate, facts, type Letter, type Level, LEVELS, mask, matches, type Rule, sort, type Sorted } from '../mail-rules.ts'
import { appOf } from '../catalogue.ts'
import { noticeStmt } from '../notices.ts'
import type { Item, Module, Read, Registry, Source, Write } from '../registry.ts'
import { ruleQuery, type Rule as ToolRules } from '../rules.ts'
import { CutOff } from '../upstreams.ts'
import { body, HttpError, json, sha256 } from '../util.ts'
import { seal, type Sealed, unseal } from '../vault.ts'
import { runTool, type ToolRow, verdict } from './tools.ts'
import type { Piece } from '../topology.ts'

const NEEDS = ['search_threads', 'get_thread']
const EVERY = 300
const FIRST_DAYS = 14
const KEEP = 90 * 86400
const PAGES = 3
const PAGE = 50
/** Jev answers one sync may ask for, so a run stays inside its subrequests. */
const JEV_PER_RUN = 8
const LIST = 80
const MAX_BODY = 20_000
const MAX_HTML = 200_000
/** The bound origin of stored mail, see vault.ts. The thread is bound through the id. */
const PLACE = 'mail://store'
const ID = '([a-z0-9][a-z0-9-]{0,39})'
const THREAD = '([A-Za-z0-9_-]{4,64})'

type Account = { connection: string; kind: 'personal' | 'work'; jev: number; synced_at: number; tried_at: number; error: string }
type Row = { account: string; thread: string; at: number; secret: string; nonce: string; key_id: string; sender_hash: string; unread: number; category: Category; level: Level; reason: string; confidence: number | null; review: number; manual: number; done: number }
type Words = { from: string; subject: string; snippet?: string }

const boundId = (account: string, thread: string) => `mail:${account}:${thread}`
const hide = (env: Env, account: string, thread: string, w: Words) => seal(env, boundId(account, thread), PLACE, JSON.stringify(w))
const show = async (env: Env, r: Row): Promise<Words> => JSON.parse(await unseal(env, boundId(r.account, r.thread), PLACE, r as unknown as Sealed)) as Words

const accounts = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM mail_accounts ORDER BY added_at').all<Account>()).results
const rules = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM mail_rules ORDER BY id').all<Rule & { hits: number }>()).results

/** Which of the two tools the owner still has to approve, under MCP hub > Tools. */
async function missing(reg: Registry, connection: string) {
  const [tools, rs] = await reg.db.batch<any>([
    reg.db.prepare('SELECT t.*, c.url FROM tools t JOIN connections c ON c.id = t.connection WHERE c.enabled = 1 AND t.connection = ? AND t.name IN (SELECT value FROM json_each(?))').bind(connection, JSON.stringify(NEEDS)),
    ruleQuery(reg),
  ])
  const found = new Map((tools.results as (ToolRow & { url: string })[]).map((t) => [t.name, t]))
  return NEEDS.filter((n) => {
    const t = found.get(n)
    return !t || t.approved !== t.definition || verdict(t, rs.results as ToolRules[]) === 'block'
  })
}

async function call(reg: Registry, connection: string, name: string, args: Record<string, unknown>): Promise<any> {
  if (!(await reg.enabled('tools'))) throw new HttpError(409, 'mail_hub_off')
  if ((await missing(reg, connection)).length) throw new HttpError(409, 'mail_not_approved')
  const tool = await reg.db.prepare('SELECT connection, name, definition FROM tools WHERE connection = ? AND name = ?').bind(connection, name).first<ToolRow>()
  const upstream = `gmail:${connection}`
  await reg.upstreams.check(upstream)
  const out = await runTool(reg, 'mail', tool!, args)
  if ('error' in out || out.isError) {
    const code = 'error' in out ? out.error : 'tool_error'
    await reg.upstreams.failed(upstream, /sign|auth|401/i.test(code) ? 'auth' : 'down')
    throw new HttpError(502, 'mail_failed')
  }
  await reg.upstreams.ok(upstream)
  if (out.structuredContent) return out.structuredContent
  try {
    return JSON.parse(String((out.content[0] as { text?: unknown } | undefined)?.text))
  } catch {
    throw new HttpError(502, 'mail_unreadable')
  }
}

type Message = { sender?: string; subject?: string; snippet?: string; date?: string; labelIds?: string[]; plaintextBody?: string; htmlBody?: string; toRecipients?: string[]; viewUrl?: string }
type Thread = { id?: string; messages?: Message[] }

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '')

/** The newest message stands for the thread. Unread if any message is. */
export function letter(t: Thread): (Letter & { thread: string; at: number; unread: boolean }) | null {
  const all = (t.messages ?? []).filter((m) => m && typeof m === 'object')
  const last = all.reduce<Message | undefined>((a, b) => (!a || Date.parse(b.date ?? '') > Date.parse(a.date ?? '') ? b : a), undefined)
  const at = Math.floor(Date.parse(last?.date ?? '') / 1000)
  if (!last || !t.id || !/^[A-Za-z0-9_-]{4,64}$/.test(t.id) || !at) return null
  const labels = (last.labelIds ?? []).map(String)
  return { thread: t.id, at, unread: all.some((m) => m.labelIds?.includes('UNREAD')), from: str(last.sender), subject: str(last.subject), snippet: str(last.snippet), labels }
}

/** Jev only sorts. It never acts, and alone it can not make a stranger urgent. */
async function byJev(reg: Registry, m: Letter, known: boolean): Promise<(Sorted & { confidence: number; review: boolean }) | null> {
  const questions = {
    category: { type: 'choice' as const, instructions: 'What is this email about?', criteria: { security: 'account or system security', money: 'bills, payments, subscriptions, expiry', dev: 'code, builds, servers, developer services', personal: 'written by a person to the reader', newsletter: 'periodic news or articles', promotion: 'marketing and offers', social: 'social network activity', other: 'none of these' } },
    level: { type: 'choice' as const, instructions: 'How soon must the reader act on it?', criteria: { urgent: 'today, or something is lost or at risk', important: 'this week, needs the reader', normal: 'good to know', low: 'can be ignored' } },
  }
  try {
    const { answers } = await askJev(reg, { caller: 'mail', feature: 'mail', state: `From: ${mask(m.from)}\nSubject: ${mask(m.subject)}\n${mask(m.snippet)}`.slice(0, 2000), questions })
    const c = answers.category, l = answers.level
    if (c?.type !== 'choice' || l?.type !== 'choice' || !(CATEGORIES as readonly string[]).includes(c.choice) || !(LEVELS as readonly string[]).includes(l.choice)) return null
    const confidence = Math.min(c.confidence, l.confidence)
    const level = l.choice === 'urgent' && !known ? 'important' : (l.choice as Level)
    return { category: c.choice as Category, level, reason: 'jev', confidence, review: confidence * 100 < (await reg.setting(sure)) }
  } catch (e) {
    if (e instanceof HttpError) return null
    throw e
  }
}

const NONE = { category: 'other' as const, level: 'normal' as const, reason: 'none', confidence: null, review: true }

async function sync(reg: Registry, a: Account) {
  const now = reg.now()
  // With an hour of overlap: a mail can arrive with an earlier date.
  const since = a.synced_at ? a.synced_at - 3600 : now - FIRST_DAYS * 86400
  const found = new Map<string, NonNullable<ReturnType<typeof letter>>>()
  let page: string | undefined
  for (let i = 0; i < PAGES; i++) {
    const out = demoMode(reg.env) ? demoThreads(now, a.connection) : await call(reg, a.connection, 'search_threads', { query: `after:${since}`, pageSize: PAGE, ...(page ? { pageToken: page } : {}) })
    for (const t of (out.threads ?? []) as Thread[]) {
      const l = letter(t)
      if (l) found.set(l.thread, l)
    }
    page = typeof out.nextPageToken === 'string' ? out.nextPageToken : undefined
    if (!page) break
  }
  const ids = JSON.stringify([...found.keys()])
  const [have, own] = await reg.db.batch<any>([
    reg.db.prepare('SELECT thread, at, unread, manual FROM mails WHERE account = ? AND thread IN (SELECT value FROM json_each(?))').bind(a.connection, ids),
    reg.db.prepare('SELECT * FROM mail_rules ORDER BY id'),
  ])
  const old = new Map((have.results as Row[]).map((r) => [r.thread, r]))
  // Only Jev asks whether a sender is known, so the list is read only when it is about to.
  let known: Set<string> | undefined
  const stmts: D1PreparedStatement[] = []
  const hits = new Map<number, number>()
  let asked = 0
  let urgent = 0
  for (const m of [...found.values()].sort((x, y) => y.at - x.at)) {
    const was = old.get(m.thread)
    if (was && was.at === m.at) {
      if (!!was.unread !== m.unread) stmts.push(reg.db.prepare('UPDATE mails SET unread = ? WHERE account = ? AND thread = ?').bind(m.unread ? 1 : 0, a.connection, m.thread))
      continue
    }
    const sender = sha256(`${a.connection}:${address(m.from)}`)
    const ruled = sort(m, own.results as Rule[])
    let sorted: Sorted & { confidence: number | null; review: boolean } = ruled ? { ...ruled, confidence: null, review: false } : NONE
    // Work mail never leaves for Jev, whatever the switch says.
    if (!ruled && a.jev && a.kind === 'personal' && asked < JEV_PER_RUN) {
      asked++
      known ??= new Set((await reg.db.prepare('SELECT DISTINCT sender_hash FROM mails WHERE account = ?').bind(a.connection).all<Row>()).results.map((r) => r.sender_hash))
      sorted = (await byJev(reg, m, known.has(sender))) ?? NONE
    }
    if (ruled?.reason.startsWith('rule:')) {
      const id = Number(ruled.reason.slice(5))
      hits.set(id, (hits.get(id) ?? 0) + 1)
    }
    if (!was && sorted.level === 'urgent' && m.unread) urgent++
    const words: Words = { from: m.from, subject: mask(m.subject), ...(a.kind === 'personal' ? { snippet: mask(m.snippet) } : {}) }
    const s = await hide(reg.env, a.connection, m.thread, words)
    // A new message in a thread opens it again. What the owner set by hand stays.
    stmts.push(reg.db.prepare(`INSERT INTO mails (account, thread, at, secret, nonce, key_id, sender_hash, unread, category, level, reason, confidence, review) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
      ON CONFLICT(account, thread) DO UPDATE SET at=excluded.at, secret=excluded.secret, nonce=excluded.nonce, key_id=excluded.key_id, sender_hash=excluded.sender_hash, unread=excluded.unread, done=0,
      category=CASE WHEN manual THEN category ELSE excluded.category END, level=CASE WHEN manual THEN level ELSE excluded.level END, reason=CASE WHEN manual THEN reason ELSE excluded.reason END,
      confidence=CASE WHEN manual THEN confidence ELSE excluded.confidence END, review=CASE WHEN manual THEN 0 ELSE excluded.review END`)
      .bind(a.connection, m.thread, m.at, s.secret, s.nonce, s.key_id, sender, m.unread ? 1 : 0, sorted.category, sorted.level, sorted.reason, sorted.confidence, sorted.review ? 1 : 0))
  }
  // The first sync brings two weeks at once: that is not news. No sender and no subject here.
  if (urgent && a.synced_at) stmts.push(noticeStmt(reg.db, now, { category: 'email', module: 'mail', level: 'danger', code: a.kind === 'work' ? 'mail_new_urgent_work' : 'mail_new_urgent', params: { count: urgent }, key: `mail:new:${a.connection}`, href: '/mail' }))
  for (const [id, n] of hits) stmts.push(reg.db.prepare('UPDATE mail_rules SET hits = hits + ? WHERE id = ?').bind(n, id))
  stmts.push(reg.db.prepare("UPDATE mail_accounts SET synced_at = ?1, tried_at = ?1, error = '' WHERE connection = ?2").bind(now, a.connection))
  stmts.push(reg.db.prepare('DELETE FROM mails WHERE at < ?').bind(now - KEEP))
  await reg.db.batch(stmts)
}

/** One account a run, the one that has waited longest. A failing one does not hold up the others. */
async function syncNext(reg: Registry, a: Account) {
  try {
    await sync(reg, a)
  } catch (e) {
    const code = e instanceof HttpError ? e.message : e instanceof CutOff ? 'mail_cut_off' : 'mail_failed'
    if (!(e instanceof HttpError || e instanceof CutOff)) console.error('mail sync failed', a.connection, e)
    await reg.db.prepare('UPDATE mail_accounts SET tried_at = ?, error = ? WHERE connection = ?').bind(reg.now(), code, a.connection).run()
  }
}

const due = (reg: Registry) => reg.db.prepare('SELECT a.* FROM mail_accounts a JOIN connections c ON c.id = a.connection WHERE c.enabled = 1 AND a.tried_at <= ? ORDER BY a.tried_at LIMIT 1').bind(reg.now() - EVERY).first<Account>()

const source: Source = {
  name: 'mail', interval: 60, staleAfter: 1800, optional: true, cost: 14,
  due: async (reg) => !!(await due(reg)),
  fetch: async (reg) => {
    const a = await due(reg)
    if (a) await syncNext(reg, a)
    return { payload: null, at: reg.now() }
  },
}

async function mailbox(reg: Registry, id: string) {
  const a = await reg.db.prepare('SELECT * FROM mail_accounts WHERE connection = ?').bind(id).first<Account>()
  if (!a) throw new HttpError(404, 'not_found')
  return a
}

type Listed = { account: string; thread: string; at: number; from: string; subject: string; snippet?: string; unread: boolean; done: boolean; category: Category; level: Level; reason: string; rule?: string; confidence: number | null; review: boolean; facts: string[]; due?: string }

async function listed(reg: Registry, rows: Row[], own: Rule[]): Promise<Listed[]> {
  return Promise.all(rows.map(async (r) => {
    const w = await show(reg.env, r).catch(() => ({ from: '', subject: '', snippet: undefined }))
    const text = `${w.subject} ${w.snippet ?? ''}`
    const rule = r.reason.startsWith('rule:') ? own.find((x) => x.id === Number(r.reason.slice(5))) : undefined
    return {
      account: r.account, thread: r.thread, at: r.at, ...w, unread: !!r.unread, done: !!r.done, category: r.category, level: r.level, reason: r.reason,
      ...(rule ? { rule: `${rule.field} ${rule.op} ${rule.value}` } : {}), confidence: r.confidence, review: !!r.review, facts: facts(text), ...(r.category === 'money' ? { due: dueDate(text, reg.now()) } : {}),
    }
  }))
}

/** `box`: what needs the owner (default), one level, what waits for review, or everything. */
async function threads(reg: Registry, query: URLSearchParams) {
  const where = ['1 = 1']
  const args: (string | number)[] = []
  const add = (sql: string, v: string | number) => { where.push(sql); args.push(v) }
  const box = query.get('box') ?? 'all'
  if ((LEVELS as readonly string[]).includes(box)) add('level = ? AND done = 0', box)
  else if (box === 'review') where.push('review = 1 AND done = 0')
  else if (box === 'done') where.push('done = 1')
  else where.push('done = 0')
  if (query.get('account')) add('account = ?', query.get('account')!)
  if (query.get('category')) add('category = ?', query.get('category')!)
  if (Number(query.get('before'))) add('at < ?', Number(query.get('before')))
  const { results } = await reg.db.prepare(`SELECT * FROM mails WHERE ${where.join(' AND ')} ORDER BY at DESC LIMIT ${LIST + 1}`).bind(...args).all<Row>()
  return { mails: await listed(reg, results.slice(0, LIST), await rules(reg)), more: results.length > LIST }
}

async function view(reg: Registry) {
  const [accs, cons, counts, top] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM mail_accounts ORDER BY added_at'),
    reg.db.prepare('SELECT id, name, url, enabled FROM connections ORDER BY name'),
    reg.db.prepare('SELECT account, category, level, review, COUNT(*) AS n, SUM(unread) AS unread FROM mails WHERE done = 0 AND at >= ? GROUP BY account, category, level, review').bind(reg.now() - 86400),
    reg.db.prepare("SELECT * FROM mails WHERE done = 0 AND at >= ? AND level IN ('urgent','important') ORDER BY CASE level WHEN 'urgent' THEN 0 ELSE 1 END, at DESC LIMIT 8").bind(reg.now() - 86400),
  ])
  const own = await rules(reg)
  const gmail = (cons.results as { id: string; name: string; url: string; enabled: number }[]).filter((c) => appOf(c.url)?.id === 'gmail')
  const names = new Map(gmail.map((c) => [c.id, c.name]))
  const demo = demoMode(reg.env)
  return {
    accounts: await Promise.all((accs.results as Account[]).map(async (a) => ({
      id: a.connection, name: names.get(a.connection) ?? a.connection, kind: a.kind, jev: !!a.jev, synced_at: a.synced_at, error: a.error,
      stale: !a.synced_at || reg.now() - a.synced_at > 3 * EVERY, missing: demo ? [] : await missing(reg, a.connection),
    }))),
    free: gmail.filter((c) => c.enabled && !(accs.results as Account[]).some((a) => a.connection === c.id)).map((c) => ({ id: c.id, name: c.name })),
    jev_ready: (demo || hasJev(reg.env)) && (await reg.enabled('jev')),
    vault: /^[0-9a-f]{64}$/i.test(reg.env.ORBIT_VAULT_KEY?.trim() ?? ''),
    digest: { counts: counts.results as { account: string; category: Category; level: Level; review: number; n: number; unread: number }[], top: await listed(reg, top.results as Row[], own) },
    rules: own,
    keep_days: KEEP / 86400,
  }
}

/** The whole thread, straight from Google to the screen. Nothing of it is written down. */
async function open(reg: Registry, account: string, thread: string) {
  await mailbox(reg, account)
  const row = await reg.db.prepare('SELECT 1 FROM mails WHERE account = ? AND thread = ?').bind(account, thread).first()
  if (!row) throw new HttpError(404, 'not_found')
  const out = demoMode(reg.env) ? demoThread(reg.now(), thread) : await call(reg, account, 'get_thread', { threadId: thread, messageFormat: 'FULL_CONTENT' })
  return {
    messages: ((out.messages ?? []) as Message[]).slice(-30).map((m) => ({
      from: str(m.sender),
      to: (m.toRecipients ?? []).slice(0, 10).map((x) => str(x)),
      date: str(m.date, 40),
      subject: str(m.subject),
      body: str(m.plaintextBody, MAX_BODY),
      ...(typeof m.htmlBody === 'string' && m.htmlBody.trim() ? { html: str(m.htmlBody, MAX_HTML) } : {}),
      ...(typeof m.viewUrl === 'string' && /^https:\/\/mail\.google\.com\//.test(m.viewUrl) ? { url: str(m.viewUrl, 300) } : {}),
      cut: (m.plaintextBody?.length ?? 0) > MAX_BODY || (m.htmlBody?.length ?? 0) > MAX_HTML,
    })),
  }
}

/** How much of the kept mail a rule would catch, before it is saved. */
async function tryRule(reg: Registry, query: URLSearchParams) {
  const r = ruleInput({ ...Object.fromEntries(query), category: 'other', level: 'normal' })
  const { results } = await reg.db.prepare('SELECT * FROM mails ORDER BY at DESC LIMIT 200').all<Row>()
  const words = await Promise.all(results.map((row) => show(reg.env, row).catch(() => null)))
  const hit = words.filter((w): w is Words => !!w && matches(r, w))
  return { count: hit.length, of: results.length, examples: hit.slice(0, 5).map((w) => ({ from: w.from, subject: w.subject })) }
}

const reads: Read[] = [
  { path: /^threads$/, run: (reg, _, query) => threads(reg, query) },
  { path: /^try$/, run: (reg, _, query) => tryRule(reg, query) },
  { path: new RegExp(`^thread/${ID}/${THREAD}$`), run: (reg, [account, thread]) => open(reg, account, thread) },
]

const ok = () => json({ ok: true })

function ruleInput(b: Record<string, unknown>) {
  const value = str(b.value, 200).trim()
  if (!['from', 'domain', 'subject'].includes(b.field as string) || !['is', 'contains'].includes(b.op as string) || value.length < 2
    || !(CATEGORIES as readonly unknown[]).includes(b.category) || !(LEVELS as readonly unknown[]).includes(b.level)) throw new HttpError(400, 'invalid_input')
  return { field: b.field as Rule['field'], op: b.op as Rule['op'], value, category: b.category as Category, level: b.level as Level }
}

/** Sorts the kept mail again after the rules changed. Mail set by hand stays. */
async function resort(reg: Registry) {
  const own = await rules(reg)
  const { results } = await reg.db.prepare('SELECT * FROM mails WHERE manual = 0 ORDER BY at DESC LIMIT 200').all<Row>()
  const stmts: D1PreparedStatement[] = []
  for (const r of results) {
    const w = await show(reg.env, r).catch(() => null)
    if (!w) continue
    const hit = own.find((x) => matches(x, w))
    if (hit) stmts.push(reg.db.prepare('UPDATE mails SET category = ?, level = ?, reason = ?, confidence = NULL, review = 0 WHERE account = ? AND thread = ?').bind(hit.category, hit.level, `rule:${hit.id}`, r.account, r.thread))
  }
  if (stmts.length) await reg.db.batch(stmts)
}

const writes: Write[] = [
  // Reading a mailbox is a new permission, so it asks for the passkey.
  { method: 'POST', path: /^accounts$/, own: true, lock: 'mail.accounts', fresh: true, run: async (reg, _, req) => {
    const b = await body(req)
    if (b.kind !== 'personal' && b.kind !== 'work') throw new HttpError(400, 'invalid_input')
    const c = await reg.db.prepare('SELECT id, url FROM connections WHERE id = ?').bind(str(b.connection, 40)).first<{ id: string; url: string }>()
    if (!c || appOf(c.url)?.id !== 'gmail') throw new HttpError(400, 'invalid_input')
    await reg.db.prepare('INSERT INTO mail_accounts (connection, kind, added_at) VALUES (?,?,?) ON CONFLICT(connection) DO NOTHING').bind(c.id, b.kind, reg.now()).run()
    return ok()
  } },
  { method: 'PUT', path: new RegExp(`^accounts/${ID}$`), own: true, lock: 'mail.jev', fresh: async (reg, [id]) => !(await mailbox(reg, id)).jev, run: async (reg, [id], req) => {
    const a = await mailbox(reg, id)
    const { jev } = await body(req)
    if (typeof jev !== 'boolean') throw new HttpError(400, 'invalid_input')
    if (jev && a.kind === 'work') throw new HttpError(403, 'mail_work_no_jev')
    await reg.db.prepare('UPDATE mail_accounts SET jev = ? WHERE connection = ?').bind(jev ? 1 : 0, id).run()
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^accounts/${ID}$`), own: true, run: async (reg, [id]) => {
    await mailbox(reg, id)
    await reg.db.batch([
      reg.db.prepare('DELETE FROM mails WHERE account = ?').bind(id),
      reg.db.prepare('DELETE FROM mail_accounts WHERE connection = ?').bind(id),
      reg.db.prepare('DELETE FROM upstreams WHERE id = ?').bind(`gmail:${id}`),
    ])
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^accounts/${ID}/sync$`), own: true, run: async (reg, [id]) => {
    await syncNext(reg, await mailbox(reg, id))
    const { error } = await mailbox(reg, id)
    if (error) throw new HttpError(502, error)
    return ok()
  } },
  // Done, level and category live in Orbit only. Gmail is never changed.
  { method: 'PUT', path: new RegExp(`^thread/${ID}/${THREAD}$`), own: true, run: async (reg, [account, thread], req) => {
    const b = await body(req)
    const sets: string[] = []
    const args: (string | number)[] = []
    if (typeof b.done === 'boolean') { sets.push('done = ?'); args.push(b.done ? 1 : 0) }
    if ((LEVELS as readonly unknown[]).includes(b.level)) { sets.push('level = ?'); args.push(b.level as string) }
    if ((CATEGORIES as readonly unknown[]).includes(b.category)) { sets.push('category = ?'); args.push(b.category as string) }
    if (!sets.length) throw new HttpError(400, 'invalid_input')
    if (b.level !== undefined || b.category !== undefined) sets.push("manual = 1, review = 0, reason = 'manual', confidence = NULL")
    const r = await reg.db.prepare(`UPDATE mails SET ${sets.join(', ')} WHERE account = ? AND thread = ?`).bind(...args, account, thread).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  } },
  { method: 'POST', path: /^rules$/, own: true, run: async (reg, _, req) => {
    const r = ruleInput(await body(req))
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM mail_rules').first<{ n: number }>()
    if (n!.n >= 100) throw new HttpError(409, 'mail_rules_full')
    await reg.db.prepare('INSERT INTO mail_rules (field, op, value, category, level, created_at) VALUES (?,?,?,?,?,?)').bind(r.field, r.op, r.value, r.category, r.level, reg.now()).run()
    await resort(reg)
    return ok()
  } },
  { method: 'DELETE', path: /^rules\/(\d+)$/, own: true, run: async (reg, [id]) => {
    const r = await reg.db.prepare('DELETE FROM mail_rules WHERE id = ?').bind(id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  } },
]

/** One item per account and no subject anywhere: these also go to Telegram and into the log. */
async function attention(reg: Registry) {
  const [urgent, broken] = await reg.db.batch<any>([
    reg.db.prepare("SELECT m.account, c.name, a.kind, COUNT(*) AS n, MAX(m.at) AS last FROM mails m JOIN mail_accounts a ON a.connection = m.account JOIN connections c ON c.id = m.account WHERE m.level = 'urgent' AND m.done = 0 AND m.unread = 1 AND m.at > ? GROUP BY m.account").bind(reg.now() - 3 * 86400),
    reg.db.prepare("SELECT a.connection AS account, c.name, a.error FROM mail_accounts a JOIN connections c ON c.id = a.connection WHERE a.error <> '' AND c.enabled = 1"),
  ])
  const out: Item[] = (urgent.results as { account: string; name: string; kind: string; n: number }[]).map((r): Item => ({
    key: `mail:urgent:${r.account}`, module: 'mail', severity: 'danger',
    // Work mail says only how many, also in Telegram.
    ...(r.kind === 'work' ? { code: 'mail_urgent_work', params: { count: r.n } } : { code: 'mail_urgent', params: { name: r.name, count: r.n } }),
  }))
  for (const r of broken.results as { account: string; name: string; error: string }[]) out.push({ key: `mail:sync:${r.account}`, module: 'mail', severity: 'warn', code: 'mail_sync', params: { name: r.name } })
  return out
}

async function topologyPiece(reg: Registry): Promise<Piece> {
  const { results } = await reg.db.prepare('SELECT m.connection, m.synced_at, m.error, c.name FROM mail_accounts m JOIN connections c ON c.id = m.connection ORDER BY m.added_at').all<{ connection: string; synced_at: number; error: string; name: string }>()
  return {
    nodes: results.map((a) => ({ id: `account:${a.connection}`, kind: 'account', name: a.name, icon: 'gmail', mark: a.error ? 'warn' : a.synced_at ? 'ok' : 'unknown', at: a.synced_at, href: '/mail' })),
    edges: results.map((a) => ({ from: 'module:mail', to: `account:${a.connection}`, kind: 'depends' })),
  }
}

export const mail: Module = {
  topology: topologyPiece,
  id: 'mail',
  category: 'email',
  sources: () => [source],
  read: view,
  reads,
  writes,
  attention,
  settled: async () => 'ok',
  // Urgent mail and a mailbox that stopped syncing reach Telegram unless the owner says no.
  alerts: true,
}

const SAMPLES: [string, string, string, string[]][] = [
  ['Google <no-reply@accounts.google.com>', 'Security alert: new sign-in on Mac', 'If this was you, you do not need to do anything.', ['UNREAD']],
  ['GitHub <notifications@github.com>', '[adit/orbit] Run failed: deploy on main', 'The job deploy failed in 2m 14s.', ['UNREAD']],
  ['Biznet <billing@biznet.example>', 'Invoice jatuh tempo 28 Des', 'Tagihan Rp 375.000 jatuh tempo 28 Desember 2026.', ['UNREAD', 'IMPORTANT']],
  ['Rani <rani@example.com>', 'Lunch next week?', 'Are you free on Tuesday? There is a new place near the office.', ['CATEGORY_PERSONAL']],
  ['Dev Weekly <newsletter@devweekly.example>', 'Issue 214: edge databases', 'Five articles about SQLite at the edge.', ['CATEGORY_UPDATES']],
  ['Toko <promo@shop.example>', 'Year-end sale, up to 70%', 'Ends Sunday.', ['CATEGORY_PROMOTIONS']],
  ['Someone <contact@unknown.example>', 'About your project', 'I saw your portfolio and have a question.', ['UNREAD']],
]
const sampleAt = (now: number, i: number) => new Date((now - (now % 3600) - i * 5400) * 1000).toISOString()
const demoThreads = (now: number, account: string) => ({ threads: SAMPLES.map(([sender, subject, snippet, labelIds], i): Thread => ({ id: `demo-${account}-${i}`.slice(0, 64), messages: [{ sender, subject, snippet, labelIds, date: sampleAt(now, i) }] })) })
const demoHtml = (i: number, subject: string, snippet: string) => {
  if (i === 0) return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;color:#111318"><div style="padding:20px 24px;border:1px solid #e2e5ee;border-radius:12px"><div style="display:inline-block;padding:3px 10px;border-radius:99px;background:#fde8e4;color:#a83517;font-size:12px;font-weight:600;margin-bottom:12px">Security Alert</div><h2 style="margin:0 0 8px;font-size:20px;line-height:1.3">${subject}</h2><p style="margin:0 0 16px;color:#4c505e;line-height:1.6">${snippet}</p><table style="width:100%;border-collapse:collapse;font-size:13px;margin:16px 0"><tr><td style="padding:8px 0;color:#626675;border-top:1px solid #eceef4">Device</td><td style="padding:8px 0;text-align:right;font-weight:600;border-top:1px solid #eceef4">MacBook Pro · macOS</td></tr><tr><td style="padding:8px 0;color:#626675;border-top:1px solid #eceef4">Location</td><td style="padding:8px 0;text-align:right;font-weight:600;border-top:1px solid #eceef4">Jakarta, Indonesia</td></tr></table><a href="https://example.com/security" style="display:inline-block;padding:10px 18px;background:#2c4cfd;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px">Check activity</a></div></div>`
  if (i === 1) return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;color:#111318"><h2 style="margin:0 0 8px;font-size:18px">${subject}</h2><p style="margin:0 0 14px;color:#4c505e">${snippet}</p><div style="background:#f6f7fb;border:1px solid #e2e5ee;border-radius:10px;padding:14px 16px;font-family:ui-monospace,monospace;font-size:12px;line-height:1.6"><div><strong>Workflow:</strong> deploy.yml</div><div><strong>Branch:</strong> main</div><div><strong>Status:</strong> <span style="color:#c2401f;font-weight:700">Failed in 2m 14s</span></div></div><p style="margin:16px 0 0"><a href="https://example.com/actions" style="color:#2c4cfd;font-weight:600">View workflow run &rarr;</a></p></div>`
  if (i === 2) return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;color:#111318"><h2 style="margin:0 0 6px;font-size:18px">${subject}</h2><p style="margin:0 0 16px;color:#4c505e">${snippet}</p><table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="border-bottom:2px solid #e2e5ee;text-align:left"><th style="padding:8px 0">Item</th><th style="padding:8px 0;text-align:right">Amount</th></tr></thead><tbody><tr style="border-bottom:1px solid #eceef4"><td style="padding:10px 0">Biznet Home 250 Mbps (Dec 2026)</td><td style="padding:10px 0;text-align:right">Rp 375.000</td></tr><tr><td style="padding:12px 0;font-weight:700">Total due 28 Dec 2026</td><td style="padding:12px 0;text-align:right;font-weight:700;color:#2c4cfd">Rp 375.000</td></tr></tbody></table></div>`
  return `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;color:#111318;line-height:1.6"><p>${snippet}</p><p style="color:#626675;font-size:13px">This is sample formatted email content. Real messages are fetched live from Gmail and are never stored.</p></div>`
}
const demoThread = (now: number, thread: string) => {
  const i = Number(thread.split('-').at(-1)) || 0
  const [sender, subject, snippet] = SAMPLES[i] ?? SAMPLES[0]
  return {
    messages: [{
      sender,
      subject,
      toRecipients: ['you@example.com'],
      date: sampleAt(now, i),
      plaintextBody: `${snippet}\n\nThis is sample text. Real bodies are fetched from Gmail when you open a mail and are never stored.\nhttps://example.com/settings`,
      htmlBody: demoHtml(i, subject, snippet),
      viewUrl: `https://mail.google.com/mail/u/0/#inbox/${thread}`,
    }],
  }
}
