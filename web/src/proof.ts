// What "does it work" can be asked about. The Worker finds the evidence by these ids and the page
// shows them; a new feature is one line here plus its words in i18n/pages.*.ts.

/** `manual`: Orbit can not see it happen, so only the owner can say. */
export type ProofCheck = { id: string; href: string; manual?: true }
export type ProofGroup = { id: 'devices' | 'watch' | 'agents' | 'daily' | 'alerts'; checks: ProofCheck[] }

export const groups: ProofGroup[] = [
  { id: 'devices', checks: [
    { id: 'tailscale', href: '/devices' },
    { id: 'link', href: '/tools/computers' },
    { id: 'metrics', href: '/devices' },
    { id: 'terminal', href: '/devices', manual: true },
    { id: 'power', href: '/devices', manual: true },
    { id: 'mac_clean', href: '/devices', manual: true },
    { id: 'mac_fan', href: '/devices', manual: true },
    { id: 'windows_clean', href: '/devices', manual: true },
  ] },
  { id: 'watch', checks: [
    { id: 'probes', href: '/apps' },
    { id: 'cloudflare', href: '/cloudflare' },
    { id: 'usage', href: '/usage' },
    { id: 'scan', href: '/security/checks' },
    { id: 'dependabot', href: '/security' },
    { id: 'backup', href: '/databases' },
    { id: 'restore', href: '/databases', manual: true },
  ] },
  { id: 'agents', checks: [
    { id: 'agent_call', href: '/tools/activity' },
    { id: 'pairing', href: '/tools/agents' },
    { id: 'browser_read', href: '/browser' },
    { id: 'browser_agent', href: '/browser' },
    { id: 'run', href: '/kanban/runs' },
    { id: 'push_branch', href: '/kanban/runs' },
    { id: 't3', href: '/t3code' },
    { id: 'jev', href: '/jev' },
    { id: 'context', href: '/context' },
    { id: 'vault_tree', href: '/context/vault' },
  ] },
  { id: 'daily', checks: [
    { id: 'github', href: '/github' },
    { id: 'mail', href: '/mail' },
    { id: 'calendar', href: '/today' },
    { id: 'office', href: '/office' },
    { id: 'ai_usage', href: '/costs' },
    { id: 'passwords', href: '/passwords' },
  ] },
  { id: 'alerts', checks: [
    { id: 'telegram', href: '/settings/notifications/telegram' },
    { id: 'push', href: '/settings/notifications/push' },
    { id: 'desktop_cards', href: '/settings/notifications/push', manual: true },
  ] },
]

export const checks = groups.flatMap((g) => g.checks)

/** `at`: the last real success, or when the owner answered. `ok` false only on a manual answer. */
export type Proof = { id: string; at: number; ok: boolean }
export type Proofs = { items: Proof[] }
