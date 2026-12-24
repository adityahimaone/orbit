import type { Key } from './i18n'
import type { IconName } from './ui/icons'

export const nav: { to: string; label: Key; icon: IconName; module?: string; group: 'monitor' | 'manage' }[] = [
  { to: '/', label: 'nav.hub', icon: 'home', group: 'monitor' },
  { to: '/apps', label: 'nav.apps', icon: 'pulse', module: 'apps', group: 'monitor' },
  { to: '/devices', label: 'nav.devices', icon: 'dev', module: 'devices', group: 'monitor' },
  { to: '/cloudflare', label: 'nav.cloudflare', icon: 'cloud', module: 'cloudflare', group: 'monitor' },
  { to: '/github', label: 'nav.github', icon: 'git', module: 'github', group: 'monitor' },
  { to: '/renewal', label: 'nav.renewal', icon: 'ren', module: 'renewal', group: 'monitor' },
  { to: '/passwords', label: 'nav.vault', icon: 'key', module: 'vault', group: 'monitor' },
  { to: '/tools', label: 'nav.tools', icon: 'plug', module: 'tools', group: 'manage' },
  { to: '/logs', label: 'nav.logs', icon: 'log', group: 'manage' },
  { to: '/settings', label: 'nav.settings', icon: 'set', group: 'manage' },
]
