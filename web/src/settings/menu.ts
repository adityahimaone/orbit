import { lazy, type ComponentType } from 'react'
import type { PageProps } from '../App'
import type { Key } from '../i18n'
import type { SettingsGroup } from '../nav'

/** `panel` is for what a list of settings can not show. The settings of the page always follow below it. */
export type Page = { id: string; label: Key; lead: Key; panel?: ComponentType<PageProps> }

type PageId = 'language' | 'appearance' | 'lock' | 'pin' | 'passkeys' | 'sessions' | 'telegram' | 'quiet' | 'switches' | 'tokens' | 'sources' | 'integrations'
const page = (id: PageId, load?: () => Promise<ComponentType<PageProps>>): Page =>
  ({ id, label: `settings.pages.${id}.label`, lead: `settings.pages.${id}.lead`, panel: load && lazy(async () => ({ default: await load() })) })

/** The pages of every settings group in the sidebar. A setting with the key `security.lock.idle` shows up on security, lock by itself. */
export const groups: Record<SettingsGroup, Page[]> = {
  general: [
    page('language', () => import('./general').then((m) => m.Language)),
    page('appearance', () => import('./general').then((m) => m.Appearance)),
  ],
  security: [
    page('lock', () => import('./security').then((m) => m.Lock)),
    page('pin', () => import('./security').then((m) => m.Pin)),
    page('passkeys', () => import('./security').then((m) => m.Passkeys)),
    page('sessions', () => import('./security').then((m) => m.Sessions)),
  ],
  notifications: [
    page('telegram', () => import('./notifications').then((m) => m.Telegram)),
    page('quiet', () => import('./notifications').then((m) => m.Quiet)),
  ],
  modules: [page('switches', () => import('./modules').then((m) => m.Switches))],
  agents: [page('tokens', () => import('./agents').then((m) => m.Tokens))],
  data: [
    page('sources', () => import('./data').then((m) => m.Sources)),
    page('integrations', () => import('./data').then((m) => m.Integrations)),
  ],
}

export const pages = Object.entries(groups).flatMap(([group, list]) => list.map((p) => ({ ...p, group: group as SettingsGroup, to: `/settings/${group}/${p.id}` })))

/** The address that opens the page of a setting and points at it. */
export const place = (key: string) => {
  const [group, id] = key.split('.')
  return `/settings/${group}/${id}?s=${key}`
}

/** `at` is unset on the address of the group itself: a phone shows the list there, a wide screen the first page. */
export function find(url: string): { group: SettingsGroup; list: Page[]; page: Page; at?: string; hit?: string } {
  const [path, query] = url.split('?')
  const [, , g, id] = path.split('/')
  const group = (g in groups ? g : 'security') as SettingsGroup
  const list = groups[group]
  const page = list.find((p) => p.id === id)
  return { group, list, page: page ?? list[0], at: page?.id, hit: new URLSearchParams(query).get('s') ?? undefined }
}
