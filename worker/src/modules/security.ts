// Security Center: one ranked list of what is wrong, and how much of it could be checked.
// It never fixes anything. A finding goes away when a complete check no longer sees it.
import { demoMode, type Env } from '../env.ts'
import type { Item, Module, Registry, Settled, Write } from '../registry.ts'
import { choice } from '../settings.ts'
import { body, HttpError, json, sha256, token } from '../util.ts'
import { createCard } from './kanban.ts'
import { compare, type Exposure, rank, type Rule, type Tier } from '../security/rules.ts'
import { cloudflareChecks, dependabot, jevTriage, orbitSignIns, selfAudit, signals } from '../security/sources.ts'
import { today } from './renewal.ts'

const useJev = choice('modules.security.jev', { options: [true, false], default: true })
const SHOWN = 300
const ALERTS = 10

type Row = {
  fp: string; check_id: string; target_kind: string; target: string; kind: any; severity: any; title: string; location: string; fix: string; advisory: string; cve: string
  package: string; port: number; epss: number | null; kev: number; scope: string; state: string; first_seen: number; last_seen: number; resolved_at: number | null; jev_tier: string; card_id: string
}
export type Shown = Omit<Row, 'jev_tier' | 'kev'> & { kev: boolean; tier: Tier; rule: Rule; exposure: Exposure; muted: { reason: string; until: number } | null }
export type Coverage = { check: string; target: string; ok_at: number; tried_at: number; error: string; tool: string; fresh: boolean }

/** A target that was never given one counts as what its kind usually is. */
const usual = (kind: string): Exposure => (kind === 'orbit' ? 'public' : 'local')

export function findings(reg: Registry, where = "state = 'open'"): Promise<Shown[]> {
  return reg.memo(`findings:${where}`, () => readFindings(reg, where))
}

async function readFindings(reg: Registry, where: string): Promise<Shown[]> {
  const now = reg.now()
  const [rows, mutes, targets, kevRow] = await reg.db.batch<any>([
    reg.db.prepare(`SELECT * FROM sec_findings WHERE ${where}`),
    reg.db.prepare('SELECT fp, reason, until FROM sec_mutes WHERE until > ?').bind(now),
    reg.db.prepare('SELECT name, exposure FROM sec_targets'),
    reg.db.prepare("SELECT value FROM sec_meta WHERE key = 'kev'"),
  ])
  const muted = new Map((mutes.results as { fp: string; reason: string; until: number }[]).map(({ fp, ...m }) => [fp, m]))
  const reach = new Map((targets.results as { name: string; exposure: Exposure }[]).map((t) => [t.name, t.exposure]))
  const kev = new Set<string>(JSON.parse((kevRow.results[0] as { value?: string } | undefined)?.value ?? '[]'))
  const seen = new Set<string>()
  const out: Shown[] = []
  for (const { jev_tier, ...r } of rows.results as Row[]) {
    // The same advisory from GitHub and from the own scan is one problem.
    if (r.advisory) {
      const same = `${r.target}|${r.package}|${r.advisory}|${r.location}`
      if (seen.has(same)) continue
      seen.add(same)
    }
    const known = r.kev || kev.has(r.cve) ? 1 : 0
    const ranked = rank({ ...r, kev: known, jev_tier }, now)
    out.push({ ...r, kev: !!known, ...ranked, exposure: reach.get(r.target) ?? usual(r.target_kind), muted: muted.get(r.fp) ?? null })
  }
  return out.sort(compare)
}

/**
 * Every check that should be running. One that never ran is listed too, so that a scanner that
 * was never set up shows as unknown and not as fine.
 */
export function coverage(reg: Registry): Promise<Coverage[]> {
  return reg.memo('coverage', () => readCoverage(reg))
}

