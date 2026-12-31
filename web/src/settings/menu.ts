import { lazy, type ComponentType } from 'react'
import type { PageProps } from '../App'
import { pushWords } from '../i18n'
import type { Key } from '../i18n'
import type { SettingsGroup } from '../nav'

/** `panel` is for what a list of settings can not show. The settings of the page always follow below it. */
/** `also`: smaller pages whose settings are shown on this one. */
export type Page = { id: string; label: Key; lead: Key; panel?: ComponentType<PageProps>; also?: string[] }

type PageId = 'language' | 'appearance' | 'lock' | 'pin' | 'passkeys' | 'locks' | 'sessions' | 'emergency' | 'telegram' | 'push' | 'send' | 'quiet' | 'bell' | 'switches' | 'approvals' | 'careful' | 'tokens' | 'sources' | 'integrations' | 'retention'
const page = (id: PageId, load?: () => Promise<ComponentType<PageProps>>): Page =>
  ({ id, label: `settings.pages.${id}.label`, lead: `settings.pages.${id}.lead`, panel: load && lazy(async () => ({ default: await load() })) })

/** A module with settings of its own: the switch, and its settings below it. The other modules only have a switch. */
const module = (id: 'apps' | 'devices' | 'cloudflare' | 'github' | 'renewal' | 'security' | 'jev' | 'mail' | 'databases' | 'context' | 'today' | 'costs' | 'office' | 'proof' | 'gateway', load: () => Promise<ComponentType<PageProps>>): Page =>
  ({ id, label: `nav.${id}`, lead: `settings.about.${id}`, panel: lazy(async () => ({ default: await load() })) })

/** The menu inside Settings: a heading for each group, with its pages below it. A setting with the key `security.lock.idle` shows up on security, lock by itself. */
export const groups: Record<SettingsGroup, Page[]> = {
  general: [
    page('language', () => import('./general').then((m) => m.General)),
  ],
  security: [
    page('lock', () => import('./security').then((m) => m.Lock)),
    page('pin', () => import('./security').then((m) => m.Pin)),
    page('passkeys', () => import('./security').then((m) => m.Passkeys)),
    page('locks', () => import('./locks').then((m) => m.Locks)),
    page('sessions', () => import('./security').then((m) => m.Sessions)),
    page('emergency', () => import('./emergency').then((m) => m.Emergency)),
  ],
  notifications: [
    page('push', async () => { await pushWords(); return (await import('../parts/Push')).Devices }),
    page('telegram', () => import('./notifications').then((m) => m.Telegram)),
    { ...page('send'), also: ['quiet'] },
    page('bell'),
  ],
  modules: [
    page('switches', () => import('./modules').then((m) => m.Switches)),
    module('today', () => import('./modules').then((m) => m.Today)),
    module('apps', () => import('./modules').then((m) => m.Apps)),
    module('devices', () => import('./modules').then((m) => m.Devices)),
    module('cloudflare', () => import('./modules').then((m) => m.Cloudflare)),
    module('github', () => import('./modules').then((m) => m.Github)),
    module('renewal', () => import('./modules').then((m) => m.Renewal)),
    module('costs', () => import('./modules').then((m) => m.Costs)),
    module('office', () => import('./modules').then((m) => m.Office)),
    module('gateway', () => import('./modules').then((m) => m.Gateway)),
    module('proof', () => import('./modules').then((m) => m.Proven)),
    module('mail', () => import('./modules').then((m) => m.Mail)),
    module('databases', () => import('./modules').then((m) => m.Databases)),
    module('security', () => import('./modules').then((m) => m.Security)),
    module('jev', () => import('./modules').then((m) => m.Jev)),
    module('context', () => import('./modules').then((m) => m.Context)),
  ],
  agents: [
    { ...page('approvals'), also: ['careful'] },
    page('tokens', () => import('./agents').then((m) => m.Tokens)),
  ],
  data: [
    page('sources', () => import('./data').then((m) => m.Sources)),
    page('integrations', () => import('./data').then((m) => m.Integrations)),
    page('retention'),
  ],
}

export const pages = Object.entries(groups).flatMap(([group, list]) => list.map((p) => ({ ...p, group: group as SettingsGroup, to: `/settings/${group}/${p.id}` })))

/** The address that opens the page of a setting and points at it. */
export const place = (key: string) => {
  const [group, id] = key.split('.')
  const host = pages.find((p) => p.group === group && p.also?.includes(id))?.id ?? id
  return `/settings/${group}/${host}?s=${key}`
}

/** `at` is unset on /settings itself: a phone shows the menu there, a wide screen the first page. */
export function find(url: string) {
  const [path, query] = url.split('?')
  const [, , group, id] = path.split('/')
  const inGroup = pages.filter((p) => p.group === group)
  const at = inGroup.find((p) => p.id === id) ?? inGroup[0]
  return { page: at ?? pages[0], at: at?.id, hit: new URLSearchParams(query).get('s') ?? undefined }
}
