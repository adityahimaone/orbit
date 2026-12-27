import { describe, expect, it } from 'vitest'
import { apply, lineAge, nearDuplicates } from './context'
import { around, graphOf, layout, type VaultMap } from './vaultMap'

const map: VaultMap = {
  version: '1', taxonomy: [], folders: ['notes', '30-Knowledge/Skills'],
  notes: [['a', 'A', 0, '', 0, 'a.md'], ['b', 'B', 0, '', 0, 'b.md'], ['s', 'Skill', 1, '', 0, 's.md'], ['lone', 'Lone', 0, '', 0, 'lone.md']],
  links: [[0, 1], [0, 2]],
}

describe('graph', () => {
  it('leaves out skills and unlinked notes until asked', () => {
    expect(graphOf(map, { skills: false, unlinked: false })).toMatchObject({ nodes: [0, 1], links: [[0, 1]], unlinked: 1 })
    expect(graphOf(map, { skills: true, unlinked: true }).nodes).toEqual([0, 1, 2, 3])
    expect(around(map, 1).nodes).toEqual([1, 0])
  })

  it('places every note once, the same way each time', () => {
    const at = layout([0, 1, 2, 3], map.links)
    expect(layout([0, 1, 2, 3], map.links)).toEqual(at)
    expect([...at.values()].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
  })
})

describe('memory care', () => {
  it('knows the age of a line and finds lines that say the same', () => {
    expect(lineAge('2026-01-01 · owner', '2026-04-11')).toBe(100)
    expect(lineAge('', '2026-04-11')).toBeNull()
    expect([...nearDuplicates([{ id: '1', kind: 'fact', text: 'Answers should stay very short' }, { id: '2', kind: 'preference', text: 'Answers should stay short' }, { id: '3', kind: 'fact', text: 'The server is in Singapore' }]).keys()]).toEqual(['fact:1', 'preference:2'])
  })

  it('confirms a line in place', () => {
    const line = { kind: 'fact' as const, text: '', project: '', replaces: 'm-a', id: 'm-a', date: '2026-12-27', agent: 'owner', op: 'keep' as const }
    expect(apply('- One. ^m-a\n- Two.\n', line)).toBe('- One. <!-- 2026-12-27 · owner -->  ^m-a\n- Two.\n')
  })
})
