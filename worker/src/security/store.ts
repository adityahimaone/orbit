// Takes in what a check found. Only a complete, successful check may say that something is gone.
import { sha256 } from '../util.ts'
import type { Kind, Severity } from './rules.ts'

export type Finding = { key: string; kind: Kind; severity: Severity; title: string; location: string; fix: string; advisory: string; cve: string; package: string; port: number; epss: number | null; kev: number; scope: string }
export type Report = { check: string; kind: 'repo' | 'host' | 'orbit'; target: string; ok: boolean; complete: boolean; error: string; tool: string; maxAge: number; findings: Finding[]; packages?: [string, string, string, string][] }

export const MAX_FINDINGS = 1000
export const MAX_PACKAGES = 6000
const KINDS = ['vuln', 'malware', 'secret', 'update', 'reboot', 'port', 'auth', 'supply', 'expiry', 'posture'] satisfies Kind[]
const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info', 'unknown'] satisfies Severity[]

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const oneOf = <T extends string>(v: unknown, all: readonly T[], other: T) => (all.includes(v as T) ? (v as T) : other)

/** Rebuilds a finding from known fields, within their sizes. */
export function finding(v: any): Finding | null {
  const key = str(v?.key, 300)
  const title = str(v?.title, 200)
  if (!key || !title || !KINDS.includes(v.kind)) return null
  return {
    key, title, kind: v.kind, severity: oneOf(v.severity, SEVERITIES, 'unknown'),
    location: str(v.location, 200), fix: str(v.fix, 100), advisory: str(v.advisory, 60), cve: /^CVE-\d{4}-\d{4,}$/.test(v.cve) ? v.cve : '',
    package: str(v.package, 120), port: Number.isInteger(v.port) && v.port > 0 && v.port < 65536 ? v.port : 0,
    epss: typeof v.epss === 'number' && v.epss >= 0 && v.epss <= 1 ? v.epss : null, kev: v.kev ? 1 : 0,
    scope: oneOf(v.scope, ['runtime', 'development', ''] as const, ''),
  }
}

export const fingerprint = (check: string, target: string, key: string) => sha256(`${check}\n${target}\n${key}`).slice(0, 24)

type Row = Omit<Finding, 'key'> & { fp: string; state: string; last_seen: number }
const FIELDS = ['kind', 'severity', 'title', 'location', 'fix', 'advisory', 'cve', 'package', 'port', 'epss', 'kev', 'scope'] as const

/** Writes only what changed: every row counts against a daily limit. */
export async function ingest(db: D1Database, now: number, r: Report) {
  const cover = db.prepare(`INSERT INTO sec_coverage (check_id, target, ok_at, tried_at, error, tool, max_age) VALUES (?1,?2,?3,?4,?5,?6,?7)
    ON CONFLICT(check_id, target) DO UPDATE SET ok_at = CASE WHEN ?3 > 0 THEN ?3 ELSE ok_at END, tried_at = ?4, error = ?5, tool = ?6, max_age = ?7`)
    .bind(r.check, r.target, r.ok && r.complete ? now : 0, now, r.ok ? (r.complete ? '' : 'partial') : r.error.slice(0, 100) || 'failed', r.tool.slice(0, 80), r.maxAge)
  const { results } = await db.prepare('SELECT * FROM sec_findings WHERE check_id = ? AND target = ?').bind(r.check, r.target).all<Row>()
  const old = new Map(results.map((x) => [x.fp, x]))
  const stmts = [cover]
  const seen = new Set<string>()
  for (const f of r.findings.slice(0, MAX_FINDINGS)) {
    const fp = fingerprint(r.check, r.target, f.key)
    if (seen.has(fp)) continue
    seen.add(fp)
    const o = old.get(fp)
    if (o && o.state === 'open' && now - o.last_seen < 86400 && FIELDS.every((k) => o[k] === f[k])) continue
    stmts.push(db.prepare(`INSERT INTO sec_findings (fp, check_id, target_kind, target, ${FIELDS.join(', ')}, first_seen, last_seen)
      VALUES (${Array(4 + FIELDS.length + 2).fill('?').join(',')})
      ON CONFLICT(fp) DO UPDATE SET ${FIELDS.map((k) => `${k} = excluded.${k}`).join(', ')}, last_seen = excluded.last_seen, state = 'open', resolved_at = NULL,
      first_seen = CASE WHEN state = 'open' THEN first_seen ELSE excluded.first_seen END`)
      .bind(fp, r.check, r.kind, r.target, ...FIELDS.map((k) => f[k]), now, now))
  }
  if (r.ok && r.complete && r.findings.length <= MAX_FINDINGS) {
    for (const o of results) {
      if (o.state === 'open' && !seen.has(o.fp)) stmts.push(db.prepare("UPDATE sec_findings SET state = 'fixed', resolved_at = ? WHERE fp = ?").bind(now, o.fp))
    }
  }
  if (r.ok && r.complete && r.packages) {
    const data = JSON.stringify(r.packages.slice(0, MAX_PACKAGES))
    stmts.push(db.prepare('INSERT INTO sec_inventory VALUES (?,?,?) ON CONFLICT(target) DO UPDATE SET data = excluded.data, seen_at = excluded.seen_at WHERE data <> excluded.data').bind(r.target, data, now))
  }
  await db.batch(stmts)
}

const NAME = /^[\w.@/ -]{1,100}$/
/** What a computer may report. Checks about itself are filed under its own name, whatever it says. */
const HOST = ['updates', 'ports', 'auth']
const REPO = ['deps', 'secrets', 'supply']

export function computerReport(machine: string, m: any): Report | null {
  const check = str(m?.check, 20)
  const kind = REPO.includes(check) ? 'repo' as const : 'host' as const
  if (!REPO.includes(check) && !HOST.includes(check) && check !== 'exposed') return null
  const target = HOST.includes(check) ? machine : str(m.target, 100)
  if (!NAME.test(target) || !Array.isArray(m.findings) || m.findings.length > MAX_FINDINGS * 2) return null
  const findings = m.findings.map(finding).filter((f: Finding | null): f is Finding => !!f)
  const packages = Array.isArray(m.packages)
    ? m.packages.slice(0, MAX_PACKAGES).filter((p: unknown) => Array.isArray(p) && p.length === 4 && p.every((x) => typeof x === 'string' && x.length <= 120))
    : undefined
  return {
    check, kind, target, ok: m.ok === true, complete: m.complete === true && findings.length === m.findings.length, error: str(m.error, 100), tool: str(m.tool, 80),
    // Two missed rounds and the answer is no longer trusted.
    maxAge: Number.isInteger(m.every) && m.every >= 3600 && m.every <= 7 * 86400 ? m.every * 2 + 3600 : 2 * 86400 + 3600,
    findings, packages,
  }
}

export async function computerScan(db: D1Database, now: number, machine: string, m: any) {
  // Known exploited CVEs, so that alerts from GitHub can be marked too.
  if (m?.check === 'kev' && Array.isArray(m.ids) && m.ids.length < 10_000 && m.ids.every((x: unknown) => typeof x === 'string' && /^CVE-\d{4}-\d{4,}$/.test(x))) {
    const value = JSON.stringify(m.ids)
    await db.prepare("INSERT INTO sec_meta VALUES ('kev', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value").bind(value).run()
    return
  }
  const report = computerReport(machine, m)
  if (report) await ingest(db, now, report)
}
