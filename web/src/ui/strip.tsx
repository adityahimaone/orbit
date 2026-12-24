/** Good, degraded and failed checks of one period, or null when nothing was measured. */
export type Slot = readonly [good: number, degraded: number, down: number] | null

export function slotMark(s: Slot): 'none' | 'ok' | 'warn' | 'danger' {
  if (!s) return 'none'
  const total = s[0] + s[1] + s[2]
  if (!total) return 'none'
  if (s[2] / total >= 0.01) return 'danger'
  return s[2] || s[1] / total >= 0.01 ? 'warn' : 'ok'
}

/** One bar per period. Trouble is taller as well as another colour, and a gap is only a base line. */
export const Strip = ({ slots, label }: { slots: readonly Slot[]; label: string }) => (
  <span className="strip" role="img" aria-label={label}>{slots.map((s, i) => <i key={i} className={slotMark(s)} />)}</span>
)
