import { describe, expect, it } from 'vitest'
import { places, startsOnMove, targetOf } from './delegate'
import { statuses } from './kanban'

const card = { mode: 'managed' as const, status: 'backlog' as const, machine: 'mac', workspace: 'orbit', harness: 'claude', model: '' }

describe('delegate', () => {
  it('starts only a managed card with a folder, moved to To do from backlog, review or failed', () => {
    for (const status of statuses) expect([status, startsOnMove({ ...card, status }, 'todo')]).toEqual([status, ['backlog', 'review', 'failed'].includes(status)])
    expect(startsOnMove(card, 'in_progress')).toBe(false)
    expect(startsOnMove({ ...card, mode: 'tracker' }, 'todo')).toBe(false)
    for (const k of ['machine', 'workspace', 'harness'] as const) expect(startsOnMove({ ...card, [k]: '' }, 'todo')).toBe(false)
  })

  it('gives dsh no model, and offers any computer for a shared folder', () => {
    expect(targetOf({ ...card, harness: 'dsh', model: 'opus' }).model).toBe('')
    const w = { id: 'orbit', harness: ['claude'], permission: 'default' }
    expect(places([{ id: 'mac', name: 'Mac', online: false, workspaces: [w] }, { id: 'vps', name: 'VPS', online: true, workspaces: [{ ...w, harness: ['cmd'] }] }]).map((p) => [p.key, p.online, p.w.harness]))
      .toEqual([['mac/orbit', false, ['claude']], ['vps/orbit', true, ['cmd']], ['auto/orbit', true, ['cmd']]])
  })
})
