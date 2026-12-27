import { createApp } from './app.ts'
import type { Env } from './env.ts'

export { BackupRunner } from './backup-runner.ts'
export { BoardHub } from './board-hub.ts'
export { LinkHub } from './link.ts'

const app = createApp()

export default {
  fetch: (req, env) => app.fetch(req, env),
  scheduled: (_event, env, ctx) => ctx.waitUntil(app.scheduled(env)),
} satisfies ExportedHandler<Env>
