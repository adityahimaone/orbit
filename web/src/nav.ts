import type { Key } from './i18n'
import type { IconName } from './ui/icons'

export type Child = { to: string; label: Key; lead?: Key }
export type Entry = { id: string; label: Key; icon: IconName; module?: string; also?: string; to?: string; children?: Child[] }
export type Group = { label?: Key; entries: Entry[] }

const tool = (id: 'agents' | 'accounts' | 'tools' | 'skills' | 'views' | 'activity' | 'computers'): Child => ({ to: `/tools/${id}`, label: `mcp.tabs.${id}`, lead: `mcp.leads.${id}` })
/** The headings of the menu inside Settings, see settings/menu.ts. */
export type SettingsGroup = 'general' | 'security' | 'notifications' | 'modules' | 'agents' | 'data'
const log = (id: 'audit' | 'sync' | 'attention' | 'alert' | 'dns'): Child => ({ to: `/logs?log=${id}`, label: `logs.kinds.${id}` })

/**
 * The whole menu. An entry is either a page (`to`) or a section that opens to show its pages (`children`).
 * Every tab of a page is a child here, so there is one place to look for it and it has its own address.
 */
export const menu: Group[] = [
  { entries: [{ id: 'hub', to: '/', label: 'nav.hub', icon: 'home' }, { id: 'today', to: '/today', label: 'nav.today', icon: 'today', module: 'today' }] },
  {
    label: 'nav.monitor',
    entries: [
      { id: 'apps', to: '/apps', label: 'nav.apps', icon: 'pulse', module: 'apps' },
      { id: 'mail', label: 'nav.mail', icon: 'mail', module: 'mail', children: [{ to: '/mail', label: 'nav.inbox' }, { to: '/mail/digest', label: 'nav.digest' }, { to: '/mail/rules', label: 'nav.mailRules' }, { to: '/mail/accounts', label: 'nav.mailAccounts' }] },
      { id: 'devices', to: '/devices', label: 'nav.devices', icon: 'dev', module: 'devices' },
      // `also`: the badge of a section counts both modules. `to` is where the phone's tab bar goes.
      { id: 'cloudflare', to: '/cloudflare', label: 'nav.cloudflare', icon: 'cloud', module: 'cloudflare', also: 'usage', children: [{ to: '/cloudflare', label: 'nav.overview' }, { to: '/usage', label: 'nav.usage' }] },
      { id: 'databases', to: '/databases', label: 'nav.databases', icon: 'db', module: 'databases' },
      { id: 'security', label: 'nav.security', icon: 'shield', module: 'security', children: [{ to: '/security', label: 'nav.inbox' }, { to: '/security/checks', label: 'nav.checks' }, { to: '/security/playbooks', label: 'nav.playbooks' }] },
    ],
  },
  {
    label: 'nav.agents',
    entries: [
      { id: 'work', label: 'nav.work', icon: 'board', module: 'kanban', children: [{ to: '/kanban/needs', label: 'nav.needs' }, { to: '/kanban', label: 'nav.boards' }, { to: '/kanban/timeline', label: 'nav.timeline' }, { to: '/kanban/runs', label: 'nav.runs' }, { to: '/kanban/workspaces', label: 'nav.workspaces' }, { to: '/kanban/harness', label: 'nav.harness' }, { to: '/t3code', label: 'nav.t3' }] },
      { id: 'jev', label: 'nav.jev', icon: 'jev', module: 'jev', children: [{ to: '/jev', label: 'nav.overview' }, { to: '/jev/log', label: 'nav.callLog' }, { to: '/jev/playground', label: 'nav.playground' }] },
      { id: 'gateway', label: 'nav.gateway', icon: 'sync', module: 'gateway', children: [{ to: '/gateway', label: 'nav.gwEndpoint' }, { to: '/gateway/providers', label: 'nav.gwProviders' }, { to: '/gateway/combos', label: 'nav.gwCombos' }, { to: '/gateway/usage', label: 'nav.gwUsage' }, { to: '/gateway/quota', label: 'nav.gwQuota' }, { to: '/gateway/token-saver', label: 'nav.gwSaver' }, { to: '/gateway/cli-tools', label: 'nav.gwTools' }] },
      { id: 'context', label: 'nav.context', icon: 'brain', module: 'context', children: [{ to: '/context', label: 'nav.overview' }, { to: '/context/memory', label: 'nav.ctxMemory' }, { to: '/context/vault', label: 'nav.ctxVault' }, { to: '/context/sync', label: 'nav.ctxSync' }] },
      { id: 'browser', to: '/browser', label: 'nav.browser', icon: 'globe', module: 'browser' },
      { id: 'github', to: '/github', label: 'nav.github', icon: 'git', module: 'github' },
      { id: 'tools', label: 'nav.tools', icon: 'plug', module: 'tools', children: [{ to: '/tools', label: 'mcp.tabs.apps', lead: 'tools.lead' }, tool('agents'), tool('accounts'), tool('tools'), tool('skills'), tool('views'), tool('activity'), tool('computers')] },
    ],
  },
  {
    label: 'nav.records',
    entries: [
      { id: 'office', to: '/office', label: 'nav.office', icon: 'office', module: 'office' },
      { id: 'renewal', to: '/renewal', label: 'nav.renewal', icon: 'ren', module: 'renewal' },
      { id: 'costs', to: '/costs', label: 'nav.costs', icon: 'coin', module: 'costs' },
      { id: 'vault', to: '/passwords', label: 'nav.vault', icon: 'key', module: 'vault' },
      { id: 'proof', to: '/proof', label: 'nav.proof', icon: 'check', module: 'proof' },
      { id: 'logs', label: 'nav.logs', icon: 'log', children: [{ to: '/logs', label: 'logs.all' }, log('audit'), log('sync'), log('attention'), log('alert'), log('dns')] },
    ],
  },
  { label: 'nav.manage', entries: [{ id: 'settings', to: '/settings', label: 'nav.settings', icon: 'set' }] },
]

