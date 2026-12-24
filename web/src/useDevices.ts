import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import type { Item, Node, SourceState } from './format'

type Data = { nodes: Node[]; sources: SourceState[]; items: Item[] }

/** Loads devices and attention. `error` set means `data` is old, not live. */
export function useDevices() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())

  const load = useCallback(async () => {
    try {
      const items = await api<Item[]>('/api/attention')
      const view = await api<{ nodes: Node[]; sources: SourceState[] }>('/api/m/devices/list').catch((e) => {
        if (e.status === 403) return { nodes: [], sources: [] }
        throw e
      })
      setData({ ...view, items })
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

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
