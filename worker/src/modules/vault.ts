// Health of the owner's Bitwarden vault, as numbers only. The owner's own computer counts them
// (cmd/orbit-link/vault.go); Orbit can not read the vault and has no field for anything else.
import type { Item, Module, Registry } from '../registry.ts'
import { HttpError } from '../util.ts'

const COUNTS = ['total', 'reused', 'weak', 'old', 'no_totp', 'plain_http', 'leaked'] as const
export type Counts = Record<Exclude<(typeof COUNTS)[number], 'leaked'>, number> & { leaked: number | null }

const DAY = 86400
const source = { name: 'bitwarden', interval: 30 * DAY, staleAfter: 30 * DAY, optional: true }

/** One unknown field or one text refuses the whole report, so a mistake can not leak a name. */
export function counts(v: Record<string, unknown>): Counts {
  const { collected_at: _, ...rest } = v
  const total = rest.total as number
  const good = (n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= Math.min(total, 100_000)
  if (Object.keys(rest).length !== COUNTS.length || !COUNTS.every((k) => good(rest[k]) || (k === 'leaked' && rest[k] === null))) throw new HttpError(400, 'bad_snapshot')
  return rest as Counts
}

export const saveCheck = (reg: Registry, at: number, c: Counts) =>
  reg.db.prepare(`INSERT OR REPLACE INTO vault_checks (at, ${COUNTS.join(', ')}) VALUES (?${',?'.repeat(COUNTS.length)})`).bind(at, ...COUNTS.map((k) => c[k])).run()

async function read(reg: Registry) {
  const { payload: _, ...state } = await reg.state(source)
  const { results } = await reg.db.prepare('SELECT * FROM vault_checks ORDER BY at DESC LIMIT 60').all<Counts & { at: number }>()
  return { checks: results.reverse(), sources: state.tried_at ? [state] : [] }
}

async function attention(reg: Registry) {
  const s = await reg.state(source)
  const out: Item[] = []
  const leaked = (s.payload as Counts | undefined)?.leaked ?? 0
  if (leaked) out.push({ key: 'vault:leaked', module: 'vault', severity: 'danger', code: 'vault_leaked', params: { count: leaked } })
  if (s.state === 'stale') out.push({ key: 'vault:old', module: 'vault', severity: 'warn', code: 'vault_old', params: { count: Math.floor((reg.now() - s.ok_at) / DAY) } })
  return out
}

export const vault: Module = { id: 'vault', sources: () => [source], read, attention }