export const entries = menu.flatMap((g) => g.entries)

/** Every page once, with its section, for the command palette. */
export const pages = entries.flatMap((e) => (e.children ?? [{ to: e.to!, label: e.label }]).map((c) => ({ ...c, icon: e.icon, section: e.children && e.label })))

/** The entry and child an address belongs to. A detail view belongs to the page it was opened from. */
export function locate(url: string): { entry: Entry; child?: Child } {
  const [path, query] = url.split('?')
  const kind = new URLSearchParams(query).get('log')
  for (const entry of entries) {
    const child = entry.children?.find((c) => c.to === (kind && path === '/logs' ? `/logs?log=${kind}` : path))
    if (child || entry.to === path) return { entry, child }
  }
  // Settings shows its own menu, so /settings/security/pin belongs to the one entry in the sidebar.
  // /gateway/providers/name is still Providers: the longest child the address starts with.
  const within = pages.filter((c) => path.startsWith(`${c.to}/`)).sort((a, b) => b.to.length - a.to.length)[0]
  if (within) for (const entry of entries) {
    const child = entry.children?.find((c) => c.to === within.to)
    if (child) return { entry, child }
  }
  const entry = entries.find((e) => path.split('/')[1] === (e.to ?? e.children![0].to).split('/')[1]) ?? entries[0]
  return { entry, child: entry.children?.[0] }
}

/** Settings pages that moved into a group. */
const moved: Record<string, string> = { sources: 'data/sources', alerts: 'notifications', appearance: 'general/appearance' }

/** Addresses from older versions stay valid as bookmarks. */
export function canonical(url: string): string {
  const [path, search] = url.split('?')
  if (path === '/audit') return '/logs?log=audit'
  const old = moved[path.replace('/settings/', '')]
  const to = path === '/perangkat' ? '/devices' : path === '/pengaturan' ? '/settings' : old ? `/settings/${old}` : path
  const q = new URLSearchParams(search)
  const tab = q.get('tab')
  if (to !== '/settings' && !(to === '/tools' && tab)) return to === path ? url : to + (search ? `?${search}` : '')
  q.delete('tab')
  const page = to === '/settings' ? (tab ? `/settings/${moved[tab] ?? tab}` : to) : tab === 'apps' ? to : `${to}/${tab}`
  const rest = q.toString()
  return page + (rest && `?${rest}`)
}
