// i18next core only (no React binding): one store hook below re-renders the whole app on a
// language change. English ships with the app and is the default; Indonesian loads on demand.
import i18next from 'i18next'
import { useSyncExternalStore } from 'react'
import en from './en'
import type bell from './bell.en'
import type browser from './browser.en'
import type context from './context.en'
import type costs from './costs.en'
import type db from './db.en'
import type gateway from './gateway.en'
import type jev from './jev.en'
import type kanban from './kanban.en'
import type link from './link.en'
import type mail from './mail.en'
import type net from './net.en'
import type office from './office.en'
import type pages from './pages.en'
import type push from './push.en'
import type security from './security.en'
import type settings from './settings.en'
import type skills from './skills.en'
import type t3 from './t3.en'
import type today from './today.en'
import type usage from './usage.en'

export type Lang = 'en' | 'id'
const KEY = 'orbit.lang'

type Paths<T> = { [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}` }[keyof T & string]
type Base<K> = K extends `${infer B}_${'one' | 'other'}` ? B : K
export type Key = Base<Paths<typeof en & typeof pages & { settings: typeof settings } & Pick<typeof t3, 't3'> & Pick<typeof today, 'today'> & Pick<typeof kanban, 'kanban'> & Pick<typeof usage, 'usage'> & Pick<typeof bell, 'bell'> & Pick<typeof browser, 'browser'> & Pick<typeof context, 'context'> & Pick<typeof costs, 'costs'> & Pick<typeof db, 'db'> & Pick<typeof gateway, 'gateway'> & Pick<typeof jev, 'jev'> & Pick<typeof mail, 'mail'> & Pick<typeof net, 'net'> & Pick<typeof office, 'office'> & Pick<typeof push, 'push'> & Pick<typeof security, 'security'> & Pick<typeof skills, 'skills'> & Pick<typeof link, 'link'>>>
type Params = Record<string, unknown>

const i18n = i18next.createInstance()
void i18n.init({ lng: 'en', fallbackLng: 'en', initAsync: false, resources: { en: { translation: en } }, interpolation: { escapeValue: false } })

export const t = (key: Key, params?: Params): string => i18n.t(key, params ?? {}) as string
/** For keys built from server data; `fallback` shows when the server knows a code this build does not. */
export const tx = (key: string, fallback: string, params?: Params): string => (i18n.exists(key, params) ? (i18n.t(key, params ?? {}) as string) : fallback)

export const lang = () => i18n.language as Lang
/** British English: day before month and a 24-hour clock. */
export const locale = () => (lang() === 'id' ? 'id-ID' : 'en-GB')

const subs = new Set<() => void>()
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useLang = () => useSyncExternalStore(subscribe, lang)

// Words that load with their page, so the first load stays small.
const parts = {
  pages: { en: () => import('./pages.en').then((m) => m.default), id: () => import('./pages.id').then((m) => m.default) },
  settings: { en: () => import('./settings.en').then((m) => ({ settings: m.default })), id: () => import('./settings.id').then((m) => ({ settings: m.default })) },
  t3: { en: () => import('./t3.en').then((m) => m.default), id: () => import('./t3.id').then((m) => m.default) },
  browser: { en: () => import('./browser.en').then((m) => m.default), id: () => import('./browser.id').then((m) => m.default) },
  jev: { en: () => import('./jev.en').then((m) => m.default), id: () => import('./jev.id').then((m) => m.default) },
  mail: { en: () => import('./mail.en').then((m) => m.default), id: () => import('./mail.id').then((m) => m.default) },
  context: { en: () => import('./context.en').then((m) => m.default), id: () => import('./context.id').then((m) => m.default) },
  costs: { en: () => import('./costs.en').then((m) => m.default), id: () => import('./costs.id').then((m) => m.default) },
  gateway: { en: () => import('./gateway.en').then((m) => m.default), id: () => import('./gateway.id').then((m) => m.default) },
  bell: { en: () => import('./bell.en').then((m) => m.default), id: () => import('./bell.id').then((m) => m.default) },
  db: { en: () => import('./db.en').then((m) => m.default), id: () => import('./db.id').then((m) => m.default) },
  today: { en: () => import('./today.en').then((m) => m.default), id: () => import('./today.id').then((m) => m.default) },
  usage: { en: () => import('./usage.en').then((m) => m.default), id: () => import('./usage.id').then((m) => m.default) },
  office: { en: () => import('./office.en').then((m) => m.default), id: () => import('./office.id').then((m) => m.default) },
  net: { en: () => import('./net.en').then((m) => m.default), id: () => import('./net.id').then((m) => m.default) },
  link: { en: () => import('./link.en').then((m) => m.default), id: () => import('./link.id').then((m) => m.default) },
  push: { en: () => import('./push.en').then((m) => m.default), id: () => import('./push.id').then((m) => m.default) },
  security: { en: () => import('./security.en').then((m) => m.default), id: () => import('./security.id').then((m) => m.default) },
  skills: { en: () => import('./skills.en').then((m) => m.default), id: () => import('./skills.id').then((m) => m.default) },
  kanban: { en: () => import('./kanban.en').then((m) => m.default), id: () => import('./kanban.id').then((m) => m.default) },
}
const loaded = new Set<keyof typeof parts>()

async function words(part: keyof typeof parts) {
  loaded.add(part)
  await Promise.all((lang() === 'id' ? ['en', 'id'] as const : ['en'] as const).map(async (l) => i18n.addResourceBundle(l, 'translation', await parts[part][l](), true)))
}
/** What every page needs beyond the frame. Load it next to a page. */
export const pageWords = () => words('pages')
/** The words of the settings pages. Load this next to every component that uses `settings.*`. */
export const settingsWords = () => words('settings')
/** The same for `t3.*`. */
export const t3Words = () => words('t3')
/** The same for `browser.*`. */
export const browserWords = () => words('browser')
/** The same for `jev.*`. */
export const jevWords = () => words('jev')
/** The same for `costs.*`. */
export const costsWords = () => words('costs')
/** The same for `gateway.*`. */
export const gatewayWords = () => words('gateway')
/** The same for `bell.*`. */
export const bellWords = () => words('bell')
/** For a build of these pages that says some things its own way: the gateway's own page. */
export const patchWords = (l: Lang, patch: object) => { i18n.addResourceBundle(l, 'translation', patch, true, true) }

/** The same for `db.*`. */
export const dbWords = () => words('db')
/** The same for `mail.*`. */
export const mailWords = () => words('mail')
/** The same for `today.*`. */
export const todayWords = () => words('today')
/** The same for `usage.*`. */
export const usageWords = () => words('usage')
/** The same for `office.*`. */
export const officeWords = () => words('office')
/** The same for `net.*`. */
export const netWords = () => words('net')
/** The same for `link.*`, and the errors of editing link.json. */
export const linkWords = () => words('link')
/** The same for `push.*`. */
export const pushWords = () => words('push')
/** The same for `security.*`. */
export const securityWords = () => words('security')
/** The same for `skills.*`. */
export const skillsWords = () => words('skills')
/** The same for `kanban.*`. */
export const kanbanWords = () => words('kanban')
/** The same for `context.*`. */
export const contextWords = () => words('context')

export async function setLang(next: Lang, remember = true) {
  if (next === 'id' && !i18n.hasResourceBundle('id', 'translation')) i18n.addResourceBundle('id', 'translation', (await import('./id')).default)
  await i18n.changeLanguage(next)
  await Promise.all([...loaded].map(words))
  if (remember) globalThis.localStorage?.setItem(KEY, next)
  if (globalThis.document) document.documentElement.lang = next
  subs.forEach((f) => f())
}

export const savedLang = (): Lang => (globalThis.localStorage?.getItem(KEY) === 'id' ? 'id' : 'en')
