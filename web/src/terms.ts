// The open shells. They live outside the pages, so that moving around Orbit keeps them.
import { useSyncExternalStore } from 'react'

export type Host = { machine: string; id: string; device: string }
export type Session = Host & { key: string; ticket: string }
export type Size = 'min' | 'open' | 'full'

let state: { list: Session[]; active: string; size: Size } = { list: [], active: '', size: 'open' }
const subs = new Set<() => void>()
const set = (next: Partial<typeof state>) => { state = { ...state, ...next }; subs.forEach((f) => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export const useTerms = () => useSyncExternalStore(subscribe, () => state)
export const showTerm = (active: string) => set({ active, size: state.size === 'min' ? 'open' : state.size })
export const sizeTerms = (size: Size) => set({ size })
export function addTerm(host: Host, ticket: string) {
  const s = { ...host, ticket, key: crypto.randomUUID() }
  set({ list: [...state.list, s], active: s.key, size: state.size === 'min' ? 'open' : state.size })
}
export function dropTerm(key: string) {
  const list = state.list.filter((s) => s.key !== key)
  set({ list, active: state.active === key ? (list.at(-1)?.key ?? '') : state.active })
}
/** A ticket works once, so a shell can not be picked up again after the app around it is gone. */
export const clearTerms = () => set({ list: [], active: '', size: 'open' })
