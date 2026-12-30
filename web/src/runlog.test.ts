import { describe, expect, it } from 'vitest'
import { lines, phases } from './runlog'
import type { KanbanRunEvent } from './types'

const e = (seq: number, kind: KanbanRunEvent['kind'], o: Partial<KanbanRunEvent> = {}): KanbanRunEvent => ({ seq, kind, ...o })

describe('run log', () => {
  it('puts tool calls in a row into one group, and joins pieces of text', () => {
    const out = lines([e(1, 'text', { text: 'Look' }), e(2, 'text', { text: 'ing.' }), e(3, 'tool', { tool: 'Read', text: 'a' }), e(4, 'tool', { tool: 'Edit', text: 'a' }), e(5, 'tool', { tool: 'Read', text: 'b' }), e(6, 'text', { text: 'Done.' })])
    expect(out.map((l) => l.kind)).toEqual(['said', 'tools', 'said'])
    expect(out[0]).toMatchObject({ text: 'Looking.' })
    expect(out[1]).toMatchObject({ counts: [['Read', 2], ['Edit', 1]] })
  })
  it('tells how long each part took', () => {
    expect(phases([e(1, 'tool', { at: 120 }), e(2, 'check', { at: 200 })], 100, 104, 230, 999)).toEqual([
      { id: 'queued', seconds: 4 }, { id: 'setup', seconds: 16 }, { id: 'working', seconds: 80 }, { id: 'checks', seconds: 30 },
    ])
    expect(phases([], 100, 0, 0, 200)).toEqual([])
  })
})
