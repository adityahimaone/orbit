import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { api } from './api'
import { policy } from './guard'

/** `error` set means `data` is old, not live. */
export type Live<T> = { data: T | null; error: string }
type Entry = { snap: Live<unknown>; subs: Set<() => void>; loading?: Promise<void> }

const cache = new Map<string, Entry>()
let poll = 0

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

// One change check for the whole app: the server keeps a revision number that moves when
// something should show at once. Fresh numbers and stale labels, which are computed server side,
// come with a refresh every two minutes. Every read counts against D1's daily allowance.
const REFRESH = 120_000
let rev: number | null = null
let loaded = 0
let asked = 0

/** Only a visible tab asks. The server takes it as a sign that somebody can see Orbit. */
export async function check() {
  if (document.hidden) return
  asked = Date.now()
  const next = await api<{ rev: number } & typeof policy>('/api/events').then(({ rev, idle, away }) => { Object.assign(policy, { idle, away }); return rev }, () => null)
  if ((next !== null && rev !== null && next !== rev) || Date.now() - loaded >= REFRESH) {
    loaded = Date.now()
    reload()
  }
  rev = next ?? rev
}

// The server says when something changed, so a change shows at once. The poll stays: it also
// keeps the session rules, and finds what a broken connection missed.
let socket: WebSocket | null = null
let retry = 0
let again = 1000
let soon = 0

/** For a server with no socket, as the gateway's own page: the check below finds changes. */
let sockets = true
export const withoutSocket = () => { sockets = false }

function listen() {
  if (!sockets || socket || !poll || typeof WebSocket === 'undefined') return
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`)
  socket = ws
  ws.onopen = () => { again = 1000 }
  // Several changes in one moment are read once.
  ws.onmessage = (e) => { if (e.data === 'changed' && !soon) soon = window.setTimeout(() => { soon = 0; check() }, 150) }
  ws.onclose = () => {
    if (socket !== ws) return
    socket = null
    retry = window.setTimeout(listen, again)
    again = Math.min(again * 2, 60_000)
  }
}

function connect() {
  if (poll) return
  loaded = Date.now()
  check()
  // With the away lock on, the server must hear from a visible tab every 15 s. Without it,
  // every second turn is enough: the socket tells of a change before then.
  poll = window.setInterval(() => { if (policy.away !== 'off' || Date.now() - asked >= 25_000) check() }, 15_000)
  document.addEventListener('visibilitychange', check)
  listen()
}

function disconnect() {
  if ([...cache.values()].some((e) => e.subs.size)) return
  clearInterval(poll)
  document.removeEventListener('visibilitychange', check)
  clearTimeout(retry)
  const ws = socket
  socket = null
  ws?.close()
  poll = 0
  rev = null
}

/** Looks for changes every 3 seconds while `on`. */
export function useQuick(on: boolean) {
  useEffect(() => {
    if (!on) return
    const id = window.setInterval(check, 3000)
    return () => clearInterval(id)
  }, [on])
}

/** Reads one path again every `ms` while `on` and visible, for what changes outside Orbit and moves no revision. */
export function useRefresh(path: string, on: boolean, ms: number) {
  useEffect(() => {
    if (!on) return
    const id = window.setInterval(() => { if (!document.hidden) void fetchPath(path) }, ms)
    return () => clearInterval(id)
  }, [path, on, ms])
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
