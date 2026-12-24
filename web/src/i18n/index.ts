// i18next core only (no React binding): one store hook below re-renders the whole app on a
// language change. English ships with the app and is the default; Indonesian loads on demand.
import i18next from 'i18next'
import { useSyncExternalStore } from 'react'
import en from './en'
import type settings from './settings.en'

export type Lang = 'en' | 'id'
const KEY = 'orbit.lang'

type Paths<T> = { [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}` }[keyof T & string]
type Base<K> = K extends `${infer B}_${'one' | 'other'}` ? B : K
export type Key = Base<Paths<typeof en & { settings: typeof settings }>>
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

let withSettings = false

/** The words of the settings pages. Load this next to every component that uses `settings.*`. */
export async function settingsWords() {
  withSettings = true
  const add = (l: Lang, words: object) => i18n.addResourceBundle(l, 'translation', { settings: words }, true)
  await Promise.all([
    import('./settings.en').then((m) => add('en', m.default)),
    lang() === 'id' && import('./settings.id').then((m) => add('id', m.default)),
  ])
}

export async function setLang(next: Lang, remember = true) {
  if (next === 'id' && !i18n.hasResourceBundle('id', 'translation')) i18n.addResourceBundle('id', 'translation', (await import('./id')).default)
  await i18n.changeLanguage(next)
  if (withSettings) await settingsWords()
  if (remember) globalThis.localStorage?.setItem(KEY, next)
  if (globalThis.document) document.documentElement.lang = next
  subs.forEach((f) => f())
}

export const savedLang = (): Lang => (globalThis.localStorage?.getItem(KEY) === 'id' ? 'id' : 'en')
