// The checks Orbit runs itself: dependency alerts from GitHub, what other modules already
// know, how safely Orbit is set up, and the settings of the Cloudflare zones. All read only.
import { askJev, hasKey, sure } from '../jev.ts'
import { latestGood } from '../backup.ts'
import { demoMode } from '../env.ts'
import { getJSON, StatusError } from '../modules/fetch.ts'
import type { Registry } from '../registry.ts'
import { rank } from './rules.ts'
import { type Finding, finding, ingest, type Report } from './store.ts'

const GITHUB = 'https://api.github.com'
const CF = 'https://api.cloudflare.com/client/v4'
/** Repositories per run. With the list that is well under the subrequest limit. */
const BATCH = 8
const REPOS_MAX_AGE = 6 * 3600

const report = (check: string, target: string, kind: Report['kind'], maxAge: number, findings: Partial<Finding>[], over: Partial<Report> = {}): Report => ({
  check, target, kind, maxAge, ok: true, complete: true, error: '', tool: 'orbit',
  findings: findings.map((f) => finding({ location: '', fix: '', ...f })).filter((f): f is Finding => !!f), ...over,
})

export const knownExploited = async (reg: Registry) =>
  new Set<string>(JSON.parse((await reg.db.prepare("SELECT value FROM sec_meta WHERE key = 'kev'").first<{ value: string }>())?.value ?? '[]'))

type Alert = {
  dependency: { package: { ecosystem: string; name: string }; manifest_path: string; scope?: string | null }
  security_advisory: { ghsa_id: string; cve_id?: string | null; severity: string; summary: string; epss?: { percentage?: number } | null }
  security_vulnerability: { first_patched_version?: { identifier: string } | null }
}

export function fromAlert(a: Alert, kev: Set<string>): Partial<Finding> {
  const { name, ecosystem } = a.dependency.package
  const cve = a.security_advisory.cve_id ?? ''
  return {
    key: `${ecosystem}/${name}/${a.security_advisory.ghsa_id}/${a.dependency.manifest_path}`, kind: a.security_advisory.ghsa_id.startsWith('MAL-') ? 'malware' : 'vuln',
    severity: (a.security_advisory.severity === 'moderate' ? 'medium' : a.security_advisory.severity) as Finding['severity'], title: a.security_advisory.summary,
    location: a.dependency.manifest_path, fix: a.security_vulnerability.first_patched_version?.identifier ?? '', advisory: a.security_advisory.ghsa_id, cve, package: name,
    epss: a.security_advisory.epss?.percentage ?? null, kev: kev.has(cve) ? 1 : 0, scope: a.dependency.scope === 'development' ? 'development' : a.dependency.scope === 'runtime' ? 'runtime' : '',
  }
}

/** A few repositories per run, so that all of them come round without reaching any limit. */
export async function dependabot(reg: Registry, cursor: number) {
  const get = <T>(path: string) => getJSON<T>(reg, GITHUB + path, reg.env.ORBIT_GITHUB_TOKEN!, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'orbit' })
  const all = (await get<{ full_name: string; archived: boolean; fork: boolean }[]>('/user/repos?affiliation=owner&sort=full_name&per_page=100'))
    .filter((r) => !r.archived && !r.fork).map((r) => r.full_name)
  const start = cursor < all.length ? cursor : 0
  const kev = await knownExploited(reg)
  for (const repo of all.slice(start, start + BATCH)) {
    try {
      const alerts = await get<Alert[]>(`/repos/${repo}/dependabot/alerts?state=open&per_page=100`)
      await ingest(reg.db, reg.now(), report('dependabot', repo, 'repo', REPOS_MAX_AGE, alerts.map((a) => fromAlert(a, kev)), { complete: alerts.length < 100 }))
    } catch (e) {
      if (!(e instanceof StatusError) || (e.status !== 403 && e.status !== 404)) throw new Error(`security dependabot ${repo}: ${(e as Error).message}`)
      // Switched off, or the token may not look. Either way nobody is watching this repository.
      await ingest(reg.db, reg.now(), report('dependabot', repo, 'repo', REPOS_MAX_AGE, [], { ok: false, complete: false, error: 'dependabot_unavailable' }))
      await ingest(reg.db, reg.now(), report('repo_settings', repo, 'repo', REPOS_MAX_AGE, [{ key: 'dependabot_off', kind: 'posture', severity: 'high', title: 'dependabot_off' }]))
      continue
    }
    await ingest(reg.db, reg.now(), report('repo_settings', repo, 'repo', REPOS_MAX_AGE, []))
  }
  // A repository that was removed or archived is no longer watched.
  if (all.length < 100) {
    await reg.db.batch([
      reg.db.prepare("UPDATE sec_findings SET state = 'gone', resolved_at = ?1 WHERE check_id IN ('dependabot', 'repo_settings') AND state = 'open' AND target NOT IN (SELECT value FROM json_each(?2))").bind(reg.now(), JSON.stringify(all)),
      reg.db.prepare("DELETE FROM sec_coverage WHERE check_id IN ('dependabot', 'repo_settings') AND target NOT IN (SELECT value FROM json_each(?))").bind(JSON.stringify(all)),
    ])
  }
  return { cursor: start + BATCH < all.length ? start + BATCH : 0, repos: all }
}

