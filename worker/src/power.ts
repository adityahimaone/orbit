// Turning a computer on or off through orbit-link. Orbit names a target and an action from
// that computer's link.json. The command, and any key it needs, stay there.
import { demoMode } from './env.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json } from './util.ts'

export type PowerOffer = { id: string; device: string; actions: string[]; energy: boolean }
export type PowerTarget = PowerOffer & { machine: string }

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const ACTIONS = ['on', 'shutdown', 'cut']

export function powerOffer(v: unknown): PowerOffer[] | null {
  if (!Array.isArray(v) || v.length > 4) return null
  const out: PowerOffer[] = []
  for (const t of v) {
    if (typeof t?.id !== 'string' || !NAME.test(t.id) || typeof t.device !== 'string' || !t.device || t.device.length > 100 || !Array.isArray(t.actions) || !t.actions.every((a: unknown) => ACTIONS.includes(a as string))) return null
    out.push({ id: t.id, device: t.device, actions: ACTIONS.filter((a) => t.actions.includes(a)), energy: t.energy === true })
  }
  return out
}

export async function powerTargets(reg: Registry): Promise<PowerTarget[]> {
  const { results } = await reg.db.prepare("SELECT id, power FROM machines WHERE enabled = 1 AND power <> ''").all<{ id: string; power: string }>()
  return results.flatMap((m) => (JSON.parse(m.power) as PowerOffer[]).map((t) => ({ ...t, machine: m.id })))
}

async function ask(reg: Registry, machine: string, target: string, action: string) {
  const known = (await powerTargets(reg)).find((t) => t.machine === machine && t.id === target)
  if (!known || (action !== 'status' && !known.actions.includes(action))) throw new HttpError(404, 'not_found')
  const stub = reg.env.LINK?.get(reg.env.LINK.idFromName(machine))
  if (!stub || demoMode(reg.env)) throw new HttpError(409, 'machine_offline')
  const res = await stub.fetch('https://link/power', { method: 'POST', body: JSON.stringify({ target, action }) })
  const a = await res.json<{ type: string; result?: unknown; code?: string }>()
  if (a.type !== 'result') throw new HttpError(409, ['machine_offline', 'too_busy', 'not_shared', 'no_answer', 'link_lost'].includes(a.code!) ? a.code! : 'server_failed')
  return { result: a.result, device: known.device }
}

export const powerReads: Read[] = [
  { path: /^power\/([^/]+)\/([^/]+)$/, run: async (reg, [machine, target]) => (await ask(reg, machine, target, 'status')).result },
]

export const powerWrites: Write[] = [
  { method: 'POST', path: /^power\/([^/]+)\/([^/]+)\/(on|shutdown|cut)$/, lock: 'devices.power', fresh: true, run: async (reg, [machine, target, action], req) => {
    // Cutting the outlet can corrupt a running computer, so its name has to be typed.
    if (action === 'cut') {
      const { confirm } = await body(req)
      const device = (await powerTargets(reg)).find((t) => t.machine === machine && t.id === target)?.device
      if (!device || String(confirm).trim().toLowerCase() !== device.toLowerCase()) throw new HttpError(400, 'confirm_name')
    }
    return json((await ask(reg, machine, target, action)).result)
  } },
]
