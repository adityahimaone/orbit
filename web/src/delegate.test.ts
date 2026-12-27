import { describe, expect, it } from 'vitest'
import { fitTarget, foreign, harnessInfo, NO_TARGET, places, retarget, startsOnMove, targetOf } from './delegate'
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
    const h = (efforts: string[], id: string) => ({ id: 'cmd', version: '', models: [{ id, label: '' }], efforts })
    const m = [{ id: 'mac', name: 'Mac', online: true, workspaces: [], harnesses: [h(['low', 'high'], 'opus')] }, { id: 'vps', name: 'VPS', online: true, workspaces: [], harnesses: [h(['high'], 'sonnet')] }]
    expect(harnessInfo(m, 'auto', 'cmd')).toEqual({ models: [{ id: 'opus', label: '' }, { id: 'sonnet', label: '' }], efforts: ['high'] })
    expect(harnessInfo(m, 'mac', 'dsh')).toBeUndefined()
    expect(targetOf({ ...card, effort: 'high' }).effort).toBe('high')
  })

  it('offers any computer for a shared folder', () => {
    const w = { id: 'orbit', harness: ['claude'], permission: 'default' }
    expect(places([{ id: 'mac', name: 'Mac', online: false, workspaces: [w] }, { id: 'vps', name: 'VPS', online: true, workspaces: [{ ...w, harness: ['cmd'] }] }]).map((p) => [p.key, p.online, p.w.harness]))
      .toEqual([['mac/orbit', false, ['claude']], ['vps/orbit', true, ['cmd']], ['auto/orbit', true, ['cmd']]])
  })

  describe('switching', () => {
    const harnesses = [
      { id: 'claude', version: '', models: [{ id: 'opus', label: '' }], efforts: ['low', 'high', 'max'] },
      { id: 'agy', version: '', models: [{ id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' }], efforts: ['low', 'high'] },
      { id: 'cmd', version: '', models: [{ id: 'qwen/qwen3.8-omni-flash', label: '' }], efforts: ['low'] },
    ]
    const w = (id: string, harness: string[], defaults?: { harness: string; model: string; effort: string }) => ({ id, harness, permission: 'full', defaults })
    const all = [
      { id: 'mac', name: 'Mac', online: true, harnesses, workspaces: [w('orbit', ['claude', 'agy', 'cmd']), w('vault', ['claude', 'agy'], { harness: 'agy', model: 'gemini-4-neon-high', effort: 'low' })] },
      { id: 'vps', name: 'VPS', online: true, harnesses: [harnesses[0]], workspaces: [w('infra', ['claude'])] },
    ]
    const now = { machine: 'mac', workspace: 'orbit', harness: 'cmd', model: 'qwen/qwen3.8-omni-flash', effort: 'low' }

    it('never keeps the model of the harness before', () => {
      expect(retarget(all, now, { harness: 'agy' })).toEqual({ ...now, harness: 'agy', model: '', effort: '' })
      expect(retarget(all, now, { harness: 'claude' }, { claude: { model: 'claude-opus-5-6', effort: 'max' } })).toMatchObject({ model: 'claude-opus-5-6', effort: 'max' })
      // What it was last used with may be gone there.
      expect(retarget(all, now, { harness: 'agy' }, { agy: { model: 'qwen/qwen3.8-omni-flash', effort: 'max' } })).toMatchObject({ model: '', effort: '' })
    })

    it('follows another computer and the defaults of another workspace', () => {
      expect(retarget(all, now, { machine: 'vps' })).toEqual({ machine: 'vps', workspace: 'infra', harness: 'claude', model: '', effort: '' })
      expect(retarget(all, now, { workspace: 'vault' })).toEqual({ machine: 'mac', workspace: 'vault', harness: 'agy', model: 'gemini-4-neon-high', effort: 'low' })
      expect(retarget(all, now, { machine: '' })).toEqual(NO_TARGET)
    })

    it('finds a model that belongs to another harness, and leaves a typed one alone', () => {
      expect(foreign(all, { ...now, harness: 'agy' })).toBe('cmd')
      expect(foreign(all, { ...now, model: 'my-own-model' })).toBe('')
      expect(fitTarget(all, { ...now, harness: 'agy' }).model).toBe('')
      expect(fitTarget(all, { ...now, model: 'my-own-model' }).model).toBe('my-own-model')
    })

    it('lists the versions of Claude next to the short names', () => {
      const ids = harnessInfo(all, 'mac', 'claude')!.models.map((m) => m.id)
      expect(ids).toEqual(expect.arrayContaining(['opus', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']))
      expect(new Set(ids).size).toBe(ids.length)
    })
  })
})
