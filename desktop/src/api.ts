import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react'
import type { About, View } from './types'

/** `pnpm dev` in a browser has no Rust side, so made-up answers stand in. They are not in the build. */
const alone = import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)

export async function call<T = void>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (alone) return (await import('./mock')).call(command, args) as T
  return invoke<T>(command, args)
}

/** Fire and forget: used where the page changes by itself when it worked. */
export const tell = (command: string, args?: Record<string, unknown>) => { call(command, args).catch(() => {}) }

export function on<T>(event: string, run: (payload: T) => void): () => void {
  if (alone) {
    const off = import('./mock').then((m) => m.on(event, run as (p: unknown) => void))
    return () => { void off.then((f) => f()) }
  }
  const off = listen<T>(event, (e) => run(e.payload))
  return () => { void off.then((f) => f()) }
}

/** An error of the Rust side is always a code. */
export const code = (e: unknown) => (typeof e === 'string' ? e : 'failed')

/** The popover stays made while it is closed. Nothing has to be asked for then. */
let shown = true
const back = new Set<() => void>()
const isPopover = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('w') ?? 'popover') === 'popover'

/** For the page of the popover: says that it has drawn, and hears whether it is on screen. */
export function watchShown(): () => void {
  if (!isPopover) return () => {}
  const painted = () => { call<boolean>('painted').then((x) => { shown = x }, () => {}) }
  const off = on<boolean>('shown', (x) => {
    shown = x
    if (!x) return
    back.forEach((f) => f())
    painted()
  })
  painted()
  return off
}

/** Like setInterval, but not while the popover is closed, and at once when it opens. */
export function every(ms: number, run: () => void): () => void {
  const timer = setInterval(() => { if (shown) run() }, ms)
  back.add(run)
  return () => { back.delete(run); clearInterval(timer) }
}

export function useView() {
  const [view, set] = useState<View | null>(null)
  useEffect(() => {
    let heard = false
    const off = on<View>('view', (v) => { heard = true; set(v) })
    // Something newer may have arrived while this one was on its way.
    call<View>('view').then((v) => heard || set(v), () => {})
    return off
  }, [])
  return view
}

export function useAbout() {
  const [about, set] = useState<About | null>(null)
  const read = () => { call<About>('about').then(set, () => {}) }
  useEffect(read, [])
  return [about, read] as const
}

/** What a page has found or is doing. It lives outside the page, so it is still there after
 *  a look at another one, and a job that ends meanwhile lands in it. */
const kept = new Map<string, unknown>()
const readers = new Set<() => void>()
const read = (f: () => void) => { readers.add(f); return () => { readers.delete(f) } }

export function put<T>(key: string, next: T | ((old: T) => T)) {
  kept.set(key, typeof next === 'function' ? (next as (old: T) => T)(kept.get(key) as T) : next)
  readers.forEach((f) => f())
}

export function useKept<T>(key: string, first: T) {
  if (!kept.has(key)) kept.set(key, first)
  const value = useSyncExternalStore(read, () => kept.get(key) as T)
  const set = useCallback((next: T | ((old: T) => T)) => put<T>(key, next), [key])
  return [value, set] as const
}

/** Runs one thing at a time and keeps the code of its error. With a name, both outlive the page. */
export function useDoing(name?: string) {
  const own = useId(), key = name ?? own
  const [busy, setBusy] = useKept(`${key}.busy`, '')
  const [error, setError] = useKept(`${key}.error`, '')
  useEffect(() => () => { if (!name) { kept.delete(`${own}.busy`); kept.delete(`${own}.error`) } }, [name, own])
  const run = async (what: string, job: () => Promise<unknown>) => {
    if (kept.get(`${key}.busy`)) return false
    setBusy(what)
    setError('')
    try {
      await job()
      return true
    } catch (e) {
      setError(code(e))
      return false
    } finally {
      setBusy('')
    }
  }
  return { busy, error, run, clear: () => setError('') }
}
