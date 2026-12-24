// What the numbers say over time. Only counts go in.
import type { VaultCheck } from './types'

export type Metric = 'leaked' | 'reused' | 'weak' | 'old' | 'plain_http' | 'no_totp'
export type Step = Exclude<Metric, 'old'>

/** A null is a check that did not look, not a zero, so it is skipped. */
export function trend(checks: readonly VaultCheck[], key: Metric) {
  const points = checks.flatMap((c): [number, number][] => (c[key] === null ? [] : [[c.at, c[key]]]))
  const last = points.at(-1)
  const before = points.at(-2)
  return { points, at: last?.[0] ?? null, now: last?.[1] ?? null, change: last && before ? last[1] - before[1] : null }
}

/** How far from the first number towards the goal, 0 to 100. */
export function progress(first: number | null, now: number | null, target: number): number | null {
  if (now === null) return null
  if (now <= target) return 100
  if (first === null || first <= target) return 0
  return Math.max(0, Math.min(100, Math.floor(((first - now) / (first - target)) * 100)))
}

export const STEPS: readonly Step[] = ['leaked', 'reused', 'weak', 'plain_http', 'no_totp']

/**
 * The fix list in order. Leaks come first once a check found some or none has looked yet.
 * A step is done when its number is zero, or when the owner ticked it.
 */
export function plan(checks: readonly VaultCheck[], ticked: Record<string, { done_at: number; count_then: number | null }>) {
  return STEPS.map((step) => {
    const { now, at } = trend(checks, step)
    const tick = ticked[step]
    const clear = now === 0
    // A check after the tick that still counts something is worth saying.
    const still = !!tick && !!now && at !== null && at > tick.done_at
    return { step, now, tick, clear, still, done: clear || !!tick }
  })
}
