// One button for when something looks wrong. It signs out every browser and stops everything that
// acts by itself. Agents keep their setup, so letting them go on again restores exactly what was there.
import { record } from './audit.ts'
import type { Registry } from './registry.ts'
import { ACTIVE } from './run-state.ts'
import { stopRun } from './runs.ts'
import { closeTerminals } from './terminal.ts'

const settle = async (reg: Registry) => {
  for (const id of ['tools', 'kanban']) if (await reg.enabled(id)) await reg.settle(reg.module(id)!, 'user')
  await reg.changed()
}

export async function lockEverything(reg: Registry) {
  const now = reg.now()
  // The one place where an audit entry that fails does not stop the action: a full or broken log must not keep the door open.
  await record(reg.db, now, 'owner', 'emergency.lock', '').catch((e) => console.error('emergency not in the audit log', e))
  await reg.db.batch([
    reg.db.prepare("INSERT INTO meta VALUES ('paused', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(now),
    reg.db.prepare('DELETE FROM sessions'),
    // A passkey that somebody started to add could otherwise still be finished.
    reg.db.prepare('DELETE FROM ceremonies'),
    reg.db.prepare('DELETE FROM bootstrap'),
    // The PIN can register a passkey on a new device, so it goes too.
    reg.db.prepare('DELETE FROM pin'),
    // A lost phone must not go on showing what happens here.
    reg.db.prepare('DELETE FROM push_devices'),
    // Nor a lost laptop. Each computer has to be allowed again.
    reg.db.prepare("UPDATE machines SET desk = ''"),
    // An answer that was given but not used yet does not count any more either.
    reg.db.prepare("UPDATE approvals SET state = 'denied', secret = '' WHERE state IN ('pending', 'approved')"),
  ])
  // From here on nothing new starts. One computer that does not answer must not hold up the others.
  const { results } = await reg.db.prepare(`SELECT card_id FROM runs WHERE state IN ${ACTIVE}`).all<{ card_id: string }>()
  await Promise.allSettled([closeTerminals(reg), ...results.map((r) => stopRun(reg, 'owner', r.card_id))])
  await cutOutside(reg)
  await settle(reg)
}

/** Jev and mail sync stop too. What was already cut stays the owner's to bring back. */
async function cutOutside(reg: Registry) {
  const { results } = await reg.db.prepare('SELECT connection FROM mail_accounts').all<{ connection: string }>()
  const wanted = ['typesafe', ...results.map((r) => `gmail:${r.connection}`)]
  const already = new Set((await reg.upstreams.list()).filter((u) => u.cut && u.by_owner).map((u) => u.id))
  const cut = wanted.filter((id) => !already.has(id))
  for (const id of cut) await reg.upstreams.cut(id)
  await reg.db.prepare("INSERT INTO meta VALUES ('paused_cut', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(cut)).run()
}

export async function letAgentsGoOn(reg: Registry) {
  await record(reg.db, reg.now(), 'owner', 'emergency.resume', '')
  const kept = await reg.db.prepare("SELECT value FROM meta WHERE key = 'paused_cut'").first<{ value: string }>()
  for (const id of JSON.parse(kept?.value ?? '[]') as string[]) await reg.upstreams.reset(id)
  await reg.db.prepare("DELETE FROM meta WHERE key IN ('paused', 'paused_cut')").run()
  await settle(reg)
}
