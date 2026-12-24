import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import type { SourceState } from './format'

/** Loads an API path and reloads on server events. `error` set means `data` is old. */
export function useLive<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())

  const load = useCallback(async () => {
    try {
      setData(await api<T>(path))
      setError('')
    } catch (e) {
      // 403 means the module is switched off: drop what it showed before.
      if ((e as { status?: number }).status === 403) setData(null)
      setError((e as Error).message)
    }
  }, [path])

  useEffect(() => {
    load()
    const events = new EventSource('/api/events')
    events.onmessage = load
    const tick = setInterval(() => setNow(Date.now()), 5000)
    const poll = setInterval(load, 30_000)
    return () => { events.close(); clearInterval(tick); clearInterval(poll) }
  }, [load])

  return { data, error, now, load }
}

export type Devices = { nodes: import('./format').Node[]; sources: SourceState[] }
export type Cloudflare = {
  account: { zones: { name: string; status: string }[]; workers: { name: string; deployed_at?: string }[]; buckets: string[] } | null
  hosts: { name: string; status: number; cert_expires: number }[]
  sources: SourceState[]
}
export type GitHub = { data: { prs: { repo: string; title: string; url: string }[]; repos: { name: string; url: string; alerts: number | null; ci: string | null }[] } | null; sources: SourceState[] }
export type Renewal = { items: { id: number; name: string; due: string; cycle: 'once' | 'monthly' | 'yearly'; amount: string; days: number }[] }
