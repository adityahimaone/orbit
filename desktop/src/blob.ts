// The outline of a card on its way out of the status bar: a drop that hangs on the bar, spreads,
// and lets go. All of it is one line, so that the card and what it hangs on are one thing.

/** `x`: the middle of the icon. `icon`: its width. `gap`: between the bar, or the card above, and the card. */
export type Place = { width: number; height: number; gap: number; x: number; icon: number }

export const ENTER = 9000
export const LEAVE = 5000
const R = 16

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const both = (t: number) => { const x = clamp(t); return x * x * (3 - 2 * x) }
/** Goes a little too far and comes back, as something that hung does. */
const settle = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-6.5 * t) * Math.cos(5.2 * t) * (1 - t * t * t))

const n = (v: number) => Math.round(v * 100) / 100

/** The outline at `p`, from 0 (inside the bar) to 1 (a card on its own). While it hangs it starts and ends on the bar, so that no line is drawn there. */
export function outline({ width, height, gap, x, icon }: Place, p: number): string {
  // It falls first, spreads while it falls, and lets go at the end.
  const wide = settle((p - 0.05) / 0.9), down = settle(p / 0.85), free = both((p - 0.34) / 0.36)
  const w = mix(Math.min(icon, width), width, wide), bottom = (gap + height) * down
  const middle = mix(Math.min(Math.max(x, w / 2), width - w / 2), width / 2, clamp(wide))
  const left = middle - w / 2, right = middle + w / 2
  // At first the sides bend into the bar. That bend is where it gets thin later.
  const top = mix(Math.min(R, bottom / 2), gap, free)
  const r = Math.max(0, Math.min(R, w / 2, (bottom - top) / 2)), corner = r * Math.min(1, free * 3)
  const under = `V${n(bottom - r)}Q${n(right)},${n(bottom)} ${n(right - r)},${n(bottom)}H${n(left + r)}Q${n(left)},${n(bottom)} ${n(left)},${n(bottom - r)}V${n(top + corner)}Q${n(left)},${n(top)} ${n(left + corner)},${n(top)}`
  if (free >= 1) return `M${n(left + r)},${n(top)}H${n(right - r)}Q${n(right)},${n(top)} ${n(right)},${n(top + r)}${under}Z`
  const hold = (w / 2 - corner) * (1 - free) ** 2.5, foot = mix(top, 6, free), bend = Math.min(top * free, w / 2 - corner - hold)
  const at = mix(middle, Math.min(Math.max(x, left + corner + hold + bend), right - corner - hold - bend), free), mid = top * mix(1, 0.5, free)
  return `M${n(at + hold + foot)},0Q${n(at + hold)},0 ${n(at + hold)},${n(mid)}Q${n(at + hold)},${n(top)} ${n(at + hold + bend)},${n(top)}H${n(right - corner)}Q${n(right)},${n(top)} ${n(right)},${n(top + corner)}${under}H${n(at - hold - bend)}Q${n(at - hold)},${n(top)} ${n(at - hold)},${n(mid)}Q${n(at - hold)},0 ${n(at - hold - foot)},0`
}

/** How far it is after so many ms. It leaves faster than it comes, and speeds up on its way. */
export const progress = (ms: number, leaving: boolean) => (leaving ? 1 - clamp(ms / LEAVE) ** 1.6 : clamp(ms / ENTER))
