export type TimeSlot = 'morning' | 'afternoon' | 'evening' | 'night'

export const QUOTE_KEYS = ['q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'] as const
export type QuoteKey = (typeof QUOTE_KEYS)[number]

/** Maps local hour (0-23) to a time-of-day greeting slot. */
export function timeSlot(date: Date): TimeSlot {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 17) return 'afternoon'
  if (hour >= 17 && hour < 21) return 'evening'
  return 'night'
}

/** Deterministic daily/slot key for uplifting quotes, shifted by user cycles. */
export function quoteKey(date: Date, offset = 0): QuoteKey {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
  const slot = Math.floor(date.getHours() / 6)
  const idx = (((day * 3 + slot + offset) % QUOTE_KEYS.length) + QUOTE_KEYS.length) % QUOTE_KEYS.length
  return QUOTE_KEYS[idx]
}
