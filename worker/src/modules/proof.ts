// "Does it work": when each feature last succeeded on the owner's own computers and data. It only
// reads what other modules recorded. Several of those records are cleared after some weeks, so the
// newest success is copied to `proofs` a few times a day and stays.
import { checks, type Proof } from '../../../web/src/proof.ts'
import type { Module, Registry, Source, Write } from '../registry.ts'
import { body, HttpError, json } from '../util.ts'

const source = (name: string, also = '') => `SELECT ok_at AS at FROM source_state WHERE source = '${name}'${also}`

/**
 * One query per automatic check, each giving the time of the last success or nothing. `?1` marks a long
 * log: only its rows since the last copy are read, because D1 counts every row against a daily limit.
 */
const EVIDENCE: Record<string, string> = {
  tailscale: source('tailscale'),
  link: 'SELECT MAX(seen_at) AS at FROM machines',
  metrics: 'SELECT MAX(at) AS at FROM device_metrics',
  // A probe that finds an app down has still worked.
  probes: 'SELECT MAX(at) AS at FROM probe_minutes',
  cloudflare: source('cloudflare'),
  usage: source('usage'),
  scan: 'SELECT MAX(seen_at) AS at FROM sec_inventory',
  dependabot: source('security-dependabot'),
  backup: "SELECT MAX(finished_at) AS at FROM backup_runs WHERE status = 'ok'",
  agent_call: "SELECT at FROM tool_calls WHERE outcome = 'ok' AND at >= ?1 ORDER BY at DESC LIMIT 1",
  pairing: 'SELECT MAX(ok_at) AS at FROM app_links',
  // A run with nothing to read stores an empty object, which proves nothing.
  browser_read: source('browser', " AND payload <> '{}'"),
  browser_agent: "SELECT at FROM tool_calls WHERE outcome = 'ok' AND at >= ?1 AND tool LIKE 'browser!_%' ESCAPE '!' ORDER BY at DESC LIMIT 1",
  run: "SELECT MAX(ended_at) AS at FROM runs WHERE state = 'done'",
  push_branch: 'SELECT MAX(pushed_at) AS at FROM runs',
  t3: source('t3', " AND payload <> '{}'"),
  jev: "SELECT at FROM jev_calls WHERE outcome = 'ok' AND at >= ?1 ORDER BY at DESC LIMIT 1",
  context: source('context', " AND json_extract(payload, '$.docs') <> '{}'"),
  vault_tree: source('vault_view'),
  github: source('github'),
  mail: 'SELECT MAX(synced_at) AS at FROM mail_accounts',
  calendar: source('calendar'),
  office: 'SELECT MAX(ok_at) AS at FROM office_plugins',
  ai_usage: 'SELECT MAX(at) AS at FROM ai_hosts',
  passwords: 'SELECT MAX(at) AS at FROM vault_checks',
  telegram: "SELECT at FROM events WHERE action = 'alert.sent' AND at >= ?1 ORDER BY at DESC LIMIT 1",
  push: 'SELECT MAX(sent_at) AS at FROM push_devices',
}

const manual = new Set(checks.filter((c) => c.manual).map((c) => c.id))

async function found(reg: Registry) {
  const since = Math.max(0, ((await reg.row('proof'))?.ok_at ?? 0) - 600)
  const ids = Object.keys(EVIDENCE)
  const results = await reg.db.batch<{ at: number | null }>(ids.map((id) => {
    const query = reg.db.prepare(EVIDENCE[id])
    return EVIDENCE[id].includes('?1') ? query.bind(since) : query
  }))
  return new Map(ids.flatMap((id, i) => {
    const at = results[i].results[0]?.at
    return at ? [[id, at] as const] : []
  }))
}

const kept = async (reg: Registry) => (await reg.db.prepare('SELECT id, at, ok FROM proofs').all<{ id: string; at: number; ok: number }>()).results

/** Copies newer successes, so that they outlive the rows they were read from. */
const remember: Source = {
  name: 'proof', interval: 6 * 3600, staleAfter: 86400, cost: 0,
  fetch: async (reg) => {
    const have = new Map((await kept(reg)).map((r) => [r.id, r.at]))
    const newer = [...await found(reg)].filter(([id, at]) => at > (have.get(id) ?? 0))
    if (newer.length) {
      await reg.db.batch(newer.map(([id, at]) => reg.db.prepare('INSERT INTO proofs (id, at, ok) VALUES (?,?,1) ON CONFLICT(id) DO UPDATE SET at = excluded.at').bind(id, at)))
    }
    return { payload: null, at: reg.now() }
  },
}

async function items(reg: Registry): Promise<Proof[]> {
  const out = new Map((await kept(reg)).map((r) => [r.id, { id: r.id, at: r.at, ok: !!r.ok }]))
  for (const [id, at] of await found(reg)) if (at > (out.get(id)?.at ?? 0)) out.set(id, { id, at, ok: true })
  return checks.flatMap((c) => out.get(c.id) ?? [])
}

const writes: Write[] = [
  // The owner's own word, for what Orbit can not see. `ok` null takes it back.
  { method: 'PUT', path: /^marks\/([a-z0-9_]{1,40})$/, own: true, run: async (reg, [id], req) => {
    const { ok } = await body(req)
    if (!manual.has(id)) throw new HttpError(404, 'not_found')
    if (ok !== null && typeof ok !== 'boolean') throw new HttpError(400, 'invalid_input')
    await (ok === null
      ? reg.db.prepare('DELETE FROM proofs WHERE id = ?').bind(id)
      : reg.db.prepare('INSERT INTO proofs (id, at, ok) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, ok = excluded.ok').bind(id, reg.now(), ok ? 1 : 0)).run()
    return json({ ok: true })
  } },
]

export const proof: Module = {
  id: 'proof',
  sources: () => [remember],
  read: async (reg) => ({ items: await items(reg) }),
  writes,
  attention: async () => [],
}
