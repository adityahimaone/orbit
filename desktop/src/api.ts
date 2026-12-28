import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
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

/** Runs one thing at a time and keeps the code of its error. */
export function useDoing() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const run = async (name: string, what: () => Promise<unknown>) => {
    if (busy) return false
    setBusy(name)
    setError('')
    try {
      await what()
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