async function readCoverage(reg: Registry): Promise<Coverage[]> {
  const now = reg.now()
  const [rows, machines] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM sec_coverage ORDER BY check_id, target'),
    reg.db.prepare('SELECT id, scan FROM machines WHERE enabled = 1'),
  ])
  const out: Coverage[] = (rows.results as any[]).map((r) => ({ check: r.check_id, target: r.target, ok_at: r.ok_at, tried_at: r.tried_at, error: r.error, tool: r.tool, fresh: !!r.ok_at && now - r.ok_at <= r.max_age }))
  const has = (check: string, target?: string) => out.some((c) => c.check === check && (target === undefined || c.target === target))
  const missing = (check: string, target: string, error: string) => out.push({ check, target, ok_at: 0, tried_at: 0, error, tool: '', fresh: false })
  const list = machines.results as { id: string; scan: string }[]
  const offered = list.flatMap((m) => (m.scan ? (JSON.parse(m.scan) as string[]) : []))
  if (!has('dependabot') && !reg.env.ORBIT_GITHUB_TOKEN && !demoMode(reg.env)) missing('dependabot', '*', 'no_github_token')
  for (const check of ['deps', 'secrets']) if (!has(check)) missing(check, '*', offered.includes(check) ? 'never_ran' : 'scanner_not_set_up')
  if (!has('exposed')) missing('exposed', '*', offered.includes('exposed') ? 'never_ran' : 'scanner_not_set_up')
  for (const m of list) {
    const does = m.scan ? (JSON.parse(m.scan) as string[]) : []
    for (const check of ['updates', 'ports']) if (!has(check, m.id)) missing(check, m.id, does.includes(check) ? 'never_ran' : 'scanner_not_set_up')
  }
  return out
}

export function verdict(open: Shown[], checks: Coverage[]) {
  if (open.some((f) => !f.muted && f.tier !== 'later')) return 'exposed' as const
  return checks.length && checks.every((c) => c.fresh) ? 'clear' as const : 'unknown' as const
}

async function view(reg: Registry) {
  const open = await findings(reg)
  const checks = await coverage(reg)
  const shown = open.filter((f) => !f.muted)
  const counts = { now: 0, week: 0, later: 0 }
  for (const f of shown) counts[f.tier]++
  const [days, fixed, targets, inventory, secrets, steps, tripwires, fixedRows] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM sec_days ORDER BY day DESC LIMIT 30'),
    reg.db.prepare("SELECT resolved_at - first_seen AS took FROM sec_findings WHERE state = 'fixed' AND resolved_at > ? ORDER BY took").bind(reg.now() - 90 * 86400),
    reg.db.prepare('SELECT DISTINCT target, target_kind FROM sec_findings UNION SELECT target, \'repo\' FROM sec_inventory'),
    reg.db.prepare('SELECT target, seen_at, json_array_length(data) AS n FROM sec_inventory ORDER BY target'),
    reg.db.prepare('SELECT * FROM sec_secrets ORDER BY (exposed_at > rotated_at) DESC, name'),
    reg.db.prepare('SELECT playbook, step, done_at FROM sec_steps'),
    reg.db.prepare('SELECT substr(token_hash, 1, 12) AS id, label, created_at, hit_at FROM sec_tripwires ORDER BY created_at'),
    reg.db.prepare("SELECT title, target, package, kind, resolved_at FROM sec_findings WHERE state = 'fixed' ORDER BY resolved_at DESC LIMIT 20"),
  ])
  const took = (fixed.results as { took: number }[]).map((r) => r.took)
  const exposures = new Map((await reg.db.prepare('SELECT name, exposure FROM sec_targets').all<{ name: string; exposure: Exposure }>()).results.map((t) => [t.name, t.exposure]))
  return {
    verdict: verdict(open, checks), counts, muted: open.filter((f) => f.muted), findings: shown.slice(0, SHOWN), total: shown.length, coverage: checks,
    fixed: fixedRows.results, median_fix: took.length ? took[Math.floor(took.length / 2)] : null, days: (days.results as object[]).reverse(),
    targets: (targets.results as { target: string; target_kind: string }[]).filter((t) => t.target_kind !== 'orbit').map((t) => ({ name: t.target, kind: t.target_kind, exposure: exposures.get(t.target) ?? usual(t.target_kind) })),
    inventory: inventory.results, secrets: secrets.results, steps: steps.results, tripwires: tripwires.results,
  }
}

