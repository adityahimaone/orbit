import { describe, expect, it } from 'vitest'
import { harnessInfo, places, startsOnMove, targetOf } from './delegate'
import { statuses } from './kanban'

const card = { mode: 'managed' as const, status: 'backlog' as const, machine: 'mac', workspace: 'orbit', harness: 'claude', model: '', effort: '' }

describe('delegate', () => {
  it('starts only a managed card with a folder, moved to To do from backlog, review or failed', () => {
    for (const status of statuses) expect([status, startsOnMove({ ...card, status }, 'todo')]).toEqual([status, ['backlog', 'review', 'failed'].includes(status)])
    expect(startsOnMove(card, 'in_progress')).toBe(false)
    expect(startsOnMove({ ...card, mode: 'tracker' }, 'todo')).toBe(false)
    for (const k of ['machine', 'workspace', 'harness'] as const) expect(startsOnMove({ ...card, [k]: '' }, 'todo')).toBe(false)
  })

  it('offers for any computer only the efforts that all of them take', () => {
    const h = (efforts: string[], id: string) => ({ id: 'claude', version: '', models: [{ id, label: '' }], efforts })
    const m = [{ id: 'mac', name: 'Mac', online: true, workspaces: [], harnesses: [h(['low', 'high'], 'opus')] }, { id: 'vps', name: 'VPS', online: true, workspaces: [], harnesses: [h(['high'], 'sonnet')] }]
    expect(harnessInfo(m, 'auto', 'claude')).toEqual({ models: [{ id: 'opus', label: '' }, { id: 'sonnet', label: '' }], efforts: ['high'] })
    expect(harnessInfo(m, 'mac', 'dsh')).toBeUndefined()
    expect(targetOf({ ...card, effort: 'high' }).effort).toBe('high')
  })

  it('offers any computer for a shared folder', () => {
    const w = { id: 'orbit', harness: ['claude'], permission: 'default' }
    expect(places([{ id: 'mac', name: 'Mac', online: false, workspaces: [w] }, { id: 'vps', name: 'VPS', online: true, workspaces: [{ ...w, harness: ['cmd'] }] }]).map((p) => [p.key, p.online, p.w.harness]))
      .toEqual([['mac/orbit', false, ['claude']], ['vps/orbit', true, ['cmd']], ['auto/orbit', true, ['cmd']]])
  })
})
