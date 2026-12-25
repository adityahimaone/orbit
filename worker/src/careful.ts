// Text that other people can write may carry instructions. A cautious agent that read some asks
// before changes for a while, see hub.ts.
import type { Registry } from './registry.ts'
import { choice } from './settings.ts'

export const carefulFor = choice('agents.careful.length', { options: [900, 1800, 3600, 4 * 3600, 12 * 3600], default: 1800, unit: 'duration', safer: 'last' })

/** Never ends a longer time that already runs. Agents without careful mode are left alone. */
export const readOthers = async (reg: Registry, agent: string) =>
  reg.db.prepare('UPDATE agents SET outside_until = MAX(outside_until, ?) WHERE id = ? AND cautious = 1').bind(reg.now() + (await reg.setting(carefulFor)), agent).run()
