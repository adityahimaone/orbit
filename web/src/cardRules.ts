// What has to be right before a card is saved or handed to a harness. The Worker checks again.
import { foreign, places, type Target } from './delegate'
import { type CardMode, MAX_LABELS } from './kanban'
import type { KanbanTargets } from './types'

export const MAX_TITLE = 200
export const MAX_TEXT = 20_000
export const MAX_LABEL = 30

export type Draft = Target & { title: string; prompt: string; acceptance: string; due: string; labels: string[]; priority: string; mode: CardMode; skills: string[]; interview: boolean; base: string; engine: string; branch: string; fallback: string }
export type Field = 'title' | 'prompt' | 'acceptance' | 'labels' | 'target'
export type Problem = 'empty' | 'long' | 'many' | 'noPlace' | 'gone' | 'off' | 'missing' | 'foreign'

/** A task without a title takes its first line. */
export const titleOf = (d: Pick<Draft, 'title' | 'prompt'>) => (d.title.trim() || d.prompt.trim().split('\n')[0].trim()).slice(0, MAX_TITLE)

/** `start`: it is to run at once, so the place has to be able to. `machines` is null until it is known. */
export function problems(d: Draft, start: boolean, machines: KanbanTargets['machines'] | null): Partial<Record<Field, Problem>> {
  const out: Partial<Record<Field, Problem>> = {}
  if (!titleOf(d)) out.prompt = 'empty'
  if (d.prompt.trim().length > MAX_TEXT) out.prompt = 'long'
  if (d.acceptance.trim().length > MAX_TEXT) out.acceptance = 'long'
  if (d.labels.length > MAX_LABELS) out.labels = 'many'
  if (d.mode !== 'managed') return out
  if (start && (!d.machine || !d.workspace || !d.harness)) out.target = 'noPlace'
  else if (machines && d.machine) {
    const own = machines.find((m) => m.id === d.machine)
    const at = places(machines).find((x) => x.id === d.machine && x.w.id === d.workspace)
    if (foreign(machines, d)) out.target = 'foreign'
    else if (start && !at?.w.harness.includes(d.harness)) out.target = 'gone'
    else if (start && own?.off?.includes(d.harness)) out.target = 'off'
    else if (start && own?.harnesses?.length && !own.harnesses.some((h) => h.id === d.harness)) out.target = 'missing'
  }
  return out
}
