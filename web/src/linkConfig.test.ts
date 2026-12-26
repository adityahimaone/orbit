import { describe, expect, it } from 'vitest'
import { addFolders, folderId, shaped } from './linkConfig'

describe('folders that were found', () => {
  it('get a name the computer accepts', () => {
    expect(folderId('/Users/a/code/My App_2', [])).toBe('my-app-2')
    expect(folderId('C:\\code\\Orbit', ['orbit', 'orbit-2'])).toBe('orbit-3')
    expect(folderId('/x/___', [])).toBe('folder')
    expect(folderId(`/x/${'a'.repeat(80)}`, [])).toHaveLength(36)
  })

  it('are added with Claude Code and edits only, under names that differ', () => {
    const next = addFolders({ servers: [], runs: { parallel: 3, workspaces: [{ id: 'app', path: '/a/app', harness: ['dsh'], permission: 'full' }] } }, ['/b/app', '/c/app'])
    expect(next.runs).toEqual({ parallel: 3, workspaces: [
      { id: 'app', path: '/a/app', harness: ['dsh'], permission: 'full' },
      { id: 'app-2', path: '/b/app', harness: ['claude'], permission: 'accept-edits' },
      { id: 'app-3', path: '/c/app', harness: ['claude'], permission: 'accept-edits' },
    ] })
    expect(shaped(addFolders({}, ['/a/x']))).toBe(true)
  })
})