/** One row a day for the trend, written when a count changed. */
async function keepDay(reg: Registry) {
  const c = { now: 0, week: 0, later: 0 }
  for (const f of await findings(reg)) if (!f.muted) c[f.tier]++
  await reg.db.prepare(`INSERT INTO sec_days VALUES (?,?,?,?) ON CONFLICT(day) DO UPDATE SET now = excluded.now, week = excluded.week, later = excluded.later
    WHERE now <> excluded.now OR week <> excluded.week OR later <> excluded.later`).bind(today(reg.now()), c.now, c.week, c.later).run()
}

/** Messages carry what kind of thing it is, never which package, file or address. */
async function attention(reg: Registry): Promise<Item[]> {
  // What another module already raised stays that module's message, so it is never told twice.
  const open = (await findings(reg)).filter((f) => !f.muted && f.check_id !== 'signals')
  const out: Item[] = []
  for (const f of open.filter((f) => f.tier === 'now').slice(0, ALERTS)) out.push({ key: `security:now:${f.fp}`, module: 'security', severity: 'danger', code: `sec_${f.rule}`, params: {} })
  const week = open.filter((f) => f.tier === 'week').length
  if (week) out.push({ key: 'security:week', module: 'security', severity: 'warn', code: 'sec_week', params: { count: week } })
  // Only checks that worked before. One that was never set up is shown on the page, not sent.
  const lost = (await coverage(reg)).filter((c) => !c.fresh && c.ok_at).length
  if (lost) out.push({ key: 'security:gap', module: 'security', severity: 'warn', code: 'sec_gap', params: { count: lost } })
  return out
}

async function settled(reg: Registry, key: string): Promise<Settled> {
  if (key === 'security:week') return (await findings(reg)).some((f) => !f.muted && f.tier === 'week' && f.check_id !== 'signals') ? 'unknown' : 'ok'
  if (key === 'security:gap') return (await coverage(reg)).some((c) => !c.fresh && c.ok_at) ? 'unknown' : 'ok'
  const r = await reg.db.prepare('SELECT state FROM sec_findings WHERE fp = ?').bind(key.slice('security:now:'.length)).first<{ state: string }>()
  return !r || r.state === 'gone' ? 'gone' : r.state === 'fixed' ? 'ok' : 'gone'
}

function sources(env: Env) {
  const out = [
    { name: 'security', interval: 1800, cost: 2, staleAfter: 5400, fetch: async (reg: Registry) => {
      await signals(reg)
      await selfAudit(reg)
      await orbitSignIns(reg)
      reg.forget()
      await keepDay(reg)
      return { payload: null, at: reg.now() }
    } },
    { name: 'security-jev', interval: 3600, cost: 4, staleAfter: 3 * 3600, due: async (reg: Registry) => (await reg.setting(useJev)) && !!(env.ORBIT_JEV_KEY || demoMode(env)), fetch: async (reg: Registry) => {
      await jevTriage(reg)
      return { payload: null, at: reg.now() }
    } },
  ] as import('../registry.ts').Source[]
  if (env.ORBIT_GITHUB_TOKEN && !demoMode(env)) out.push({ name: 'security-dependabot', interval: 900, cost: 20, staleAfter: 3 * 3600, fetch: async (reg) => {
    const last = (await reg.state({ name: 'security-dependabot', interval: 900, staleAfter: 3 * 3600 })).payload as { cursor?: number } | undefined
    return { payload: await dependabot(reg, last?.cursor ?? 0), at: reg.now() }
  } })
  if (env.ORBIT_CF_TOKEN && !demoMode(env)) out.push({ name: 'security-zones', interval: 86400, cost: 34, staleAfter: 2 * 86400, fetch: async (reg) => {
    await cloudflareChecks(reg)
    return { payload: null, at: reg.now() }
  } })
  return out
}

const text = (v: unknown, max: number) => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > max) throw new HttpError(400, 'invalid_input')
  return s
}
const ok = () => json({ ok: true })
const FP = '([0-9a-f]{24})'

async function one(reg: Registry, fp: string) {
  const f = (await findings(reg, "state = 'open'")).find((x) => x.fp === fp) ?? (await findings(reg)).find((x) => x.fp === fp)
  if (!f) throw new HttpError(404, 'not_found')
  return f
}

