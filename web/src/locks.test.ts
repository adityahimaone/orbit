import { describe, expect, it } from 'vitest'
import { asks } from './locks'

describe('passkey locks', () => {
  const d = { off: ['devices.terminal'], lockdown_at: 0, locks: [], fixed: [] }

  it('asks unless the owner switched it off, and always while locked down or unknown', () => {
    expect([asks(d, 'devices.terminal'), asks(d, 'kanban.run'), asks({ ...d, lockdown_at: 1 }, 'devices.terminal'), asks(undefined, 'kanban.run')]).toEqual([false, true, true, true])
  })
})
