import { describe, expect, it } from 'vitest'
import { type Draft, problems, titleOf } from './cardRules'

const draft: Draft = { title: 'Fix it', prompt: '', acceptance: '', due: '', labels: [], priority: '0', mode: 'managed', skills: [], interview: false, engine: '', branch: '', fallback: '', base: '', machine: 'mac', workspace: 'orbit', harness: 'claude', model: '', effort: '' }
const h = (id: string, model: string) => ({ id, version: '', models: [{ id: model, label: '' }], efforts: [] })
const machines = [{ id: 'mac', name: 'Mac', online: true, off: ['cmd'], harnesses: [h('claude', 'opus'), h('cmd', 'qwen/x'), h('agy', 'gemini-4')], workspaces: [{ id: 'orbit', harness: ['claude', 'cmd', 'agy', 'dsh'], permission: 'full' }] }]

describe('card rules', () => {
  it('needs words, and takes the title from the first line', () => {
    expect(problems({ ...draft, title: ' ' }, false, machines)).toEqual({ prompt: 'empty' })
    expect(titleOf({ title: '', prompt: '\n First line \nmore' })).toBe('First line')
    expect(problems({ ...draft, prompt: 'x'.repeat(20_001), labels: Array.from({ length: 9 }, String) }, false, null)).toEqual({ prompt: 'long', labels: 'many' })
  })

  it('checks the place only as far as the card needs it', () => {
    const nowhere = { ...draft, machine: '', workspace: '', harness: '' }
    expect(problems(nowhere, false, machines)).toEqual({})
    expect(problems(nowhere, true, machines)).toEqual({ target: 'noPlace' })
    expect(problems({ ...draft, workspace: 'old' }, true, machines)).toEqual({ target: 'gone' })
    expect(problems({ ...draft, harness: 'cmd' }, true, machines)).toEqual({ target: 'off' })
    expect(problems({ ...draft, harness: 'dsh' }, true, machines)).toEqual({ target: 'missing' })
    expect(problems({ ...draft, harness: 'agy', model: 'qwen/x' }, false, machines)).toEqual({ target: 'foreign' })
    expect(problems({ ...draft, harness: 'agy', model: 'qwen/x', mode: 'tracker' }, true, machines)).toEqual({})
    expect(problems(draft, true, machines)).toEqual({})
  })
})