/** Words for the card. The harness that takes it up reads nothing but this. */
export const cardFor = (f: Shown) => ({
  title: `Fix: ${f.package || f.title}${f.target_kind === 'repo' ? ` in ${f.target}` : ` on ${f.target}`}`.slice(0, 200),
  prompt: [
    `Security finding in ${f.target}.`, `Problem: ${f.title}`, f.advisory && `Advisory: ${f.advisory}${f.cve ? ` (${f.cve})` : ''}`, f.package && `Package: ${f.package}`,
    f.location && `Where: ${f.location}`, f.fix && `Fixed in: ${f.fix}`,
    f.kind === 'secret' ? 'Never print the secret. Remove it from the code and say which credential the owner has to rotate.' : 'Upgrade only what is needed, run the checks of the repository and open a pull request. Do not merge it.',
  ].filter(Boolean).join('\n'),
  acceptance: 'The next complete security scan no longer reports this finding.',
  status: 'todo', labels: ['security'],
})

/** Asks every computer that scans to do it now. */
async function scanNow(reg: Registry) {
  const { results } = await reg.db.prepare("SELECT id FROM machines WHERE enabled = 1 AND scan <> ''").all<{ id: string }>()
  if (!results.length) throw new HttpError(409, 'no_scanner')
  let asked = 0
  for (const m of results) {
    const res = await reg.env.LINK?.get(reg.env.LINK.idFromName(m.id)).fetch('https://link/scan', { method: 'POST' })
    if ((await res?.json<{ ok: boolean }>())?.ok) asked++
  }
  if (!asked) throw new HttpError(409, 'machine_offline')
  return json({ ok: true, asked })
}

