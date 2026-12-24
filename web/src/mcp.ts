import type { Mark } from './format'
import { t, tx } from './i18n'
import type { Connection, Machine, Tools } from './types'

export type Installed = { key: string; app: string; name: string; accounts: Connection[] }

/** One entry per app, with every account that is connected to it. */
export function installed(d: Pick<Tools, 'connections' | 'catalogue'>): Installed[] {
  const out = new Map<string, Installed>()
  for (const c of d.connections) {
    const key = c.app || c.id
    const known = d.catalogue.find((a) => a.id === c.app)
    const entry = out.get(key) ?? { key, app: c.app, name: known?.name ?? c.name, accounts: [] }
    entry.accounts.push(c)
    out.set(key, entry)
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export const signedOut = (c: Connection) => c.auth === 'oauth' && (!c.has_secret || c.error === 'sign_in_again')

export function connectionStatus(c: Connection, machines: Machine[]): { s: Mark; label: string } {
  if (!c.enabled) return { s: 'off', label: t('tools.off') }
  const machine = c.machine && machines.find((m) => m.id === c.machine)
  if (machine && !machine.online) return { s: 'danger', label: t(machine.enabled ? 'tools.error.machine_offline' : 'tools.error.machine_off') }
  if (machine && machine.servers.some((o) => o.connection === c.id && o.changed)) return { s: 'warn', label: t('tools.error.server_changed') }
  if (signedOut(c)) return { s: 'warn', label: t(c.has_secret ? 'tools.error.sign_in_again' : 'tools.error.sign_in_needed') }
  if (c.error) return { s: 'danger', label: tx(`tools.error.${c.error}`, c.error) }
  return c.ok_at ? { s: 'ok', label: t('tools.connected') } : { s: 'unknown', label: t('status.unknown') }
}
