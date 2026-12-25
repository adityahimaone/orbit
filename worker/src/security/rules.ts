// How urgent a finding is. Pure and deterministic: each answer names the rule that gave it.
export type Tier = 'now' | 'week' | 'later'
export type Kind = 'vuln' | 'malware' | 'secret' | 'update' | 'reboot' | 'port' | 'auth' | 'supply' | 'expiry' | 'posture' | 'tripwire'
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unknown'
export type Exposure = 'public' | 'tailnet' | 'local'
export type Rule = 'secret' | 'malware' | 'tripwire' | 'kev' | 'exposed_admin' | 'exposed' | 'fix_ready' | 'update_old' | 'weakness' | 'jev' | 'other'

export type Ranked = { kind: Kind; check_id: string; severity: Severity; kev: number; epss: number | null; fix: string; scope: string; port: number; first_seen: number; jev_tier: string }

/** Ports that give a shell, a screen or a database to whoever gets in. */
export const ADMIN_PORTS = [22, 23, 445, 1433, 2375, 2376, 3306, 3389, 5432, 5900, 6379, 9200, 11211, 27017]
const WEEK = 7 * 86400
const lower: Record<Tier, Tier> = { now: 'week', week: 'later', later: 'later' }

function base(f: Ranked, now: number): { tier: Tier; rule: Rule } {
  if (f.kind === 'secret' || f.kind === 'malware' || f.kind === 'tripwire') return { tier: 'now', rule: f.kind }
  const outside = f.kind === 'port' && f.check_id === 'exposed'
  if (outside && ADMIN_PORTS.includes(f.port)) return { tier: 'now', rule: 'exposed_admin' }
  if (f.kev) return { tier: 'now', rule: 'kev' }
  if (outside) return { tier: 'week', rule: 'exposed' }
  const serious = f.severity === 'critical' || f.severity === 'high'
  if (f.kind === 'vuln' && f.fix && (serious || (f.epss ?? 0) >= 0.1)) return { tier: 'week', rule: 'fix_ready' }
  if ((f.kind === 'update' || f.kind === 'reboot') && now - f.first_seen >= WEEK) return { tier: 'week', rule: 'update_old' }
  if ((f.kind === 'posture' || f.kind === 'expiry' || f.kind === 'auth') && serious) return { tier: 'week', rule: 'weakness' }
  return { tier: 'later', rule: 'other' }
}

export function rank(f: Ranked, now: number): { tier: Tier; rule: Rule } {
  let r = base(f, now)
  // A tool that only runs while building is a smaller door. A malicious one is not.
  if (f.scope === 'development' && f.kind === 'vuln') r = { tier: lower[r.tier], rule: r.rule }
  // Jev moves only what the rules left unclear, between the two lower tiers.
  if (r.tier !== 'now' && (f.jev_tier === 'week' || f.jev_tier === 'later') && f.jev_tier !== r.tier) r = { tier: f.jev_tier, rule: 'jev' }
  return r
}

const order: Record<Tier, number> = { now: 0, week: 1, later: 2 }
const reach: Record<Exposure, number> = { public: 0, tailnet: 1, local: 2 }
export const compare = (a: { tier: Tier; exposure: Exposure; epss: number | null; first_seen: number }, b: typeof a) =>
  order[a.tier] - order[b.tier] || reach[a.exposure] - reach[b.exposure] || (b.epss ?? 0) - (a.epss ?? 0) || a.first_seen - b.first_seen
