// Passwords and passphrases made in this browser. Nothing here is sent or kept.

export const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!#$%&*+-=?@^_',
}
export type SetName = keyof typeof SETS
/** Easy to mix up when read off a screen. */
const LOOKALIKE = /[Il1O0o]/g

/** 0 to n-1, every value equally likely: draws that would favour the low ones are thrown away. */
export function below(n: number): number {
  const limit = 2 ** 32 - (2 ** 32 % n)
  const draw = new Uint32Array(1)
  do crypto.getRandomValues(draw)
  while (draw[0] >= limit)
  return draw[0] % n
}

export const alphabets = (sets: readonly SetName[], plain: boolean) => sets.map((s) => (plain ? SETS[s].replace(LOOKALIKE, '') : SETS[s]))

export function password(length: number, sets: readonly SetName[], plain = false): string {
  const groups = alphabets(sets, plain)
  if (!groups.length || length < groups.length) return ''
  const all = groups.join('')
  // Drawing again until each kind is present keeps every allowed password equally likely.
  for (;;) {
    const out = Array.from({ length }, () => all[below(all.length)]).join('')
    if (groups.every((g) => [...out].some((c) => g.includes(c)))) return out
  }
}

export type Phrase = { words: number; separator: string; capital: boolean; digit: boolean }

export function passphrase(list: readonly string[], o: Phrase): string {
  const picked = Array.from({ length: o.words }, () => {
    const w = list[below(list.length)]
    return o.capital ? w[0].toUpperCase() + w.slice(1) : w
  })
  // The digit goes after a random word, which adds a little more than one fixed place would.
  if (o.digit) picked[below(picked.length)] += below(10)
  return picked.join(o.separator)
}

export const passwordBits = (length: number, sets: readonly SetName[], plain = false) => {
  const size = alphabets(sets, plain).join('').length
  return size ? Math.floor(length * Math.log2(size)) : 0
}
export const phraseBits = (listSize: number, o: Phrase) => Math.floor(o.words * Math.log2(listSize) + (o.digit ? Math.log2(10 * o.words) : 0))

export type Strength = 'weak' | 'fair' | 'strong' | 'excellent'
export const strength = (bits: number): Strength => (bits < 50 ? 'weak' : bits < 70 ? 'fair' : bits < 100 ? 'strong' : 'excellent')