/** Codes that other modules already raise and that are about safety. Orbit does not work them out twice. */
const SIGNALS: Record<string, 'expiry' | 'posture'> = {
  cert_expiry: 'expiry', cert_expired: 'expiry', token_expiry: 'expiry', key_expiry: 'expiry', renewal_due: 'expiry', renewal_today: 'expiry', renewal_overdue: 'expiry',
  vault_leaked: 'posture', vault_leaks_never: 'posture', vault_leaks_old: 'posture', vault_rotate_due: 'posture', vault_rotate_today: 'posture', vault_rotate_overdue: 'posture',
  db_backup_failed: 'posture', db_backup_unreadable: 'posture',
}
const WATCHED = ['apps', 'cloudflare', 'devices', 'renewal', 'vault', 'databases']

export async function signals(reg: Registry) {
  const open = await reg.open()
  const off = await reg.disabled()
  for (const id of WATCHED) {
    const module = reg.module(id)
    if (!module || off.has(id)) continue
    const states = await Promise.all(module.sources(reg.env).map((s) => reg.state(s)))
    // A module whose data is old can not say that something is fine.
    const bad = states.find((s) => s.state === 'stale' || (s.state === 'never' && s.error))
    const found = open.filter((i) => i.module === id && SIGNALS[i.code]).map((i): Partial<Finding> => ({
      key: i.key, kind: SIGNALS[i.code], severity: i.severity === 'danger' ? 'high' : 'medium', title: i.code, location: String(i.params.name ?? ''),
    }))
    await ingest(reg.db, reg.now(), report('signals', id, 'orbit', 3 * 3600, found, bad ? { ok: false, complete: false, error: 'source_stale' } : {}))
  }
}

export async function selfAudit(reg: Registry) {
  const now = reg.now()
  const found: Partial<Finding>[] = []
  const weak = (key: string, severity: Finding['severity'], title: string, location = '') => found.push({ key: `${key}:${location}`, kind: 'posture', severity, title, location })
  const [keys, tokens, machines, secrets] = await reg.db.batch<any>([
    reg.db.prepare('SELECT COUNT(*) AS n FROM credentials'),
    reg.db.prepare('SELECT label, used_at, created_at FROM agent_tokens WHERE revoked_at = 0'),
    reg.db.prepare('SELECT name, terminals, manage, runs FROM machines WHERE enabled = 1'),
    reg.db.prepare('SELECT id, name, place FROM sec_secrets WHERE exposed_at > rotated_at'),
  ])
  if (keys.results[0].n < 2) weak('passkey', 'medium', 'one_passkey')
  for (const t of tokens.results) if (now - (t.used_at || t.created_at) > 30 * 86400) weak('token', 'medium', 'idle_token', t.label)
  for (const m of machines.results) {
    if (m.terminals) weak('terminals', 'low', 'terminals_on', m.name)
    if (m.manage === 'direct') weak('manage', 'medium', 'link_editable', m.name)
    if (m.runs.includes('"full"')) weak('runs', 'medium', 'full_runs', m.name)
  }
  for (const s of secrets.results) found.push({ key: `secret:${s.id}`, kind: 'secret', severity: 'critical', title: 'not_rotated', location: `${s.name} · ${s.place}` })
  await ingest(reg.db, now, report('orbit', 'orbit', 'orbit', 3 * 3600, found))

  // The backup module reads each copy back every day, which is the restore drill.
  const good = await latestGood(reg)
  if (good.length) {
    const checked = Math.min(...good.map((r) => r.checked_at ?? 0))
    await ingest(reg.db, now, report('restore', 'orbit', 'orbit', 2 * 86400,
      good.filter((r) => r.check_ok === 0).map((r) => ({ key: r.source, kind: 'posture' as const, severity: 'high' as const, title: 'restore_failed', location: r.source_name })),
      checked && now - checked < 2 * 86400 ? {} : { ok: false, complete: false, error: 'backup_not_checked' }))
  }
}

type Envelope<T> = { success: boolean; result: T }
/** Services where a name that points at nothing can often be taken by somebody else. */
const CLAIMABLE = /\.(github\.io|herokuapp\.com|azurewebsites\.net|vercel-dns\.com|netlify\.app|s3\.amazonaws\.com|pages\.dev|fly\.dev)\.?$/i

