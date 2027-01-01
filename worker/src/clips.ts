// Search of the GlazeClip history of one computer. The question goes down the connection Orbit Link
// holds and the answer comes straight back: Orbit stores no clip and no question, in D1 or a log.
// A computer only answers when its own link.json shares its clipboard. Agents have no way in here.
import { record } from './audit.ts'
import type { Answer } from './link.ts'
import { online } from './machines.ts'
import { saveClip } from './modules/context.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json } from './util.ts'

const CODES = new Set(['machine_offline', 'no_answer', 'link_lost', 'clipboard_off', 'no_glazeclip', 'clipboard_unread', 'clip_control_off', 'clip_gone', 'clip_failed'])

async function ask(reg: Registry, machine: string, path: 'clips' | 'clip', what: Record<string, unknown>) {
  const m = await reg.db.prepare('SELECT id FROM machines WHERE id = ? AND enabled = 1').bind(machine).first()
  if (!m || !reg.env.LINK) throw new HttpError(404, 'not_found')
  const res = await reg.env.LINK.get(reg.env.LINK.idFromName(machine)).fetch(`https://link/${path}`, { method: 'POST', body: JSON.stringify(what) })
  const a = await res.json<Answer>()
  if (a.type !== 'result') throw new HttpError(409, CODES.has(a.code) ? a.code : 'no_answer')
  return a.result as Record<string, unknown>
}

export const clipReads: Read[] = [
  { path: /^clipboard$/, run: async (reg) => {
    const { results } = await reg.db.prepare('SELECT id, name, version, enabled FROM machines WHERE enabled = 1 ORDER BY name').all<{ id: string; name: string; version: string; enabled: number }>()
    return { computers: await Promise.all(results.map(async (m) => ({ id: m.id, name: m.name, online: await online(reg, m), old: !(Number(m.version) >= 8) }))) }
  } },
]

export const clipWrites: Write[] = [
  // A clipboard holds what was never meant to be kept, so reading it asks for the passkey.
  { method: 'POST', path: /^clipboard$/, own: true, fresh: true, lock: 'devices.clipboard', run: async (reg, _, req) => {
    const b = await body(req)
    const machine = String(b.machine ?? '')
    const a = await ask(reg, machine, 'clips', { query: String(b.q ?? '').slice(0, 200) })
    await record(reg.db, reg.now(), 'owner', 'clipboard.search', machine)
    return json({ clips: Array.isArray(a.clips) ? a.clips : [] })
  } },
  // Pin, unpin, or put a clip back on the clipboard of the computer it is on.
  { method: 'POST', path: /^clipboard\/act$/, own: true, fresh: true, lock: 'devices.clipboard', run: async (reg, _, req) => {
    const b = await body(req)
    const machine = String(b.machine ?? ''), clip = String(b.clip ?? ''), act = String(b.do ?? '')
    if ((act !== 'pin' && act !== 'copy') || !clip || clip.length > 200) throw new HttpError(400, 'invalid_input')
    await ask(reg, machine, 'clip', { do: act, clip, pinned: b.pinned === true })
    await record(reg.db, reg.now(), 'owner', `clipboard.${act}`, machine)
    return json({ ok: true })
  } },
  // A clip kept as a note is a new file under Clips in the folder Orbit already writes to.
  { method: 'POST', path: /^clipboard\/note$/, own: true, fresh: true, lock: 'devices.clipboard', run: async (reg, _, req) => {
    const b = await body(req, 40_000)
    const text = typeof b.text === 'string' ? b.text : ''
    if (!text.trim() || text.length > 16_384) throw new HttpError(400, 'invalid_input')
    return json({ path: await saveClip(reg, text) })
  } },
]
