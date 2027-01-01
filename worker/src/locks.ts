// Which actions ask for the passkey. Every gated write names one of these, and the owner can
// switch each off under Settings, Security, Passkey locks. Lockdown turns all of them on again
// without forgetting what was switched off.
//   Add: put the id here, name it on the write (`lock`), and give it words in web/src/i18n/settings.*.ts.

/** The part before the dot is the feature the action is shown under. */
export const LOCKS = [
  'core.settings', 'core.emergency', 'core.push',
  'devices.terminal', 'devices.power', 'devices.clipboard',
  'link.add', 'link.on', 'link.desk', 'link.config',
  'kanban.run', 'kanban.allow', 'kanban.approve', 'kanban.push', 'kanban.ship', 'kanban.discard', 'kanban.limits', 'kanban.instructions', 'kanban.board_delete',
  't3.projects', 't3.send',
  'tools.approve', 'tools.agents', 'tools.tokens', 'tools.agent_browser', 'tools.agent_trust', 'tools.rules', 'tools.sign_in', 'tools.clients', 'tools.outside', 'tools.studio',
  'browser.watches', 'browser.flow_run', 'browser.flow_delete', 'browser.profiles', 'browser.live',
  'context.memory', 'context.source', 'context.proposals',
  'databases.add', 'databases.backup_delete',
  'mail.accounts', 'mail.jev',
  'office.content', 'office.code',
  'security.mute', 'security.tripwires',
  'today.calendar',
] as const
export type LockId = (typeof LOCKS)[number]

/**
 * Always on. These decide who can sign in and what these switches say, so a switch would let an
 * open screen take them all off. `link.save` is checked by the computer itself.
 */
export const FIXED = ['core.passkeys', 'core.pin', 'core.locks', 'link.save'] as const

/** `off`: switched off by the owner. It does not count while `lockdown_at` is set. */
export type LockState = { off: LockId[]; lockdown_at: number }

export async function lockState(db: D1Database): Promise<LockState> {
  const { results } = await db.prepare("SELECT key, value FROM meta WHERE key IN ('locks_off', 'lockdown')").all<{ key: string; value: string }>()
  const rows = new Map(results.map((r) => [r.key, r.value]))
  let off: unknown = []
  try { off = JSON.parse(String(rows.get('locks_off') ?? '[]')) } catch { /* a broken value locks everything */ }
  return { off: Array.isArray(off) ? LOCKS.filter((id) => off.includes(id)) : [], lockdown_at: Number(rows.get('lockdown') ?? 0) }
}

export async function locked(db: D1Database, id: LockId): Promise<boolean> {
  const s = await lockState(db)
  return !!s.lockdown_at || !s.off.includes(id)
}

const put = (db: D1Database, key: string, value: string | number) =>
  db.prepare('INSERT INTO meta VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value)

export const saveOff = (db: D1Database, off: LockId[]) => put(db, 'locks_off', JSON.stringify(off)).run()

export const saveLockdown = (db: D1Database, at: number) =>
  (at ? put(db, 'lockdown', at) : db.prepare("DELETE FROM meta WHERE key = 'lockdown'")).run()