/** Zone settings, names that could be taken over, and failed sign-ins at Cloudflare Access. */
export async function cloudflareChecks(reg: Registry) {
  const get = async <T>(path: string) => (await getJSON<Envelope<T>>(reg, CF + path, reg.env.ORBIT_CF_TOKEN!)).result
  const zones = await get<{ id: string; name: string }[]>('/zones?per_page=10')
  let lookups = 0
  for (const z of zones.slice(0, 3)) {
    const found: Partial<Finding>[] = []
    const add = (key: string, severity: Finding['severity'], location = '') => found.push({ key: `${key}:${location}`, kind: 'posture', severity, title: key, location: location || z.name })
    let error = ''
    const read = async <T>(path: string) => {
      try {
        return await get<T>(`/zones/${encodeURIComponent(z.id)}${path}`)
      } catch (e) {
        // A missing permission must not look like a safe setting.
        error = `no_permission ${path.split('?')[0]}`
        return null
      }
    }
    const setting = async (id: string) => (await read<{ value: string }>(`/settings/${id}`))?.value
    const ssl = await setting('ssl')
    if (ssl === 'off' || ssl === 'flexible') add('ssl_weak', 'high')
    const tls = await setting('min_tls_version')
    if (tls === '1.0' || tls === '1.1') add('tls_old', 'medium')
    if ((await setting('always_use_https')) === 'off') add('https_optional', 'medium')
    const dnssec = await read<{ status: string }>('/dnssec')
    if (dnssec && dnssec.status !== 'active') add('dnssec_off', 'low')
    for (const r of (await read<{ name: string; content: string }[]>('/dns_records?type=CNAME&per_page=100')) ?? []) {
      if (!CLAIMABLE.test(r.content) || lookups++ >= 10) continue
      try {
        const res = await reg.deps.fetch(`https://${r.name}/`, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) })
        if (res.status === 404) add('takeover_risk', 'high', r.name)
      } catch { add('takeover_risk', 'medium', r.name) }
    }
    await ingest(reg.db, reg.now(), report('zone', z.name, 'orbit', 2 * 86400 + 3600, found, error ? { ok: false, complete: false, error } : {}))
  }

  const account = reg.env.ORBIT_CF_ACCOUNT_ID
  if (!account) return
  try {
    const logs = await get<{ allowed: boolean; created_at: string }[]>(`/accounts/${encodeURIComponent(account)}/access/logs/access_requests?limit=100`)
    const denied = logs.filter((l) => !l.allowed && Date.parse(l.created_at) / 1000 > reg.now() - 86400).length
    await ingest(reg.db, reg.now(), report('access', 'cloudflare', 'orbit', 2 * 86400 + 3600,
      denied ? [{ key: 'denied', kind: 'auth', severity: denied >= 20 ? 'high' : 'low', title: 'access_denied', location: String(denied) }] : []))
  } catch (e) {
    await ingest(reg.db, reg.now(), report('access', 'cloudflare', 'orbit', 2 * 86400 + 3600, [], { ok: false, complete: false, error: 'no_permission access logs' }))
  }
}

/** Wrong passkeys and PINs, from Orbit's own audit log. */
export async function orbitSignIns(reg: Registry) {
  const n = (await reg.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE at > ? AND action IN ('login.denied', 'unlock.denied', 'confirm.denied', 'passkey.register.denied', 'pin.locked_out')").bind(reg.now() - 86400).first<{ n: number }>())!.n
  await ingest(reg.db, reg.now(), report('signins', 'orbit', 'orbit', 3 * 3600,
    n >= 3 ? [{ key: 'denied', kind: 'auth', severity: n >= 10 ? 'high' : 'medium', title: 'signin_denied', location: String(n) }] : []))
}

const JEV_PER_RUN = 3

/**
 * Jev looks at what the rules could not place: a vulnerable package whose use is unknown. It
 * gets the package, the severity and where the target can be reached, and nothing else.
 */
export async function jevTriage(reg: Registry) {
  if (!(await reg.enabled('jev')) || !(demoMode(reg.env) || hasKey(reg.env))) return
  const { results } = await reg.db.prepare(`SELECT f.*, COALESCE(t.exposure, 'local') AS exposure FROM sec_findings f LEFT JOIN sec_targets t ON t.name = f.target
    WHERE f.state = 'open' AND f.kind = 'vuln' AND f.scope = '' AND f.jev_at = 0 AND f.kev = 0 LIMIT ?`).bind(JEV_PER_RUN).all<any>()
  const line = (await reg.setting(sure)) / 100
  for (const f of results) {
    if (rank({ ...f, jev_tier: '' }, reg.now()).tier === 'now') continue
    const { answers } = await askJev(reg, {
      caller: 'orbit', feature: 'security',
      state: `Package: ${f.package}\nSeverity: ${f.severity}\nFixed version available: ${f.fix ? 'yes' : 'no'}\nExploit probability: ${f.epss ?? 'unknown'}\nThe project is reachable from: ${f.exposure}`,
      questions: { urgency: { type: 'choice', instructions: 'How soon should the owner fix this vulnerable dependency?', criteria: { week: 'this week', later: 'it can wait' } } },
    })
    const a = answers.urgency
    const tier = a?.type === 'choice' && a.confidence >= line ? a.choice : ''
    await reg.db.prepare('UPDATE sec_findings SET jev_tier = ?, jev_at = ? WHERE fp = ?').bind(tier, reg.now(), f.fp).run()
  }
}
