import { describe, expect, it } from 'vitest'
import { diff } from './diff'

const show = (a: string, b: string) => diff(a, b).map((l) => (l.kind === 'gap' ? `~${l.count}` : `${{ same: ' ', new: '+', old: '-' }[l.kind]}${l.text}`))
const lines = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `l${i + from}`).join('\n')

describe('diff', () => {
  it('shows what was removed and what was added', () => {
    expect(show('a\nb\nc', 'a\nx\nc')).toEqual([' a', '-b', '+x', ' c'])
    expect(show('a\nb\nc\nd', 'b\nc\nnew\nd')).toEqual(['-a', ' b', ' c', '+new', ' d'])
    expect(show('', 'a')).toEqual(['-', '+a'])
    expect(show('a', 'a')).toEqual([' a'])
  })
  it('leaves out long parts that did not change', () => {
    expect(show(`${lines(20)}\nold\n${lines(20, 20)}`, `${lines(20)}\nnew\n${lines(20, 20)}`)).toEqual(['~17', ' l17', ' l18', ' l19', '-old', '+new', ' l20', ' l21', ' l22', '~17'])
  })
  it('never hides a change, also when the texts are too long to compare', () => {
    const a = lines(3000), b = lines(3000, 5000), d = diff(a, b)
    expect(d.filter((l) => l.kind === 'old')).toHaveLength(3000)
    expect(d.filter((l) => l.kind === 'new')).toHaveLength(3000)
  })
})