const writes: Write[] = [
  // Hiding a finding lowers what Orbit tells you, so an open screen is not enough.
  { method: 'POST', path: new RegExp(`^findings/${FP}/mute$`), own: true, lock: 'security.mute', fresh: true, run: async (reg, [fp], req) => {
    const b = await body(req)
    const reason = text(b.reason, 200)
    const days = Number(b.days)
    if (![7, 30, 90].includes(days)) throw new HttpError(400, 'invalid_input')
    await one(reg, fp)
    await reg.db.prepare('INSERT INTO sec_mutes VALUES (?,?,?,?) ON CONFLICT(fp) DO UPDATE SET reason = excluded.reason, until = excluded.until').bind(fp, reason, reg.now() + days * 86400, reg.now()).run()
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^findings/${FP}/mute$`), own: true, run: async (reg, [fp]) => {
    await reg.db.prepare('DELETE FROM sec_mutes WHERE fp = ?').bind(fp).run()
    return ok()
  } },
  { method: 'POST', path: new RegExp(`^findings/${FP}/card$`), own: true, run: async (reg, [fp], req) => {
    if (!(await reg.enabled('kanban'))) throw new HttpError(403, 'module_off')
    const f = await one(reg, fp)
    if (f.card_id && (await reg.db.prepare('SELECT 1 FROM cards WHERE id = ?').bind(f.card_id).first())) throw new HttpError(409, 'card_exists')
    const card = await createCard(reg, 'owner', text((await body(req)).board, 40), cardFor(f))
    await reg.db.prepare('UPDATE sec_findings SET card_id = ? WHERE fp = ?').bind(card, fp).run()
    return json({ ok: true, card })
  } },
  { method: 'POST', path: /^scan$/, own: true, run: async (reg) => scanNow(reg) },
  { method: 'PUT', path: /^targets$/, own: true, run: async (reg, _, req) => {
    const b = await body(req)
    if (!['public', 'tailnet', 'local'].includes(b.exposure as string)) throw new HttpError(400, 'invalid_input')
    await reg.db.prepare('INSERT INTO sec_targets VALUES (?,?) ON CONFLICT(name) DO UPDATE SET exposure = excluded.exposure').bind(text(b.name, 100), b.exposure).run()
    return ok()
  } },
  { method: 'POST', path: /^secrets$/, own: true, run: async (reg, _, req) => {
    const b = await body(req)
    await reg.db.prepare('INSERT INTO sec_secrets (name, place) SELECT ?, ? WHERE (SELECT COUNT(*) FROM sec_secrets) < 200').bind(text(b.name, 80), text(b.place, 120)).run()
    await selfAudit(reg)
    return ok()
  } },
  { method: 'POST', path: /^secrets\/(\d+)\/(exposed|rotated)$/, own: true, run: async (reg, [id, what]) => {
    const r = await reg.db.prepare(`UPDATE sec_secrets SET ${what === 'exposed' ? 'exposed_at' : 'rotated_at'} = ? WHERE id = ?`).bind(reg.now(), id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    await selfAudit(reg)
    return ok()
  } },
  { method: 'DELETE', path: /^secrets\/(\d+)$/, own: true, run: async (reg, [id]) => {
    await reg.db.prepare('DELETE FROM sec_secrets WHERE id = ?').bind(id).run()
    await selfAudit(reg)
    return ok()
  } },
  { method: 'POST', path: /^playbooks\/(laptop|token|server)\/([a-z_]{1,30})$/, own: true, run: async (reg, [playbook, step], req) => {
    const done = (await body(req)).done === true
    await (done ? reg.db.prepare('INSERT OR IGNORE INTO sec_steps VALUES (?,?,?)').bind(playbook, step, reg.now()) : reg.db.prepare('DELETE FROM sec_steps WHERE playbook = ? AND step = ?').bind(playbook, step)).run()
    return ok()
  } },
  { method: 'DELETE', path: /^playbooks\/(laptop|token|server)$/, own: true, run: async (reg, [playbook]) => {
    await reg.db.prepare('DELETE FROM sec_steps WHERE playbook = ?').bind(playbook).run()
    return ok()
  } },
  // The token is shown once. Orbit keeps only its hash.
  { method: 'POST', path: /^tripwires$/, own: true, lock: 'security.tripwires', fresh: true, run: async (reg, _, req) => {
    const label = text((await body(req)).label, 80)
    const secret = token()
    const r = await reg.db.prepare('INSERT INTO sec_tripwires (token_hash, label, created_at) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM sec_tripwires) < 10').bind(sha256(secret), label, reg.now()).run()
    if (r.meta.changes !== 1) throw new HttpError(409, 'too_many')
    return json({ ok: true, token: secret })
  } },
  { method: 'DELETE', path: /^tripwires\/([0-9a-f]{12})$/, own: true, lock: 'security.tripwires', fresh: true, run: async (reg, [id]) => {
    await reg.db.batch([
      reg.db.prepare("UPDATE sec_findings SET state = 'gone', resolved_at = ?1 WHERE check_id = 'tripwire' AND location = (SELECT label FROM sec_tripwires WHERE substr(token_hash, 1, 12) = ?2)").bind(reg.now(), id),
      reg.db.prepare('DELETE FROM sec_tripwires WHERE substr(token_hash, 1, 12) = ?').bind(id),
    ])
    return ok()
  } },
]

export const security: Module = {
  id: 'security',
  category: 'security',
  alerts: true,
  sources,
  read: view,
  reads: [{ path: /^packages$/, run: async (reg, _, query) => {
    const q = (query.get('q') ?? '').trim().slice(0, 80)
    if (q.length < 2) return { packages: [], findings: [] }
    // A CVE or advisory is looked up in the findings, anything else in what the repositories use.
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
    const { results } = await reg.db.prepare(`SELECT target, json_extract(p.value, '$[0]') AS ecosystem, json_extract(p.value, '$[1]') AS name, json_extract(p.value, '$[2]') AS version, json_extract(p.value, '$[3]') AS scope
      FROM sec_inventory, json_each(sec_inventory.data) AS p WHERE json_extract(p.value, '$[1]') LIKE ? ESCAPE '\\' ORDER BY name, target LIMIT 100`).bind(like).all()
    const id = q.toUpperCase()
    return { packages: results, findings: (await findings(reg)).filter((f) => f.cve === id || f.advisory.toUpperCase() === id || f.package.toLowerCase().includes(q.toLowerCase())).slice(0, 50) }
  } }],
  writes,
  attention,
  settled,
  settings: [useJev],
  samples: async (reg): Promise<Record<string, number>> => {
    const open = (await findings(reg)).filter((f) => !f.muted)
    return { 'security.now': open.filter((f) => f.tier === 'now').length }
  },
}
