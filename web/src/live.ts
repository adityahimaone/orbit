import { useCallback, useSyncExternalStore } from 'react'
import { api } from './api'

/** `error` set means `data` is old, not live. */
export type Live<T> = { data: T | null; error: string }
type Entry = { snap: Live<unknown>; subs: Set<() => void>; loading?: Promise<void> }

const cache = new Map<string, Entry>()
let events: EventSource | null = null
let poll = 0
let pending = 0

function entry(path: string) {
  let e = cache.get(path)
  if (!e) cache.set(path, (e = { snap: { data: null, error: '' }, subs: new Set() }))
  return e
}

function put(e: Entry, snap: Live<unknown>) {
  e.snap = snap
  e.subs.forEach((f) => f())
}

function fetchPath(path: string): Promise<void> {
  const e = entry(path)
  e.loading = api(path).then(
    (data) => put(e, { data, error: '' }),
    // 403 means the module is switched off: drop what it showed before.
    (err) => put(e, { data: err.status === 403 ? null : e.snap.data, error: err.message }),
  )
  return e.loading
}

export function reload() {
  return Promise.all([...cache].filter(([, e]) => e.subs.size).map(([p]) => fetchPath(p)))
}

export const forget = () => cache.clear()

// One event stream for the whole app: browsers allow few connections per host.
function connect() {
  if (events) return
  events = new EventSource('/api/events')
  events.onmessage = () => {
    clearTimeout(pending)
    pending = window.setTimeout(reload, 300)
  }
  poll = window.setInterval(reload, 30_000)
}

function disconnect() {
  if ([...cache.values()].some((e) => e.subs.size)) return
  events?.close()
  events = null
  clearInterval(poll)
}

export function useLive<T>(path: string): Live<T> {
  const subscribe = useCallback((f: () => void) => {
    const e = entry(path)
    e.subs.add(f)
    connect()
    fetchPath(path)
    return () => { e.subs.delete(f); queueMicrotask(disconnect) }
  }, [path])
  return useSyncExternalStore(subscribe, () => entry(path).snap as Live<T>)
}
