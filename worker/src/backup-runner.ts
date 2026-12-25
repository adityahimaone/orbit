// The Durable Object that does the copying. It gets far more CPU time than a cron run, and
// its alarm carries a long copy on from step to step.
import { DurableObject } from 'cloudflare:workers'
import { registryFor } from './app.ts'
import { running, step } from './backup.ts'
import type { Env } from './env.ts'

export class BackupRunner extends DurableObject<Env> {
  async fetch() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now())
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const reg = registryFor(this.env)
    const run = await running(reg)
    if (!run) return
    const more = await step(reg, run)
    await reg.changed()
    // A failed try waits a little; a copy that goes on does not.
    if (more || (await running(reg))) await this.ctx.storage.setAlarm(Date.now() + 1000)
  }
}
